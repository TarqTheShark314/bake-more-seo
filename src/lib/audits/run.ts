import { randomUUID } from "node:crypto";
import {
  AUDIT_CHUNK_BUDGET_SECONDS,
  AUDIT_CHUNK_PAGE_LIMIT,
  AUDIT_CONTINUATION_MAX_AGE_MS,
  AUDIT_CONTINUATION_SWEEP_PASSES,
  AUDIT_CRAWL_STOP_BUFFER_SECONDS,
  AUDIT_FUNCTION_MAX_DURATION_SECONDS,
  LIVE_CRAWL_DELAY_MS,
  auditChunkLeaseMs,
  auditFindingsDeadlineMs,
  chunkStopBufferMs,
  clampPageCap,
  liveCrawlBudgetError,
  liveCrawlPlanningBudgetMs,
  maxPageCapForBudget,
} from "@/lib/audits/constants";
import { staleAuditRunMessage } from "@/lib/audits/claim";
import {
  checkpointPageFromPrepared,
  coverageForCrawl,
  fetchedUrlsFromPages,
  queueRemaining,
  type CheckpointPage,
  type CrawlCheckpoint,
} from "@/lib/audits/checkpoint";
import { crawlSite, type CrawlResult } from "@/lib/audits/crawl";
import { checkExternalLinks, EXTERNAL_LINK_BUDGET_MS, httpExternalProbe } from "@/lib/audits/external";
import type { PageFetcher } from "@/lib/audits/fetch";
import { observeSiteRetrieval, retrievalPageFromHit, type RetrievalPage } from "@/lib/aeo/site-retrieval";
import { canScorePage, parseHit } from "@/lib/audits/parse";
import { deriveRenderState, RENDER_CAP_PER_RUN } from "@/lib/audits/render-decision";
import { capturesFromHits } from "@/lib/audits/captures";
import { storedErrorMessage } from "@/lib/audits/stored-text";
import { runAiProbes } from "@/lib/audits/probes";
import { assessUrl, nodeLookup, pinnedDispatcher } from "@/lib/net/ssrf";
import { auditAccessHeader, createLiveFetcher } from "@/lib/audits/fetch";
import { createFixtureFetcher } from "@/lib/audits/fixtures";
import { resolveAuditMode } from "@/lib/audits/mode";
import { createPlaywrightRenderer, type JsRenderer } from "@/lib/audits/playwright";
import { createRemoteRenderer } from "@/lib/audits/render-host";
import { disabledRenderer, renderProfiles, type DeviceProfileId, type PageRenderer } from "@/lib/audits/render";
import { issueIdentity, scorePriority } from "@/lib/audits/priority";
import { evaluateAudit, type PreparedHit } from "@/lib/audits/rules";
import { AuditError, type AuditCoverage, type AuditFinding, type AuditMode, type AuditRun, type StoredAuditIssue } from "@/lib/audits/types";
import type { Project, RenderViewport, Stores } from "@/lib/store/types";

export type AuditRunResult = {
  run: AuditRun;
  issues: StoredAuditIssue[];
  mode: AuditMode;
};

export type PreparedSiteAudit = {
  run: AuditRun;
  /** True when a row was already running. No new row was inserted. */
  alreadyRunning: boolean;
  prior: { run: AuditRun; checkpoint: CrawlCheckpoint } | null;
  mode: AuditMode;
  requestedCap: number;
  delayMs: number;
  budgetMs: number;
};

/**
 * Inserts the audit_runs row, or returns the row already marked running.
 * Does not crawl. Live crawls still refuse to start when one page cannot
 * finish before the save buffer.
 */
