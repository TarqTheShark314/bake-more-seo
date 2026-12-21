import { retrievalPageFromHit, type RetrievalPage } from "@/lib/aeo/site-retrieval";
import type { BlockedUrl, CrawlFrontier, FetchedText } from "@/lib/audits/crawl";
import { canScorePage, parseHit } from "@/lib/audits/parse";
import type { TruncationRecord } from "@/lib/audits/truncation";
import type { AuditCoverage, CrawlHit, ParsedPage } from "@/lib/audits/types";

export { canScorePage };

export type StoredCrawlHit = Omit<CrawlHit, "body" | "headers">;

export type CheckpointPage = {
  hit: StoredCrawlHit;
  parsed: ParsedPage | null;
  /** Visible text kept so a later pass can score on-site retrievability without rendering again. */
  excerpt?: Pick<RetrievalPage, "rawText" | "renderedText" | "headings" | "links" | "renderState" | "status" | "fromSitemap"> & { url: string };
};

/**
 * Saved crawl frontier and parsed pages for a partial pass.
 * HTML bodies are not stored. Page-level fields are parsed before the body is dropped,
 * and the next pass rescores the merged pages, including inlink and duplicate checks.
 */
/** Exclusive claim for the chunk that is crawling this run. Expired leases can be taken over. */
export type CrawlLease = {
  token: string;
  /** ISO timestamp. */
  expiresAt: string;
};

export type CrawlCheckpoint = {
  version: 1 | 2;
  domain: string;
  targetCap: number;
  pass: number;
  sitemapFound: boolean;
  robots: FetchedText;
  llmsTxt: FetchedText;
  blocked: BlockedUrl[];
  frontier: CrawlFrontier;
  pages: CheckpointPage[];
  /** Present on version 2. Version 1 resumes without it. */
  truncations?: TruncationRecord[];
  renderQueue?: string[];
  /** Set while a chunk holds this run. Cleared when the chunk saves and finishes. */
  lease?: CrawlLease | null;
};

export function storedCrawlHit(hit: CrawlHit): StoredCrawlHit {
  return {
    requestedUrl: hit.requestedUrl,
    finalUrl: hit.finalUrl,
    status: hit.status,
    redirectChain: hit.redirectChain,
    redirectStatuses: hit.redirectStatuses,
    contentType: hit.contentType,
    offHost: hit.offHost,
    jsRendered: hit.jsRendered,
    jsRenderFailed: hit.jsRenderFailed,
    renderState: hit.renderState,
    renderReason: hit.renderReason ?? null,
    fromSitemap: hit.fromSitemap,
    fetchFailed: hit.fetchFailed,
    error: hit.error,
    rateLimited: hit.rateLimited === true,
  };
}

export function checkpointPageFromPrepared(hit: CrawlHit, parsed: ParsedPage | null): CheckpointPage {
  const page = retrievalPageFromHit(hit, parsed);
  return {
    hit: storedCrawlHit(hit),
    parsed,
    excerpt: {
      url: page.url,
      status: page.status,
      renderState: page.renderState,
      rawText: page.rawText,
      renderedText: page.renderedText,
      headings: page.headings,
      links: page.links.slice(0, 40),
      fromSitemap: page.fromSitemap,
    },
  };
}

export function checkpointPageFromHit(hit: CrawlHit, domain: string): CheckpointPage {
  const parsed = canScorePage(hit) ? parseHit(hit, domain) : null;
  return checkpointPageFromPrepared(hit, parsed);
}

export function coverageForCrawl(input: {
  pagesCrawled: number;
  targetCap: number;
  stoppedEarly: boolean;
  queued: number;
}): AuditCoverage {
  if (input.pagesCrawled >= input.targetCap) return "complete";
  if (!input.stoppedEarly && input.queued === 0) return "complete";
  return "partial";
}

export function queueRemaining(frontier: CrawlFrontier): number {
  return frontier.primary.length + frontier.deferred.length;
}

/** URLs the crawl read well enough to score. Failed, rate-limited, off-host, and unrendered shells are omitted. */
export function fetchedUrlsFromPages(pages: CheckpointPage[]): string[] {
  const urls: string[] = [];
  const seen = new Set<string>();
  for (const page of pages) {
    const hit = page.hit;
    if (hit.fetchFailed || hit.offHost || hit.jsRenderFailed || hit.rateLimited) continue;
    for (const url of [hit.finalUrl, hit.requestedUrl]) {
      if (!url || seen.has(url)) continue;
      seen.add(url);
      urls.push(url);
    }
  }
  return urls;
}

export function isCrawlCheckpoint(value: unknown): value is CrawlCheckpoint {
  if (!value || typeof value !== "object") return false;
  const record = value as Partial<CrawlCheckpoint>;
  if ((record.version !== 1 && record.version !== 2) || typeof record.domain !== "string" || !Number.isInteger(record.targetCap)) return false;
  if (!record.frontier || !Array.isArray(record.frontier.primary) || !Array.isArray(record.frontier.deferred)) return false;
  if (!Array.isArray(record.frontier.queued) || !Array.isArray(record.frontier.completed)) return false;
  if (!Array.isArray(record.pages) || !Array.isArray(record.blocked)) return false;
  return true;
}
