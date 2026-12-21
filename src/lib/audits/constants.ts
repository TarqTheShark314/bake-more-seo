export const AUDIT_USER_AGENT = "SEOPlatformAudit/1.0 (+internal; site audit)";
export const DEFAULT_CRAWL_PAGE_CAP = 50;
export const MAX_CRAWL_PAGE_CAP = 1500;
export const MAX_ROBOTS_DELAY_MS = 5_000;
export const LIVE_CRAWL_DELAY_MS = 250;

/**
 * Hard limit for one live audit on this Hobby project (Fluid maximum is 300s).
 * A higher maxDuration is rejected. The crawler stops
 * AUDIT_CRAWL_STOP_BUFFER_SECONDS before this so it can save pages and mark
 * the run completed instead of staying "running" after a platform kill.
 */
export const AUDIT_FUNCTION_MAX_DURATION_SECONDS = 300;

/**
 * Wall-clock crawl time for one chunk. The function limit stays 300s.
 * Stopping at 200s leaves about 100s to persist the frontier and return,
 * which is the gap a 90s reserve still missed when scoring ran in the same call.
 */
export const AUDIT_CHUNK_BUDGET_SECONDS = 200;

/**
 * Pages fetched in one chunk, even when responses are faster than the time budget.
 * 120 pages at the polite delay fits inside the chunk budget. Twenty passes still
 * cover the 1500 page cap; the self-chain does not stop at the n8n pass cap.
 */
export const AUDIT_CHUNK_PAGE_LIMIT = 120;

/**
 * Wall-clock reserve at the end of the function, used to persist the run and return JSON.
 * The crawl stops when this much time is left, instead of waiting for the platform kill.
 * 90s: a Riverbend pass that reserved 60s still committed its partial at ~261s and never
 * flushed HTTP before the 300s kill. Parsing now happens during the crawl. The reserve
 * covers the checkpoint write, scoring when it fits, and the response.
 */
export const AUDIT_CRAWL_STOP_BUFFER_SECONDS = 90;

/**
 * Last slice of the function, kept for the HTTP response after the partial is saved.
 * Scoring and issue inserts are skipped once this little time remains. The checkpoint
 * and the completed partial row are already stored, so the handler can return
 * needsAnotherPass before the platform kill.
 */
export const AUDIT_RESPONSE_RESERVE_SECONDS = 20;

/** Epoch ms after which a partial pass skips scoring and returns. */
export function auditFindingsDeadlineMs(startedAtMs: number, budgetMs: number): number {
  const budget = Number.isFinite(budgetMs) ? budgetMs : 0;
  const started = Number.isFinite(startedAtMs) ? startedAtMs : 0;
  return started + budget - AUDIT_RESPONSE_RESERVE_SECONDS * 1000;
}

/**
 * A partial crawl older than this starts over. Same window as the monthly audit schedule.
 * Passes inside one n8n sweep are minutes apart and always resume.
 */
export const AUDIT_CONTINUATION_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

/**
 * One n8n sweep stops chaining a project after this many partial passes.
 * The partial row stays resumable until AUDIT_CONTINUATION_MAX_AGE_MS.
 * At ~1.1s/page and a 90s save buffer, a pass holds about 187 pages, so 20 passes
 * cover the 1500 page cap even when origin responses run slower than the plan.
 */
export const AUDIT_CONTINUATION_SWEEP_PASSES = 20;

/**
 * After the function limit plus this grace, a row still marked "running" is closed
 * as failed. The previous lock was 15 minutes, which blocked the next audit after a kill.
 */
export const AUDIT_STALE_RUN_GRACE_SECONDS = 60;

/**
 * Fetch allowance on top of the polite delay.
 * A local Riverbend crawl was about 585ms per page. The same site on Vercel (iad1)
 * crawled 227 pages in about 235–250s, which is about 1.0–1.1s per page.
 * 250ms delay + 850ms fetch reserve plans 1.1s per page. The wall-clock stop,
 * not this estimate, ends a pass. Later passes continue until the page cap.
 */