export async function prepareSiteAudit(input: {
  project: Project;
  stores: Stores;
  env?: NodeJS.ProcessEnv;
  pageCap?: number;
  /** Remaining function time until the platform kill. Live crawls plan to finish before the save buffer. */
  budgetMs?: number;
  now?: Date;
  /** How long a running chunk keeps other callers out. Defaults to the function limit plus grace. */
  leaseMs?: number;
}): Promise<PreparedSiteAudit> {
  const env = input.env ?? process.env;
  const now = input.now ?? new Date();
  const mode = resolveAuditMode(env, input.project.primaryDomain);
  const requestedCap = clampPageCap(input.pageCap ?? input.project.crawlPageCap);
  const delayMs = mode === "mock" ? 0 : delayFromEnv(env);
  const budgetMs = input.budgetMs ?? AUDIT_FUNCTION_MAX_DURATION_SECONDS * 1000;
  const leaseMs = input.leaseMs ?? auditChunkLeaseMs();
  await settleStaleAuditRun(input.stores, input.project.id, now, leaseMs);
  const claimed = await input.stores.audits.claimAuditRun({
    projectId: input.project.id,
    mode,
    pageCap: requestedCap,
    domain: input.project.primaryDomain,
    now,
    leaseMs,
    token: randomUUID(),
    beforeCreate: () => {
      if (mode === "live") assertLiveCrawlCanStart(requestedCap, delayMs, budgetMs);
    },
  });
  if (claimed.outcome === "busy") {
    return {
      run: claimed.run,
      alreadyRunning: true,
      prior: null,
      mode: claimed.run.mode,
      requestedCap: claimed.run.pageCap,
      delayMs,
      budgetMs,
    };
  }
  return {
    run: claimed.run,
    alreadyRunning: false,
    prior: claimed.prior,
    mode,
    requestedCap,
    delayMs,
    budgetMs,
  };
}

async function adoptPreparedRun(
  existingRun: AuditRun,
  input: {
    project: Project;
    stores: Stores;
    env?: NodeJS.ProcessEnv;
    budgetMs?: number;
    now?: Date;
  },
): Promise<PreparedSiteAudit> {
  if (existingRun.projectId !== input.project.id || existingRun.status !== "running") {
    throw new AuditError("An audit is already running for this project.");
  }
  const env = input.env ?? process.env;
  const now = input.now ?? new Date();
  const mode = existingRun.mode;
  const requestedCap = existingRun.pageCap;
  const delayMs = mode === "mock" ? 0 : delayFromEnv(env);
  const budgetMs = input.budgetMs ?? AUDIT_FUNCTION_MAX_DURATION_SECONDS * 1000;
  const own = await input.stores.audits.getCheckpoint(input.project.id, existingRun.id);
  const linked = await loadContinuation({
    stores: input.stores,
    projectId: input.project.id,
    domain: input.project.primaryDomain,
    mode,
    pageCap: requestedCap,
    now,
  });
  const ownUsable = own && own.domain === input.project.primaryDomain && own.targetCap === requestedCap;
  const prior = ownUsable && (!linked || own.pages.length >= linked.checkpoint.pages.length) ? { run: existingRun, checkpoint: own } : linked;
  return { run: existingRun, alreadyRunning: false, prior, mode, requestedCap, delayMs, budgetMs };
}

