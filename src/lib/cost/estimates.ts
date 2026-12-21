/**
 * Pre-flight estimates from DataForSEO's published prices (Labs Google live
 * and Google Organic live). The ledger still stores the response `cost`.
 *
 * Labs Google live, except the historical endpoints: $0.012 per task + $0.00012
 * per returned item. Clickstream is off, so the price is not doubled.
 * Historical Rank Overview: $0.12 per task + $0.0012 per month.
 * Google Organic live: $0.002 per 10 results. Depth 100 is 10 pages.
 */
const LABS_TASK_USD = 0.012;
const LABS_ITEM_USD = 0.00012;
const HISTORY_TASK_USD = 0.12;
const HISTORY_MONTH_USD = 0.0012;
const SERP_LIVE_PAGE_USD = 0.002;

function labsList(items: number): number {
  return round(LABS_TASK_USD + Math.max(0, items) * LABS_ITEM_USD);
}

export function estimateKeywordOverview(keywordCount: number): number {
  return labsList(keywordCount);
}

export function estimateKeywordIdeas(limit: number): number {
  return labsList(limit);
}

export function estimateRankedKeywords(limit: number): number {
  return labsList(limit);
}

export function estimateDomainIntersection(limit: number): number {
  return labsList(limit);
}

export function estimateBulkTraffic(targetCount: number): number {
  return labsList(targetCount);
}

/** One domain row. */
export function estimateDomainRankOverview(): number {
  return labsList(1);
}

/** Months in the history window the domain panel requests. Default is 13. */
export function estimateHistoricalRankOverview(months = 13): number {
  return round(HISTORY_TASK_USD + Math.max(0, months) * HISTORY_MONTH_USD);
}

export function estimateRelevantPages(limit: number): number {
  return labsList(limit);
}

/** Labs competitors_domain. A guard, not an invoice. Same shape as the other Labs list calls. */
export function estimateCompetitorsDomain(limit: number): number {
  return labsList(limit);
}

/**
 * DataForSEO Backlinks live mode, published as $0.024 per task plus $0.000036 per returned row.
 * Summary is guarded as one row. List calls are guarded at the requested limit.
 * A guard, not an invoice. The ledger stores the response `cost`.
 */
const BACKLINK_TASK_USD = 0.024;
const BACKLINK_ROW_USD = 0.000036;

export function estimateBacklinks(rows: number): number {
  return round(BACKLINK_TASK_USD + Math.max(1, rows) * BACKLINK_ROW_USD);
}

/** Standard-queue price, $0.0006 per 10 results. Not what the live rank check buys. */
const SERP_STANDARD_USD = 0.0006;

export function estimateSerp(keywordCount: number): number {
  return round(Math.max(0, keywordCount) * SERP_STANDARD_USD);
}

export type SerpPriceExtras = {
  /** One extra standard or live page. DataForSEO refunds it when no asynchronous overview is returned. */
  loadAsyncAiOverview?: boolean;
  /** One extra page per task, charged whether or not the SERP was poisoned. */
  resolvePoisonedResults?: boolean;
};

function serpExtraPages(extras?: boolean | SerpPriceExtras): number {
  const flags = typeof extras === "boolean" ? { loadAsyncAiOverview: extras } : extras ?? {};
  return (flags.loadAsyncAiOverview ? 1 : 0) + (flags.resolvePoisonedResults ? 1 : 0);
}

/** Standard-queue organic SERP. Depth 100 is 10 pages. Each extra flag adds one $0.0006 page per task. */
export function estimateStandardOrganic(keywordCount: number, depth = 100, extras?: boolean | SerpPriceExtras): number {
  const pages = Math.max(1, Math.ceil(Math.max(0, depth) / 10)) + serpExtraPages(extras);
  return round(Math.max(0, keywordCount) * SERP_STANDARD_USD * pages);
}

/**
 * Google Organic live. Depth is rounded up to the next 10 results, and each
 * 10 results is one $0.002 page. Rank checks request depth 100.
 */
export function estimateLiveOrganic(keywordCount: number, depth = 100, extras?: boolean | SerpPriceExtras): number {
  const pages = Math.max(1, Math.ceil(Math.max(0, depth) / 10)) + serpExtraPages(extras);
  return round(Math.max(0, keywordCount) * SERP_LIVE_PAGE_USD * pages);
}

/** One live SERP of the first 10 results. Content briefs use this. */
export function estimateContentSerp(): number {
  return SERP_LIVE_PAGE_USD;
}

/**
 * One LLM response. Claude uses claude-haiku-4-5 (web search supported on the
 * DataForSEO Claude models list). The guard stays near the other engines.
 */
export function estimateLlmResponse(engine: "chatgpt" | "perplexity" | "gemini" | "claude"): number {
  return engine === "claude" ? 0.04 : 0.03;
}

/** One LLM Mentions call. A guard, not an invoice. */
export const ESTIMATE_LLM_MENTIONS_USD = 0.11;

/** ChatGPT, Gemini, and Perplexity at $0.03, Claude Haiku at $0.04, plus two mention calls at $0.11. Grok and prompt AI Overview are added by the runner only when their flags are on. */
export function estimateAeo(activePrompts: number): number {
  const count = Math.max(0, activePrompts);
  return round(count * 0.03 * 3 + count * 0.04 + 0.11 * 2);
}

/** Content Analysis search guard. A task plus a small amount per requested row. Not an invoice. */
export function estimateContentAnalysis(limit: number): number {
  return round(0.02 + Math.max(1, limit) * 0.0001);
}

/** One live organic SERP at depth 10, plus the async AI Overview fee, per active prompt. An estimate, not an invoice. */
export function estimatePromptAioReservation(activePrompts: number): number {
  return estimateLiveOrganic(Math.max(0, activePrompts), 10, true);
}

/** Business Data Google My Business Info. A guard, not an invoice. */
export function estimateBusinessInfo(): number {
  return 0.01;
}

/** Business Data listings search. A guard, not an invoice. */
export function estimateBusinessListings(limit: number): number {
  return round(0.01 + Math.max(1, limit) * 0.0001);
}

/** Google local finder live. A guard, not an invoice. */
export function estimateLocalFinder(): number {
  return 0.002;
}

function round(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000;
}
