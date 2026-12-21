/**
 * Async AI Overview on rank SERPs. Off, so Monday's live check does not add that page.
 * Turning it on adds one SERP page per keyword, refunded when no asynchronous overview is returned.
 */
export const RANK_LOAD_ASYNC_AI_OVERVIEW = false;

/**
 * Cross-check organic rows against Google Web mode. On for every rank task.
 * DataForSEO charges one extra SERP page per task whether or not the page was poisoned.
 */
export const RANK_RESOLVE_POISONED_RESULTS = true;

export const RANK_SERP_EXTRAS = {
  loadAsyncAiOverview: RANK_LOAD_ASYNC_AI_OVERVIEW,
  resolvePoisonedResults: RANK_RESOLVE_POISONED_RESULTS,
} as const;