export async function runSiteAudit(input: {
  project: Project;
  stores: Stores;
  env?: NodeJS.ProcessEnv;
  fetcher?: PageFetcher;
  renderer?: JsRenderer;
  pageRenderer?: PageRenderer;
  probeFetch?: (url: string, userAgent: string) => Promise<{ status: number }>;
  pageCap?: number;
  /** Remaining function time until the platform kill. Live crawls plan to finish before the save buffer. */
  budgetMs?: number;
  now?: Date;
  /** Clock for the crawl time budget. Defaults to Date.now. */
  clock?: () => number;
  /** Newly fetched pages per chunk. Live crawls default to AUDIT_CHUNK_PAGE_LIMIT. */
  chunkPageLimit?: number;
  leaseMs?: number;
  /**
   * Row already inserted by prepareSiteAudit. The crawl finishes this row
   * instead of opening another, so a caller can return the id before the crawl.
   */
  existingRun?: AuditRun;
}): Promise<AuditRunResult> {
  const env = input.env ?? process.env;
  const now = input.now ?? new Date();
  const clock = input.clock ?? Date.now;
  const startedAtMs = clock();
  const prepared = input.existingRun
    ? await adoptPreparedRun(input.existingRun, input)
    : await prepareSiteAudit({
        project: input.project,
        stores: input.stores,
        env,
        pageCap: input.pageCap,
        budgetMs: input.budgetMs,
        now,
        leaseMs: input.leaseMs,
      });
  if (prepared.alreadyRunning) throw new AuditError("An audit is already running for this project.");
  const { run, prior, mode, requestedCap, delayMs, budgetMs } = prepared;
  const passIndex = run.passIndex;

  let persisted = false;
  try {
    const fetcher = input.fetcher ?? (mode === "mock" ? createFixtureFetcher(input.project.primaryDomain) : createLiveFetcher(fetch, nodeLookup, auditAccessHeader(env, input.project.primaryDomain)));
    const renderSettings = await input.stores.audits.getRenderSettings(input.project.id);
    const remoteReady = mode === "live" && canRemoteRender(env);
    const injected = input.pageRenderer;
    const profiles = injected
      ? renderProfiles(env).length > 0
        ? renderProfiles(env)
        : (["desktop"] as DeviceProfileId[])
      : mode === "mock"
        ? []
        : profilesForRun(env, renderSettings.viewport, remoteReady);
    const renderer = profiles.length > 0 ? async () => null : (input.renderer ?? (mode === "mock" ? async () => null : createPlaywrightRenderer(env)));
    const pageRenderer = profiles.length === 0 ? undefined : (injected ?? (remoteReady ? createRemoteRenderer(env) ?? disabledRenderer() : disabledRenderer()));
    const renderedUrls = (prior?.checkpoint.pages ?? [])
      .filter((page) => page.hit.renderState === "rendered" || page.hit.jsRendered)
      .map((page) => page.hit.finalUrl);
    const already = prior?.checkpoint.pages.length ?? 0;
    const remaining = Math.max(0, requestedCap - already);
    const crawled =
      remaining > 0
        ? await crawlSite({
            domain: input.project.primaryDomain,
            pageCap: remaining,
            fetcher,
            renderer,
            pageRenderer,
            profiles,
            renderCap: RENDER_CAP_PER_RUN,
            renderOptIn: mode === "live" && renderSettings.optIn,
            renderedUrls,
            pendingRenderUrls: prior?.checkpoint.renderQueue ?? [],
            projectId: input.project.id,
            delayMs,
            maxDurationMs: mode === "live" ? budgetMs : undefined,
            stopBufferMs: mode === "live" ? chunkStopBufferMs(budgetMs) : undefined,
            chunkPageLimit: input.chunkPageLimit ?? (mode === "live" ? AUDIT_CHUNK_PAGE_LIMIT : undefined),
            startedAtMs,
            now: clock,
            resume: prior
              ? {
                  frontier: prior.checkpoint.frontier,
                  blocked: prior.checkpoint.blocked,
                  sitemapFound: prior.checkpoint.sitemapFound,
                }
              : undefined,
          })
        : null;
    if (crawled && env.AUDIT_CAPTURE === "1") {
      // Captures are a debugging record. Losing them must not lose the crawl.
      try {
        await input.stores.audits.saveCaptures(input.project.id, run.id, capturesFromHits(crawled.pages));
      } catch (error) {
        console.error("Audit page captures were not saved.", { runId: run.id, error: storedErrorMessage(error, "Capture save failed.") });
      }
    }
    if (env.AUDIT_AI_UA_PROBE === "1") {
      const probes = await runAiProbes({
        url: `https://${input.project.primaryDomain}/`,
        enabled: true,
        lookup: nodeLookup,
        fetch:
          input.probeFetch ??
          (async (url, userAgent) => {
            const decision = await assessUrl(url, nodeLookup);
            if (!decision.ok) throw new Error(decision.reason);
            const dispatcher = pinnedDispatcher(decision.addresses);
            try {
              const response = await fetch(url, { headers: { "user-agent": userAgent }, redirect: "manual", dispatcher } as RequestInit & { dispatcher: unknown });
              return { status: response.status };
            } finally {
              await dispatcher.close();
            }
          }),
      });
      await input.stores.audits.saveProbes(input.project.id, run.id, probes);
    }
    if (prior && crawled) applyFulfilledRenders(prior.checkpoint.pages, crawled.fulfilledRenders, input.project.primaryDomain);
    const freshPages = crawled ? checkpointPagesFromCrawl(crawled) : [];
    releaseCrawlBodies(crawled);
    const mergedPages = [...(prior?.checkpoint.pages ?? []), ...freshPages];
    const retrievalCorpus = mergedPages.flatMap((page) => (page.excerpt ? [excerptPage(page)] : []));
    if (mergedPages.length === 0) {
      throw new AuditError(
        crawled?.stoppedEarly ? crawlStoppedEarlyMessage(0, requestedCap, budgetMs) : "The crawl did not fetch any pages.",
      );
    }
    const stoppedEarly = crawled?.stoppedEarly ?? false;
    const frontier = crawled?.frontier ?? prior?.checkpoint.frontier;
    if (!frontier) throw new AuditError("The crawl did not fetch any pages.");
    const coverage = coverageForCrawl({
      pagesCrawled: mergedPages.length,
      targetCap: requestedCap,
      stoppedEarly,
      queued: queueRemaining(frontier),
    });
    const blocked = crawled?.blocked ?? prior?.checkpoint.blocked ?? [];
    const sitemapFound = crawled?.sitemapFound ?? prior?.checkpoint.sitemapFound ?? false;
    const robots = crawled?.robots ?? prior?.checkpoint.robots ?? { status: null, body: null, fetchFailed: true };
    const llmsTxt = crawled?.llmsTxt ?? prior?.checkpoint.llmsTxt ?? { status: null, body: null, fetchFailed: true };
    if (coverage === "partial") {
      const truncations = crawled?.truncations ?? [];
      const renderQueue = crawled?.renderQueue ?? [];
      const checkpoint: CrawlCheckpoint = {
        version: truncations.length > 0 || renderQueue.length > 0 ? 2 : 1,
        domain: input.project.primaryDomain,
        targetCap: requestedCap,
        pass: passIndex,
        sitemapFound,
        robots,
        llmsTxt,
        blocked,
        frontier,
        pages: mergedPages,
        lease: null,
        ...(truncations.length > 0 ? { truncations } : {}),
        ...(renderQueue.length > 0 ? { renderQueue } : {}),
      };
      // Lease token is not checked here. auditChunkLeaseMs() outlasts maxDuration,
      // so this invocation is still the claim holder. See that function.
      await input.stores.audits.saveCheckpoint(input.project.id, run.id, checkpoint);
    }
    const deferFindings = coverage === "partial";
    const findingsDeadline = auditFindingsDeadlineMs(startedAtMs, budgetMs);
    const score = async () => {
      const brokenExternalUrls =
        mode === "live" && !input.fetcher
          ? await checkExternalLinks({
              urls: mergedPages.flatMap((page) => page.parsed?.externalLinks ?? []),
              probe: httpExternalProbe(),
              deadlineMs: findingsDeadline,
              now: clock,
              minRemainingMs: EXTERNAL_LINK_BUDGET_MS,
            })
          : new Set<string>();
      return scoreAudit({
        stores: input.stores,
        project: input.project,
        runId: run.id,
        pages: mergedPages,
        blocked,
        sitemapFound,
        robots,
        llmsTxt,
        brokenExternalUrls,
        crawlPartial: coverage !== "complete" || stoppedEarly || queueRemaining(frontier) > 0,
      });
    };
    const activePrompts = (await input.stores.aeo.listPrompts(input.project.id)).filter((prompt) => prompt.active).map((prompt) => prompt.text);
    const observation = await observeSiteRetrieval({
      domain: input.project.primaryDomain,
      coverage,
      prompts: activePrompts,
      pages: retrievalCorpus,
    });
    await input.stores.audits.saveSiteRetrievals(input.project.id, run.id, observation);
    await input.stores.audits.saveRenderPages(input.project.id, run.id, renderRows(mergedPages));
    const fetchedUrls = fetchedUrlsFromPages(mergedPages);
    let issues: StoredAuditIssue[] = [];
    if (coverage !== "partial") {
      const existing = await input.stores.audits.listIssues(input.project.id, run.id);
      issues = existing.length > 0 ? existing : await score();
    }
    const note = crawlFinishNote({
      coverage,
      pagesCrawled: mergedPages.length,
      pageCap: requestedCap,
      budgetMs,
      passIndex,
      findingsDeferred: deferFindings,
    });
    // Same lease window as the checkpoint write above: this call still owns the run.
    const finished = await input.stores.audits.finishRun(input.project.id, run.id, {
      status: "completed",
      pagesCrawled: mergedPages.length,
      issueCount: issues.length,
      error: note,
      finishedAt: new Date(),
      coverage,
      fetchedUrls,
    });
    if (!finished) throw new AuditError("Could not save the audit run.");
    persisted = true;
    try {
      if (coverage === "complete") await input.stores.audits.deleteProjectCheckpoints(input.project.id);
      else {
        if (prior && prior.run.id !== run.id) await input.stores.audits.deleteCheckpoint(input.project.id, prior.run.id);
        if (run.continuesFrom && run.continuesFrom !== run.id) await input.stores.audits.deleteCheckpoint(input.project.id, run.continuesFrom);
      }
    } catch {
      // The run is already saved. A checkpoint delete must not flip it to failed.
    }
    return { run: finished, issues, mode };
  } catch (error) {
    const message = storedErrorMessage(error);
    if (persisted) {
      const saved = await input.stores.audits.getRun(input.project.id, run.id);
      if (saved?.status === "completed") return { run: saved, issues: [], mode };
    } else {
      await input.stores.audits.finishRun(input.project.id, run.id, {
        status: "failed",
        pagesCrawled: 0,
        issueCount: 0,
        error: message,
        finishedAt: new Date(),
      });
    }
    if (error instanceof AuditError) throw error;
    throw new AuditError(message);
  }
}

