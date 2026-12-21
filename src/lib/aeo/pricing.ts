/**
 * Published DataForSEO prices used as pre-flight guards.
 * The ledger stores the response `cost` when the provider sends one.
 * These figures are not invoices.
 *
 * Checked against DataForSEO's public pricing pages on 2026-11-23.
 */
export const AI_MODE_LIVE_ADVANCED_USD = 0.004;
export const LLM_MENTIONS_TASK_USD = 0.1;
export const LLM_MENTIONS_ROW_USD = 0.001;
export const AI_KEYWORD_VOLUME_TASK_USD = 0.01;
export const AI_KEYWORD_VOLUME_ROW_USD = 0.0001;

/** One AI Mode live-advanced SERP, rectangles left off so the price does not double. */
export function estimateAiMode(prompts: number): number {
  return round(Math.max(0, prompts) * AI_MODE_LIVE_ADVANCED_USD);
}

/** One LLM Mentions live task plus the rows the call is allowed to return. */
export function estimateLlmMentions(rows: number): number {
  return round(LLM_MENTIONS_TASK_USD + Math.max(0, rows) * LLM_MENTIONS_ROW_USD);
}

/** One AI keyword-volume task plus one row per keyword sent. */
export function estimateAiKeywordVolume(keywords: number): number {
  return round(AI_KEYWORD_VOLUME_TASK_USD + Math.max(0, keywords) * AI_KEYWORD_VOLUME_ROW_USD);
}

function round(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000;
}
