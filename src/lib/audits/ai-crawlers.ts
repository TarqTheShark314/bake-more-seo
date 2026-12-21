import type { FetchedText } from "@/lib/audits/crawl";
import { parseRobots } from "@/lib/audits/robots";

/** Eight AI crawlers counted for "blocked from AI search". Separate from the homepage robots_ai_bots issue. */
export const AI_CRAWLERS = [
  "GPTBot",
  "OAI-SearchBot",
  "ChatGPT-User",
  "Google-Extended",
  "PerplexityBot",
  "ClaudeBot",
  "Applebot-Extended",
  "CCBot",
] as const;

export type AiCrawlerCount = { crawler: (typeof AI_CRAWLERS)[number]; blocked: number | null; allowed: number | null };

export type AiCrawlerReport =
  | { state: "unknown"; reason: string; crawlers: AiCrawlerCount[] }
  | { state: "known"; reason: string; crawlers: AiCrawlerCount[] };

export function aiCrawlerReport(robots: FetchedText, urls: readonly string[]): AiCrawlerReport {
  const unknown = (reason: string): AiCrawlerReport => ({
    state: "unknown",
    reason,
    crawlers: AI_CRAWLERS.map((crawler) => ({ crawler, blocked: null, allowed: null })),
  });
  if (robots.fetchFailed) return unknown("robots.txt could not be fetched. Blocked counts are unknown.");
  if (robots.status === 404) {
    return {
      state: "known",
      reason: "robots.txt was not found, so no AI crawler is blocked by a robots rule.",
      crawlers: AI_CRAWLERS.map((crawler) => ({ crawler, blocked: 0, allowed: urls.length })),
    };
  }
  if (robots.status !== null && robots.status >= 400) {
    return unknown(`robots.txt returned HTTP ${robots.status}. Blocked counts are unknown.`);
  }
  return {
    state: "known",
    reason: "Counts are crawled URLs disallowed for that crawler.",
    crawlers: AI_CRAWLERS.map((crawler) => {
      const rules = parseRobots(robots.body ?? "", crawler);
      let blocked = 0;
      for (const url of urls) if (!rules.isAllowed(url)) blocked += 1;
      return { crawler, blocked, allowed: urls.length - blocked };
    }),
  };
}