function profilesForRun(env: NodeJS.ProcessEnv, viewport: RenderViewport, remoteReady: boolean): DeviceProfileId[] {
  const flagged = renderProfiles(env);
  if (flagged.length > 0) return flagged;
  if (!remoteReady) return [];
  if (viewport === "both") return ["desktop", "mobile"];
  return [viewport === "mobile" ? "mobile" : "desktop"];
}

function canRemoteRender(env: NodeJS.ProcessEnv): boolean {
  const secret = env.AUTH_SECRET?.trim() ?? "";
  if (secret.length < 32) return false;
  return Boolean(env.AUDIT_RENDER_URL?.trim() || env.VERCEL_URL?.trim());
}

function applyFulfilledRenders(pages: CheckpointPage[], fulfilled: Array<{ url: string; html: string }>, domain: string) {
  for (const item of fulfilled) {
    const page = pages.find((candidate) => candidate.hit.finalUrl === item.url || candidate.hit.requestedUrl === item.url);
    if (!page) continue;
    page.hit = { ...page.hit, jsRendered: true, jsRenderFailed: false, renderState: "rendered", renderReason: null };
    const hit = { ...page.hit, body: item.html, headers: {}, rawBody: "" };
    page.parsed = canScorePage(hit) ? parseHit(hit, domain) : page.parsed;
    const retrieval = retrievalPageFromHit(hit, page.parsed);
    page.excerpt = {
      url: retrieval.url,
      status: retrieval.status,
      renderState: retrieval.renderState,
      rawText: retrieval.rawText,
      renderedText: retrieval.renderedText,
      headings: retrieval.headings,
      links: retrieval.links.slice(0, 40),
      fromSitemap: retrieval.fromSitemap,
    };
  }
}

