import type { IntersectionRow } from "@/lib/dataforseo/types";

export type GapList = "missing" | "weak";

export type GapCompetitor = {
  domain: string;
  position: number | null;
  url: string | null;
};

export type GapItem = {
  list: GapList;
  keyword: string;
  searchVolume: number | null;
  keywordDifficulty: number | null;
  intent: string | null;
  ourPosition: number | null;
  bestCompetitor: string;
  bestCompetitorPosition: number | null;
  competitors: GapCompetitor[];
  score: number | null;
};

export function roundHalfUp(value: number, places: number): number {
  const factor = 10 ** places;
  return Math.round((value + Number.EPSILON) * factor) / factor;
}

export function gapScore(searchVolume: number | null, keywordDifficulty: number | null): number | null {
  if (typeof searchVolume !== "number" || !Number.isFinite(searchVolume)) return null;
  const difficulty = typeof keywordDifficulty === "number" && Number.isFinite(keywordDifficulty) ? keywordDifficulty : null;
  const divisor = difficulty === null || difficulty < 1 ? 1 : difficulty;
  return roundHalfUp(searchVolume / divisor, 4);
}

export function isWeakOverlap(row: { target1Position: number | null; target2Position: number | null }): boolean {
  const ours = row.target1Position;
  const theirs = row.target2Position;
  if (typeof ours !== "number" || !Number.isFinite(ours)) return false;
  if (typeof theirs !== "number" || !Number.isFinite(theirs)) return false;
  return ours > theirs;
}

type Contributor = {
  domain: string;
  row: IntersectionRow;
  theirPosition: number | null;
  theirUrl: string | null;
  ourPosition: number | null;
};

function preferVolume(current: Contributor, next: Contributor): Contributor {
  if (current.row.searchVolume === null && next.row.searchVolume !== null) return next;
  if (current.row.searchVolume !== null && next.row.searchVolume !== null && next.row.searchVolume > current.row.searchVolume) return next;
  return current;
}

export function mergeGapList(list: GapList, groups: Array<{ domain: string; rows: IntersectionRow[] }>): GapItem[] {
  const byKeyword = new Map<string, Map<string, Contributor>>();
  const displayKeyword = new Map<string, string>();

  for (const group of groups) {
    for (const row of group.rows) {
      const key = row.keyword.toLowerCase();
      const contributor: Contributor = {
        domain: group.domain,
        row,
        theirPosition: list === "missing" ? row.target1Position : row.target2Position,
        theirUrl: list === "missing" ? row.target1Url : row.target2Url,
        ourPosition: list === "missing" ? null : row.target1Position,
      };
      const domains = byKeyword.get(key) ?? new Map<string, Contributor>();
      const current = domains.get(group.domain);
      domains.set(group.domain, current ? preferVolume(current, contributor) : contributor);
      byKeyword.set(key, domains);
      if (!displayKeyword.has(key)) displayKeyword.set(key, row.keyword);
    }
  }

  const items: GapItem[] = [];
  for (const [key, domains] of byKeyword) {
    const ordered = groups.flatMap((group) => {
      const contributor = domains.get(group.domain);
      return contributor ? [contributor] : [];
    });
    if (ordered.length === 0) continue;
    const metrics = ordered.reduce((best, candidate) => preferVolume(best, candidate)).row;
    const ourValues = ordered.flatMap((item) => (typeof item.ourPosition === "number" ? [item.ourPosition] : []));
    let best = ordered[0]!;
    for (const candidate of ordered.slice(1)) {
      if (best.theirPosition === null && candidate.theirPosition !== null) best = candidate;
      else if (best.theirPosition !== null && candidate.theirPosition !== null && candidate.theirPosition < best.theirPosition) best = candidate;
    }
    items.push({
      list,
      keyword: displayKeyword.get(key) ?? key,
      searchVolume: metrics.searchVolume,
      keywordDifficulty: metrics.keywordDifficulty,
      intent: metrics.intent,
      ourPosition: list === "missing" ? null : ourValues.length > 0 ? Math.min(...ourValues) : null,
      bestCompetitor: best.domain,
      bestCompetitorPosition: best.theirPosition,
      competitors: ordered.map((item) => ({ domain: item.domain, position: item.theirPosition, url: item.theirUrl })),
      score: gapScore(metrics.searchVolume, metrics.keywordDifficulty),
    });
  }

  items.sort((a, b) => {
    if (a.score === null && b.score === null) return a.keyword.localeCompare(b.keyword);
    if (a.score === null) return 1;
    if (b.score === null) return -1;
    if (a.score !== b.score) return b.score - a.score;
    return a.keyword.localeCompare(b.keyword);
  });
  return items;
}
