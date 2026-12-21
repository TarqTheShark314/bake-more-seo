import * as cheerio from "cheerio";
import { AUDIT_CRAWL_STOP_BUFFER_SECONDS, AUDIT_FUNCTION_MAX_DURATION_SECONDS, MAX_ROBOTS_DELAY_MS, MAX_SITEMAP_FILES, liveCrawlBudgetError, maxPageCapForBudget } from "@/lib/audits/constants";
import { MAX_BODY, type PageFetcher, type RawResponse } from "@/lib/audits/fetch";
import { truncation, type TruncationRecord } from "@/lib/audits/truncation";
import { canScorePage, parseHit } from "@/lib/audits/parse";
import { createPlaywrightRenderer, pageNeedsJsRender, type JsRenderer } from "@/lib/audits/playwright";
import { RENDER_CAP_PER_RUN, renderCrawlPage } from "@/lib/audits/render-decision";
import { RENDER_CALL_BUDGET_MS, RENDER_TIMEOUT_MS, type DeviceProfileId, type PageRenderer } from "@/lib/audits/render";
import { parseRobots, parseSitemap, type RobotsRules } from "@/lib/audits/robots";
import { AuditError, type CrawlHit, type ParsedPage } from "@/lib/audits/types";
import { canonicalizeUrl, hostKey, isSkippedStorePath, isSkippableAsset, requestUrl, sameSite } from "@/lib/audits/url";

export type BlockedUrl = { url: string; fromSitemap: boolean };

export type FetchedText = { status: number | null; body: string | null; fetchFailed: boolean };

export type CrawlQueueItem = {
  url: string;
  key: string;
  fromSitemap: boolean;
  seed: boolean;
  /** Rate-limited once already. It was moved to the end of the crawl for one more try. */
  retried?: boolean;
};

export type CrawlFrontier = {
  primary: CrawlQueueItem[];
  deferred: CrawlQueueItem[];
  queued: string[];
  completed: string[];
};

/** Frontier from a previous partial pass. Sitemap documents are not fetched again. */
export type CrawlResume = {
  frontier: CrawlFrontier;
  blocked: BlockedUrl[];
  sitemapFound: boolean;
};

export type CrawlResult = {
  pages: CrawlHit[];
  /**
   * Parsed during the fetch, one entry per page. The run saves these and drops HTML
   * before the checkpoint write, so the save buffer is not spent re-parsing.
   */
  prepared: Array<ParsedPage | null>;
  blocked: BlockedUrl[];
  sitemapFound: boolean;
  robots: FetchedText;
  llmsTxt: FetchedText;
  /** True when the page loop stopped to leave time to save the run. */
  stoppedEarly: boolean;
  frontier: CrawlFrontier;
  truncations: TruncationRecord[];
  renderQueue: string[];
  /** Shells from an earlier pass that this pass rendered. */
  fulfilledRenders: Array<{ url: string; html: string }>;
};

const EMPTY_HEADERS: Record<string, string> = {};
const MAX_FETCH_ATTEMPTS = 3;
const MAX_RETRY_AFTER_MS = 30_000;
const RETRY_STATUSES = new Set([429, 503]);

const EMPTY_ROBOTS: RobotsRules = { sitemaps: [], crawlDelaySec: null, isAllowed: () => true };