function renderRows(pages: CheckpointPage[]): Array<{ url: string; renderState: ReturnType<typeof deriveRenderState>; detail: string | null }> {
  const rows: Array<{ url: string; renderState: ReturnType<typeof deriveRenderState>; detail: string | null }> = [];
  const seen = new Set<string>();
  for (const page of pages) {
    const url = page.hit.finalUrl || page.hit.requestedUrl;
    if (!url || seen.has(url)) continue;
    seen.add(url);
    rows.push({ url, renderState: deriveRenderState(page.hit), detail: page.hit.renderReason ?? null });
  }
  return rows;
}

function excerptPage(page: CheckpointPage): RetrievalPage {
  const excerpt = page.excerpt;
  if (!excerpt) {
    return {
      url: page.hit.finalUrl,
      status: page.hit.status,
      renderState: deriveRenderState(page.hit),
      rawText: "",
      renderedText: null,
      headings: [],
      links: [],
      fromSitemap: page.hit.fromSitemap,
      textStored: false,
    };
  }
  return {
    url: excerpt.url,
    status: excerpt.status,
    renderState: excerpt.renderState,
    rawText: excerpt.rawText,
    renderedText: excerpt.renderedText,
    headings: excerpt.headings,
    links: excerpt.links,
    fromSitemap: excerpt.fromSitemap,
    textStored: true,
  };
}