export const LIVE_CRAWL_FETCH_RESERVE_MS = 850;

/**
 * Upper bound on sitemap documents read per crawl (the index counts).
 * Shopify-style indexes often have more than three children.
 */
export const MAX_SITEMAP_FILES = 25;

/**
 * Fixed overhead used only by the preflight time estimate.
 * The crawler may read up to MAX_SITEMAP_FILES sitemap documents, and llms.txt
 * is fetched without the polite delay on the first pass. Archive URLs are queued
 * after content so the cap is spent on pages that can rank. A pass that hits the
 * time budget saves its queue and the next run continues. The estimate is for the
 * one-page refusal and for how many pages one pass should hold.
 */
export const LIVE_CRAWL_OVERHEAD_REQUESTS = 4;

export function clampPageCap(value: number | null | undefined): number {
  if (value === null || value === undefined || !Number.isInteger(value)) return DEFAULT_CRAWL_PAGE_CAP;
  return Math.min(MAX_CRAWL_PAGE_CAP, Math.max(1, value));
}

/**
 * Stop buffer passed into the crawler for one chunk.
 * At the full 300s budget this is 100s, so the page loop stops at 200s.
 * A shorter invocation still keeps the historical 90s reserve.
 */
export function chunkStopBufferMs(functionBudgetMs: number): number {
  const budget = Number.isFinite(functionBudgetMs) ? functionBudgetMs : 0;
  const reserve = Math.max(0, budget - AUDIT_CHUNK_BUDGET_SECONDS * 1000);
  return Math.max(AUDIT_CRAWL_STOP_BUFFER_SECONDS * 1000, reserve);
}

/**
 * Exclusive window for one chunk: the function limit plus the stale grace.
 * 360s is longer than the 300s kill on purpose. The platform ends the invocation
 * before this lease expires, so the chunk that claimed the run is the only one
 * that can still be writing the checkpoint or finishing the row. saveCheckpoint
 * and finishRun do not re-check the lease token. A second claim cannot hold the
 * run until after that writer is already dead.
 */
export function auditChunkLeaseMs(): number {
  return (AUDIT_FUNCTION_MAX_DURATION_SECONDS + AUDIT_STALE_RUN_GRACE_SECONDS) * 1000;
}

export function liveCrawlPlanningBudgetMs(maxDurationMs: number): number {
  const budget = Number.isFinite(maxDurationMs) ? maxDurationMs : 0;
  return Math.max(0, budget - AUDIT_CRAWL_STOP_BUFFER_SECONDS * 1000);
}

export function estimateLiveCrawlMs(pageCap: number, delayMs: number): number {
  const pages = Math.max(0, Math.floor(pageCap));
  const requests = pages + LIVE_CRAWL_OVERHEAD_REQUESTS;
  const delays = Math.max(0, requests - 1) * Math.max(0, delayMs);
  return delays + requests * LIVE_CRAWL_FETCH_RESERVE_MS;
}

export function maxPageCapForBudget(delayMs: number, budgetMs: number): number {
  let best = 0;
  let lo = 1;
  let hi = MAX_CRAWL_PAGE_CAP;
  while (lo <= hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (estimateLiveCrawlMs(mid, delayMs) <= budgetMs) {
      best = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return best;
}

export function liveCrawlBudgetError(pageCap: number, delayMs: number, budgetMs: number): string | null {
  const needed = estimateLiveCrawlMs(pageCap, delayMs);
  if (needed <= budgetMs) return null;
  const perPass = maxPageCapForBudget(delayMs, liveCrawlPlanningBudgetMs(budgetMs));
  const neededSeconds = Math.ceil(needed / 1000);
  const budgetSeconds = Math.floor(budgetMs / 1000);
  const advice =
    perPass < 1
      ? "This delay cannot fit even one page inside the function limit."
      : `One pass fits about ${perPass} pages before the save buffer. Later passes continue until the page cap.`;
  return `A live crawl of ${pageCap} pages at ${delayMs}ms between requests needs about ${neededSeconds}s. The audit function stops at ${budgetSeconds}s. ${advice}`;
}