export async function crawlSite(options: {
  domain: string;
  pageCap: number;
  fetcher: PageFetcher;
  renderer?: JsRenderer;
  pageRenderer?: PageRenderer;
  profiles?: DeviceProfileId[];
  /** Browser renders allowed in this pass. Already-rendered URLs do not spend the cap. */
  renderCap?: number;
  /** Render HTML pages that are not JavaScript shells, still under the cap. */
  renderOptIn?: boolean;
  /** Final URLs rendered earlier in this crawl. They are not sent to the browser again. */
  renderedUrls?: string[];
  /** JavaScript shells that missed the cap on an earlier pass. They render before new pages. */
  pendingRenderUrls?: string[];
  projectId?: string;
  delayMs?: number;
  wait?: (ms: number) => Promise<void>;
  maxSitemapFiles?: number;
  /** When set, a live crawl whose polite delay cannot finish in time fails before the page loop. */
  maxDurationMs?: number;
  /** Epoch ms when the function budget started. Defaults to the first clock read. */
  startedAtMs?: number;
  /** Clock for the time-budget stop. Defaults to Date.now. */
  now?: () => number;
  /** Milliseconds left for saving the run. Defaults to AUDIT_CRAWL_STOP_BUFFER_SECONDS. */
  stopBufferMs?: number;
  /**
   * Stop after this many newly fetched pages, before the real page cap.
   * The real cap still decides the page_cap truncation. Completed URLs are not counted again.
   */
  chunkPageLimit?: number;
  /** Continue a saved queue. Completed URLs are not fetched again. */
  resume?: CrawlResume;
}): Promise<CrawlResult> {
  const domain = options.domain;
  const renderer = options.renderer ?? createPlaywrightRenderer();
  const wait = options.wait ?? ((ms: number) => new Promise((resolve) => setTimeout(resolve, ms)));
  const now = options.now ?? Date.now;
  const startedAtMs = options.startedAtMs ?? now();
  const stopBufferMs = options.stopBufferMs ?? AUDIT_CRAWL_STOP_BUFFER_SECONDS * 1000;
  const deadline = options.maxDurationMs === undefined ? null : startedAtMs + options.maxDurationMs - stopBufferMs;
  let stoppedEarly = false;
  let stoppedForTime = false;
  const budgetHit = () => deadline !== null && now() >= deadline;
  const batchLimit = options.chunkPageLimit;
  let spacing = Math.max(0, options.delayMs ?? 0);
  let armed = false;
  const pace = async () => {
    if (armed && spacing > 0) await wait(spacing);
    armed = true;
  };

  let origin = `https://${domain}/`;
  let robots: RobotsRules = EMPTY_ROBOTS;
  let robotsText: FetchedText = { status: null, body: null, fetchFailed: true };
  try {
    const fetched = await fetchFollowing(`${origin}robots.txt`, true);
    robotsText = { status: fetched.response.status, body: fetched.response.body, fetchFailed: false };
    if (fetched.response.status >= 200 && fetched.response.status < 300) {
      robots = parseRobots(fetched.response.body);
      const robotsDelay = Math.min(MAX_ROBOTS_DELAY_MS, Math.max(0, (robots.crawlDelaySec ?? 0) * 1000));
      spacing = Math.max(spacing, robotsDelay);
      origin = originFrom(fetched.finalUrl, origin);
    }
  } catch {
    robots = EMPTY_ROBOTS;
    robotsText = { status: null, body: null, fetchFailed: true };
  }

  if (options.maxDurationMs !== undefined) {
    const planningMs = Math.max(0, options.maxDurationMs - stopBufferMs);
    const safe = maxPageCapForBudget(spacing, planningMs);
    if (safe < 1) {
      const message =
        liveCrawlBudgetError(Math.max(options.pageCap, 1), spacing, options.maxDurationMs) ??
        `A live crawl cannot finish ${Math.round(stopBufferMs / 1000)}s before the function limit.`;
      const raised = spacing > Math.max(0, options.delayMs ?? 0);
      const prefix = raised ? `robots.txt Crawl-delay raised the gap to ${spacing}ms. ` : "";
      throw new AuditError(`${prefix}${message}`);
    }
  }

  let llmsTxt: FetchedText = { status: null, body: null, fetchFailed: true };
  try {
    const fetched = await fetchFollowing(`${origin}llms.txt`, false);
    llmsTxt = { status: fetched.response.status, body: fetched.response.body, fetchFailed: false };
  } catch {
    llmsTxt = { status: null, body: null, fetchFailed: true };
  }

  const resume = options.resume;
  const truncations: TruncationRecord[] = [];
  const renderQueue: string[] = [];
  const profiles = options.profiles ?? [];
  const pageRenderer = options.pageRenderer;
  const renderCap = options.renderCap ?? RENDER_CAP_PER_RUN;
  const renderedCache = new Set((options.renderedUrls ?? []).map((url) => canonicalizeUrl(url) ?? url));
  let rendersUsed = 0;
  const fulfilledRenders: Array<{ url: string; html: string }> = [];
  for (const url of options.pendingRenderUrls ?? []) {
    const key = canonicalizeUrl(url);
    if (key && renderedCache.has(key)) continue;
    if (!pageRenderer || profiles.length === 0 || rendersUsed >= renderCap || (deadline !== null && now() + RENDER_CALL_BUDGET_MS > deadline)) {
      renderQueue.push(url);
      continue;
    }
    rendersUsed += 1;
    const result = await pageRenderer.render({
      url,
      profile: profiles[0] ?? "desktop",
      timeoutMs: RENDER_TIMEOUT_MS,
      allowedHost: domain,
      projectId: options.projectId,
    });
    if (result.outcome === "rendered" && result.html) {
      fulfilledRenders.push({ url, html: result.html });
      if (key) renderedCache.add(key);
    }
  }
  let sitemapPages: string[] = [];
  let sitemapFound = resume?.sitemapFound ?? false;
  if (!resume) {
    const sitemapLimit = options.maxSitemapFiles ?? MAX_SITEMAP_FILES;
    const sitemapSeeds = [...robots.sitemaps, `${origin}sitemap.xml`];
    const loaded = await loadSitemaps({
      seeds: sitemapSeeds,
      domain,
      fetchFollowing,
      limit: sitemapLimit,
    });
    sitemapPages = loaded.pages;
    sitemapFound = loaded.found;
    const sitemapCut = truncation("sitemap_files", sitemapLimit, loaded.seen, loaded.kept, "crawl");
    if (sitemapCut) truncations.push(sitemapCut);
  }

  const primary: QueueItem[] = resume ? resume.frontier.primary.map((item) => ({ ...item })) : [];
  const deferred: QueueItem[] = resume ? resume.frontier.deferred.map((item) => ({ ...item })) : [];
  const queued = new Set<string>(resume?.frontier.queued ?? []);
  const completed = new Set<string>(resume?.frontier.completed ?? []);
  const pages: CrawlHit[] = [];
  const prepared: Array<ParsedPage | null> = [];
  const blocked: BlockedUrl[] = resume ? resume.blocked.map((item) => ({ ...item })) : [];

  const contentFirst = [...sitemapPages].sort((a, b) => Number(isArchivePath(a)) - Number(isArchivePath(b)));
  enqueue(origin, false, true);
  for (const url of contentFirst) {
    if (primary.length + deferred.length > options.pageCap) break;
    enqueue(url, true);
  }

  // A site that blocks every request must still save pages each pass, or the run looks stuck.
  const pagesAtStart = pages.length;
  let retriesQueued = 0;
  while (pages.length < options.pageCap && (primary.length > 0 || deferred.length > 0)) {
    if (batchLimit !== undefined && pages.length >= batchLimit) {
      stoppedEarly = true;
      break;
    }
    if (budgetHit()) {
      stoppedEarly = true;
      stoppedForTime = true;
      break;
    }
    const fromDeferred = primary.length === 0;
    const item = primary.shift() ?? deferred.shift();
    if (!item || completed.has(item.key)) continue;
    if (!robots.isAllowed(item.url)) {
      blocked.push({ url: item.url, fromSitemap: item.fromSitemap });
      completed.add(item.key);
      continue;
    }
    const followed = await follow(item.url, item.fromSitemap);
    if (followed === "defer") {
      (fromDeferred ? deferred : primary).unshift(item);
      stoppedEarly = true;
      stoppedForTime = true;
      break;
    }
    if (followed.rateLimited && !item.retried && !item.seed && retriesQueued <= pages.length - pagesAtStart) {
      retriesQueued += 1;
      deferred.push({ ...item, retried: true });
      continue;
    }
    let hit = followed;
    if (item.seed && !hit.offHost && !hit.fetchFailed && hit.finalUrl && sameSite(hit.finalUrl, domain)) {
      origin = originFrom(hit.finalUrl, origin);
      if (benignSeedRedirect(item.url, hit.finalUrl) && hit.redirectChain.length > 0) {
        hit = { ...hit, redirectChain: [], redirectStatuses: [], requestedUrl: hit.finalUrl };
      }
    }
    completed.add(item.key);
    const finalKey = canonicalizeUrl(hit.finalUrl);
    if (finalKey && !hit.offHost && hit.status >= 200 && hit.status < 300) completed.add(finalKey);
    pages.push(hit);
    if (hit.status === 200 && hit.body && !hit.jsRenderFailed && !hit.offHost) {
      const extracted = extractLinks(hit.body, hit.finalUrl, domain);
      const linkCut = truncation("links_per_page", 400, extracted.seen, extracted.links.length, hit.finalUrl);
      if (linkCut) truncations.push(linkCut);
      for (const link of extracted.links) enqueue(link, false);
    }
    const parsed = canScorePage(hit) ? parseHit(hit, domain) : null;
    if (parsed?.canonical) {
      const canonicalUrl = canonicalizeUrl(parsed.canonical, hit.finalUrl);
      if (canonicalUrl && sameSite(canonicalUrl, domain)) {
        if (canonicalUrl === item.key || canonicalUrl === finalKey) completed.add(canonicalUrl);
        else enqueue(canonicalUrl, false);
      }
    }
    prepared.push(parsed);
  }

  if (options.renderOptIn === true && pageRenderer && profiles.length > 0) {
    for (let index = 0; index < pages.length && rendersUsed < renderCap; index += 1) {
      const hit = pages[index];
      if (!hit || hit.renderState === "rendered" || hit.jsRendered) continue;
      const htmlLike = hit.status === 200 && hit.body.length > 0 && /html/i.test(hit.contentType);
      if (!htmlLike || pageNeedsJsRender(hit.rawBody ?? hit.body)) continue;
      const rendered = await renderCrawlPage({
        hit,
        needsJs: false,
        renderCap,
        rendersUsed,
        renderedCache,
        profiles,
        pageRenderer,
        renderer,
        allowedHost: domain,
        projectId: options.projectId,
        deadline,
        now,
        renderQueue,
      });
      rendersUsed = rendered.rendersUsed;
      pages[index] = rendered.hit;
      prepared[index] = canScorePage(rendered.hit) ? parseHit(rendered.hit, domain) : prepared[index] ?? null;
    }
  }

  const queuedLeft = primary.length + deferred.length;
  if (pages.length >= options.pageCap && queuedLeft > 0) {
    const pageCut = truncation("page_cap", options.pageCap, pages.length + queuedLeft, pages.length, "crawl");
    if (pageCut) truncations.push(pageCut);
  }
  if (stoppedForTime) {
    truncations.push({
      code: "duration",
      limit: AUDIT_FUNCTION_MAX_DURATION_SECONDS,
      seen: pages.length + queuedLeft,
      kept: pages.length,
      dropped: queuedLeft,
      scope: "crawl",
    });
  }

  return {
    pages,
    prepared,
    blocked,
    sitemapFound,
    robots: robotsText,
    llmsTxt,
    stoppedEarly,
    frontier: {
      primary: primary.map((item) => ({ ...item })),
      deferred: deferred.map((item) => ({ ...item })),
      queued: [...queued],
      completed: [...completed],
    },
    truncations,
    renderQueue,
    fulfilledRenders,
  };

  function enqueue(raw: string, fromSitemap: boolean, seed = false) {
    const request = requestUrl(raw, origin);
    const key = request ? canonicalizeUrl(request) : null;
    if (!request || !key || !sameSite(request, domain) || isSkippableAsset(request) || isSkippedStorePath(request) || queued.has(key)) return;
    queued.add(key);
    if (!robots.isAllowed(request)) {
      blocked.push({ url: request, fromSitemap });
      completed.add(key);
      return;
    }
    const item: QueueItem = { url: request, key, fromSitemap, seed };
    (isArchivePath(request) ? deferred : primary).push(item);
  }

  async function follow(start: string, fromSitemap: boolean): Promise<CrawlHit | "defer"> {
    const chain: string[] = [];
    const statuses: number[] = [];
    const seen = new Set<string>();
    let current = start;
    for (let hop = 0; hop < 6; hop += 1) {
      if (seen.has(current)) {
        return blank(start, current, {
          fetchFailed: true,
          error: "Too many redirects.",
          redirectChain: chain,
          redirectStatuses: statuses,
          fromSitemap,
        });
      }
      seen.add(current);
      if (!sameSite(current, domain)) {
        return blank(start, current, { offHost: true, redirectChain: chain, redirectStatuses: statuses, fromSitemap });
      }
      if (!robots.isAllowed(current)) {
        if (!blocked.some((item) => item.url === current)) blocked.push({ url: current, fromSitemap: false });
        return blank(start, current, { redirectChain: chain, redirectStatuses: statuses, fromSitemap });
      }
      let attempt: RetryAttempt;
      try {
        attempt = await fetchWithRetry(current, true, true);
      } catch (error) {
        return blank(start, current, {
          fetchFailed: true,
          error: error instanceof Error ? error.message : "Request failed.",
          redirectChain: chain,
          redirectStatuses: statuses,
          fromSitemap,
        });
      }
      if (attempt.defer) return "defer";
      const response = attempt.response;
      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.location;
        const next = location ? requestUrl(location, current) : null;
        if (!next) {
          return blank(start, current, {
            status: response.status,
            headers: response.headers,
            body: response.body,
            contentType: response.headers["content-type"] ?? "",
            redirectChain: chain,
            redirectStatuses: statuses,
            fromSitemap,
          });
        }
        chain.push(current);
        statuses.push(response.status);
        current = next;
        continue;
      }
      let hit = blank(start, current, {
        status: response.status,
        headers: response.headers,
        body: response.body,
        contentType: response.headers["content-type"] ?? "text/html",
        redirectChain: chain,
        redirectStatuses: statuses,
        fromSitemap,
        rateLimited: RETRY_STATUSES.has(response.status),
      });
      const seenBytes = response.bodyBytes ?? response.body.length;
      const keptBytes = response.body.length;
      if (response.truncated || seenBytes > MAX_BODY) {
        const byteCut = truncation("response_bytes", MAX_BODY, seenBytes, Math.min(keptBytes, MAX_BODY), hit.finalUrl);
        if (byteCut) truncations.push(byteCut);
      }
      const htmlLike = hit.status === 200 && hit.body.length > 0 && (/html/i.test(hit.contentType) || /<html|id=["'](__next|root|app)["']/i.test(hit.body.slice(0, 500)));
      const needsJs = htmlLike && pageNeedsJsRender(hit.body);
      if (needsJs) {
        const rendered = await renderCrawlPage({
          hit,
          needsJs,
          renderCap,
          rendersUsed,
          renderedCache,
          profiles,
          pageRenderer,
          renderer,
          allowedHost: domain,
          projectId: options.projectId,
          deadline,
          now,
          renderQueue,
        });
        rendersUsed = rendered.rendersUsed;
        hit = rendered.hit;
      }
      return hit;
    }
    return blank(start, current, {
      fetchFailed: true,
      error: "Too many redirects.",
      redirectChain: chain,
      redirectStatuses: statuses,
      fromSitemap,
    });
  }

  async function fetchWithRetry(url: string, paced: boolean, stopAtBudget = false): Promise<RetryAttempt> {
    let last: RawResponse | null = null;
    for (let attempt = 1; attempt <= MAX_FETCH_ATTEMPTS; attempt += 1) {
      if (attempt > 1 && last) {
        const pause = retryAfterMs(last.headers, attempt - 1, now());
        if (!canWait(pause)) return { response: last, defer: true };
        await wait(pause);
      }
      if (paced) {
        if (stopAtBudget && armed && spacing > 0 && !canWait(spacing)) return { response: last ?? emptyRaw(url), defer: true };
        await pace();
      }
      if (stopAtBudget && budgetHit()) return { response: last ?? emptyRaw(url), defer: true };
      last = await options.fetcher.fetch(url);
      if (!RETRY_STATUSES.has(last.status)) return { response: last, defer: false };
    }
    return { response: last ?? emptyRaw(url), defer: false };
  }

  function canWait(ms: number): boolean {
    if (deadline === null || ms <= 0) return true;
    return now() + ms <= deadline;
  }

  async function fetchFollowing(url: string, paced: boolean): Promise<FollowedResponse> {
    const chain: string[] = [];
    const statuses: number[] = [];
    const seen = new Set<string>();
    let current = requestUrl(url) ?? url;
    let response: RawResponse = { url: current, status: 0, headers: {}, body: "" };
    for (let hop = 0; hop < 6; hop += 1) {
      if (seen.has(current)) break;
      seen.add(current);
      if (!sameSite(current, domain)) return { response, finalUrl: current, chain, statuses };
      const attempt = await fetchWithRetry(current, paced);
      response = attempt.response;
      if (attempt.defer || response.status < 300 || response.status >= 400) return { response, finalUrl: current, chain, statuses };
      const next = response.headers.location ? requestUrl(response.headers.location, current) : null;
      if (!next || !sameSite(next, domain)) return { response, finalUrl: current, chain, statuses };
      chain.push(current);
      statuses.push(response.status);
      current = next;
    }
    return { response, finalUrl: current, chain, statuses };
  }
}

type QueueItem = CrawlQueueItem;
type FollowedResponse = { response: RawResponse; finalUrl: string; chain: string[]; statuses: number[] };
type RetryAttempt = { response: RawResponse; defer: boolean };

async function loadSitemaps(input: {
  seeds: string[];
  domain: string;
  fetchFollowing: (url: string, paced: boolean) => Promise<FollowedResponse>;
  limit: number;
}): Promise<{ pages: string[]; found: boolean; seen: number; kept: number }> {
  const pending = [...input.seeds];
  const seen = new Set<string>();
  const pages: string[] = [];
  let found = false;
  let files = 0;
  while (pending.length > 0 && files < input.limit) {
    const raw = pending.shift();
    const url = raw ? requestUrl(raw) : null;
    const key = url ? canonicalizeUrl(url) : null;
    if (!url || !key || seen.has(key) || !sameSite(url, input.domain)) continue;
    seen.add(key);
    files += 1;
    try {
      const fetched = await input.fetchFollowing(url, true);
      const finalKey = canonicalizeUrl(fetched.finalUrl);
      if (finalKey) seen.add(finalKey);
      if (fetched.response.status < 200 || fetched.response.status >= 300) continue;
      const parsed = parseSitemap(fetched.response.body);
      if (parsed.pages.length === 0 && parsed.indexes.length === 0) continue;
      found = true;
      pages.push(...parsed.pages);
      pending.push(...parsed.indexes);
    } catch {
      continue;
    }
  }
  let unread = 0;
  const counted = new Set<string>();
  for (const raw of pending) {
    const url = raw ? requestUrl(raw) : null;
    const key = url ? canonicalizeUrl(url) : null;
    if (!url || !key || seen.has(key) || counted.has(key) || !sameSite(url, input.domain)) continue;
    counted.add(key);
    unread += 1;
  }
  return { pages, found, seen: files + unread, kept: files };
}

function extractLinks(html: string, base: string, domain: string): { links: string[]; seen: number } {
  const $ = cheerio.load(html);
  const links: string[] = [];
  const seen = new Set<string>();
  let qualifying = 0;
  $("a[href]").each((_, element) => {
    const href = $(element).attr("href");
    if (!href) return;
    const absolute = requestUrl(href, base);
    if (!absolute || !sameSite(absolute, domain) || isSkippableAsset(absolute) || seen.has(absolute)) return;
    seen.add(absolute);
    qualifying += 1;
    if (links.length >= 400) return;
    links.push(absolute);
  });
  return { links, seen: qualifying };
}

function originFrom(url: string, fallback: string): string {
  try {
    const parsed = new URL(url);
    return `${parsed.protocol}//${parsed.host}/`;
  } catch {
    return fallback;
  }
}

function benignSeedRedirect(start: string, finalUrl: string): boolean {
  try {
    const from = new URL(start);
    const to = new URL(finalUrl);
    if (hostKey(from.hostname) !== hostKey(to.hostname)) return false;
    const path = (value: string) => (value.length > 1 ? value.replace(/\/+$/, "") : value);
    return path(from.pathname) === path(to.pathname) && from.search === to.search;
  } catch {
    return false;
  }
}

function isArchivePath(url: string): boolean {
  try {
    return /^\/(tag|category|author)(\/|$)/.test(new URL(url).pathname.toLowerCase());
  } catch {
    return false;
  }
}

function emptyRaw(url: string): RawResponse {
  return { url, status: 0, headers: {}, body: "" };
}

function retryAfterMs(headers: Record<string, string>, priorAttempts: number, nowMs: number): number {
  const raw = headerValue(headers, "retry-after")?.trim();
  if (raw) {
    if (/^\d+(\.\d+)?$/.test(raw)) return Math.min(MAX_RETRY_AFTER_MS, Math.round(Number(raw) * 1000));
    const when = Date.parse(raw);
    if (Number.isFinite(when)) return Math.min(MAX_RETRY_AFTER_MS, Math.max(0, when - nowMs));
  }
  return Math.min(MAX_RETRY_AFTER_MS, 1000 * 2 ** Math.max(0, priorAttempts - 1));
}

function headerValue(headers: Record<string, string>, name: string): string | undefined {
  if (headers[name]) return headers[name];
  const lower = name.toLowerCase();
  if (headers[lower]) return headers[lower];
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === lower) return value;
  }
  return undefined;
}

function blank(requestedUrl: string, finalUrl: string, extra: Partial<CrawlHit>): CrawlHit {
  return {
    requestedUrl,
    finalUrl,
    status: 0,
    redirectChain: [],
    redirectStatuses: [],
    headers: EMPTY_HEADERS,
    body: "",
    contentType: "",
    offHost: false,
    jsRendered: false,
    jsRenderFailed: false,
    renderState: "not_needed",
    renderReason: null,
    fromSitemap: false,
    fetchFailed: false,
    error: null,
    rateLimited: false,
    ...extra,
  };
}