function checkpointPagesFromCrawl(crawled: CrawlResult): CheckpointPage[] {
  return crawled.pages.map((hit, index) => checkpointPageFromPrepared(hit, crawled.prepared[index] ?? null));
}

function releaseCrawlBodies(crawled: CrawlResult | null): void {
  if (!crawled) return;
  for (const page of crawled.pages) {
    page.body = "";
    page.headers = {};
  }
}

async function scoreAudit(input: {
  stores: Stores;
  project: Project;
  runId: string;
  pages: CheckpointPage[];
  blocked: CrawlResult["blocked"];
  sitemapFound: boolean;
  robots: CrawlResult["robots"];
  llmsTxt: CrawlResult["llmsTxt"];
  brokenExternalUrls?: Set<string>;
  crawlPartial?: boolean;
}): Promise<StoredAuditIssue[]> {
  const prepared: PreparedHit[] = input.pages.map((page) => ({
    hit: { ...page.hit, body: "", headers: {} },
    parsed: page.parsed,
  }));
  const findings = evaluateAudit({
    domain: input.project.primaryDomain,
    pages: prepared.map((item) => item.hit),
    prepared,
    blocked: input.blocked,
    sitemapFound: input.sitemapFound,
    robots: input.robots,
    llmsTxt: input.llmsTxt,
    brokenExternalUrls: input.brokenExternalUrls,
    crawlPartial: input.crawlPartial,
  });
  const ignored = await ignoredIdentities(input.stores, input.project.id, input.runId);
  return input.stores.audits.insertIssues(input.project.id, findings.map((item) => toIssueInsert(item, input.project, input.runId, ignored)));
}

function toIssueInsert(item: AuditFinding, project: Project, runId: string, ignored: Set<string>) {
  const evidence = item.evidence;
  const priority = scorePriority(item, project.primaryDomain);
  const status = ignored.has(issueIdentity({ url: item.url, code: item.code, evidence })) ? "ignored" : "open";
  return {
    ...item,
    projectId: project.id,
    runId,
    evidence,
    priority,
    status,
  } as const;
}

async function ignoredIdentities(stores: Stores, projectId: string, currentRunId: string): Promise<Set<string>> {
  const ignored = new Set<string>();
  const history = await stores.audits.listRuns(projectId, AUDIT_CONTINUATION_SWEEP_PASSES + 2);
  const source = history.find((run) => run.id !== currentRunId && run.status === "completed" && run.issueCount > 0);
  if (!source) return ignored;
  const priorIssues = await stores.audits.listIssues(projectId, source.id);
  for (const issue of priorIssues) {
    if (issue.status === "ignored") ignored.add(issueIdentity(issue));
  }
  return ignored;
}

