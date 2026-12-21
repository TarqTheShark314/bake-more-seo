import type { ContentRivalCard } from "@/lib/content/types";
import { organicDestination } from "@/lib/serp/destination";

/** Shown when the stored fetch status says the page was not fetched. */
export const FETCH_FAILED_WORD_LABEL = "unknown/fetch-failed";
/** A fetched page whose measured word count is zero. */
export const FETCHED_ZERO_WORD_LABEL = "0 words (fetched)";

/**
 * Destination URL for a saved SERP row.
 * Resolves a Google redirect at display time. The signed redirect query is not returned.
 */
export function displaySerpUrl(url: string): string {
  return organicDestination(url);
}

export function rivalFetchFailed(rival: Pick<ContentRivalCard, "wordCount" | "fetchStatus">): boolean {
  return rival.fetchStatus !== "ok" || rival.wordCount === null;
}

export function rivalWordLabel(rival: Pick<ContentRivalCard, "wordCount" | "fetchStatus">): string {
  if (rivalFetchFailed(rival)) return FETCH_FAILED_WORD_LABEL;
  if (rival.wordCount === 0) return FETCHED_ZERO_WORD_LABEL;
  return `${rival.wordCount} words`;
}

/** Display copy of one saved rival. Does not mutate the stored brief. */
export function presentSavedRival(rival: ContentRivalCard): ContentRivalCard {
  const failed = rivalFetchFailed(rival);
  return {
    url: displaySerpUrl(rival.url),
    title: rival.title,
    wordCount: failed ? null : rival.wordCount,
    flesch: failed ? null : rival.flesch,
    fetchStatus: failed ? "failed" : "ok",
  };
}

export function presentSavedRivals(rivals: ContentRivalCard[]): ContentRivalCard[] {
  return rivals.map((rival) => presentSavedRival(rival));
}
