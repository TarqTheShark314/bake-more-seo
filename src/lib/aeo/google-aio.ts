import { citationHost } from "@/lib/aeo/text";
import type { GoogleAioResult, RankAioCandidate, RankAioSource } from "@/lib/aeo/types";

export function selectRankAioSources(rows: RankAioCandidate[]): RankAioSource[] {
  const byKeyword = new Map<string, RankAioCandidate>();
  for (const row of rows) {
    if (row.role !== "primary" || row.aio !== true) continue;
    const current = byKeyword.get(row.keyword);
    if (!current || (current.device !== "desktop" && row.device === "desktop")) byKeyword.set(row.keyword, row);
  }
  return [...byKeyword.values()]
    .sort((a, b) => a.keyword.localeCompare(b.keyword))
    .map((row) => ({ keyword: row.keyword, citedUrl: row.aioCitedUrl }));
}

/**
 * Historical rank-row match. The live prompt check does not call this.
 * A prompt AI Overview comes from one organic task whose keyword is the prompt.
 */
export function rankSourceForPrompt(sources: RankAioSource[], prompt: string): RankAioSource | undefined {
  const key = prompt.trim().toLowerCase();
  if (!key) return undefined;
  return sources.find((source) => source.keyword.trim().toLowerCase() === key);
}

export function googleAioResult(input: { primaryDomain: string; competitors: string[]; source: RankAioSource }): GoogleAioResult {
  const citedUrl = input.source.citedUrl;
  const host = citedUrl ? citationHost(citedUrl) : "";
  const mentioned = host.length > 0 && host === citationHost(input.primaryDomain);
  const competitor = host.length > 0 ? input.competitors.find((domain) => citationHost(domain) === host) : undefined;
  return {
    origin: "rank_aio",
    mentioned,
    citedUrl,
    rankInAnswer: mentioned ? 1 : null,
    competitorsNamed: competitor ? [competitor] : [],
    excerpt: null,
  };
}