function delayFromEnv(env: NodeJS.ProcessEnv): number {
  const raw = env.AUDIT_DELAY_MS?.trim();
  if (raw && /^\d+$/.test(raw)) return Math.min(Number(raw), 5_000);
  return LIVE_CRAWL_DELAY_MS;
}

function assertLiveCrawlCanStart(requestedCap: number, delayMs: number, budgetMs: number): void {
  const safe = maxPageCapForBudget(delayMs, liveCrawlPlanningBudgetMs(budgetMs));
  if (safe >= 1) return;
  const message =
    liveCrawlBudgetError(requestedCap, delayMs, budgetMs) ??
    `A live crawl cannot finish ${AUDIT_CRAWL_STOP_BUFFER_SECONDS}s before the function limit.`;
  throw new AuditError(message);
}

function crawlStoppedEarlyMessage(pagesCrawled: number, pageCap: number, budgetMs: number): string {
  const limitSeconds = Math.max(0, Math.floor(budgetMs / 1000));
  return `Crawl stopped for the chunk budget. Saved ${pagesCrawled} of ${pageCap} pages. A chunk stops after about ${AUDIT_CHUNK_BUDGET_SECONDS}s or ${AUDIT_CHUNK_PAGE_LIMIT} pages, inside the ${limitSeconds}s function limit.`;
}

function crawlFinishNote(input: {
  coverage: AuditCoverage;
  pagesCrawled: number;
  pageCap: number;
  budgetMs: number;
  passIndex: number;
  findingsDeferred?: boolean;
}): string | null {
  if (input.coverage === "partial") {
    const stopped = crawlStoppedEarlyMessage(input.pagesCrawled, input.pageCap, input.budgetMs);
    const tail = input.findingsDeferred
      ? "Interim findings were deferred so this pass could return before the function limit. Scoring runs once when the crawl finishes."
      : "Site-wide link counts are interim until the crawl finishes.";
    return `${stopped} Pass ${input.passIndex} is partial. Another pass will continue this crawl. ${tail}`;
  }
  if (input.passIndex > 1) {
    return `Crawl complete across ${input.passIndex} passes. Saved ${input.pagesCrawled} of ${input.pageCap} pages.`;
  }
  return null;
}

async function loadContinuation(input: {
  stores: Stores;
  projectId: string;
  domain: string;
  mode: AuditMode;
  pageCap: number;
  now: Date;
}): Promise<{ run: AuditRun; checkpoint: CrawlCheckpoint } | null> {
  const latest = await input.stores.audits.latestCompleted(input.projectId);
  if (!latest || latest.coverage !== "partial" || latest.mode !== input.mode || latest.pageCap !== input.pageCap) return null;
  if (!latest.finishedAt || input.now.getTime() - latest.finishedAt.getTime() > AUDIT_CONTINUATION_MAX_AGE_MS) return null;
  const checkpoint = await input.stores.audits.getCheckpoint(input.projectId, latest.id);
  if (!checkpoint || checkpoint.domain !== input.domain || checkpoint.targetCap !== input.pageCap) return null;
  return { run: latest, checkpoint };
}

export async function settleStaleAuditRun(stores: Stores, projectId: string, now: Date, leaseMs = auditChunkLeaseMs()): Promise<void> {
  const active = await stores.audits.latestRun(projectId);
  if (active?.status !== "running") return;
  if (now.getTime() - active.startedAt.getTime() < leaseMs) return;
  // Defined path for a stale running row that already saved a frontier: leave it running.
  // The next claimAuditRun resumes that same row when the checkpoint matches the domain,
  // mode, and page cap. A checkpoint that does not match is failed inside the claim,
  // and that claim inserts the new run. This function only fails a stale row with no checkpoint.
  if (await stores.audits.getCheckpoint(projectId, active.id)) return;
  await stores.audits.finishRun(projectId, active.id, {
    status: "failed",
    pagesCrawled: active.pagesCrawled,
    issueCount: active.issueCount,
    error: staleAuditRunMessage(leaseMs),
    finishedAt: now,
  });
}
