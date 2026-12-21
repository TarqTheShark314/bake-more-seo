import { observedRank } from "@/lib/ranks/label";
import type { KeywordRankRow, RankKpis, RankResultLike, RankSnapshot, ShareOfVoiceRow } from "@/lib/ranks/types";

const TOP_WEIGHTS = [0, 0.301, 0.146, 0.101, 0.072, 0.051, 0.041, 0.032, 0.027, 0.022, 0.019];
const RANK_ONE = 0.301;
const UNRANKED = 101;

export function positionWeight(rank: number | null): number {
  if (rank === null || rank < 1 || rank > 100) return 0;
  if (rank <= 10) return TOP_WEIGHTS[rank] ?? 0;
  if (rank <= 20) return 0.01;
  if (rank <= 50) return 0.004;
  return 0.001;
}

function keyOf(row: Pick<RankResultLike, "keyword" | "locationCode" | "device">): string {
  return `${row.keyword.toLowerCase()}|${row.locationCode}|${row.device}`;
}

function asRank(rank: number | null): number {
  return rank === null || rank < 1 || rank > 100 ? UNRANKED : rank;
}

function countObserved(row: RankResultLike): boolean {
  return row.organicCount !== null && Number.isInteger(row.organicCount) && row.organicCount >= 0;
}

/** A valid saved rank is evidence by itself. A null rank with a null count is not. */
function rowObserved(row: RankResultLike): boolean {
  return observedRank(row.rank) !== null || countObserved(row);
}

export function aggregateRanks(input: {
  primaryDomain: string;
  competitors: string[];
  current: RankResultLike[];
  previous: RankResultLike[];
}): RankSnapshot {
  const primary = input.current.filter((row) => row.role === "primary");
  const previousPrimary = new Map(input.previous.filter((row) => row.role === "primary").map((row) => [keyOf(row), row]));
  const measuredRows = primary.filter(rowObserved);
  const unknown = primary.length - measuredRows.length;
  const coverage = primary.length === 0 || unknown === 0 ? "measured" : measuredRows.length === 0 ? "unknown" : "partial";
  const kpis: RankKpis = {
    visibilityPct: null,
    top3: coverage === "unknown" ? null : 0,
    top10: coverage === "unknown" ? null : 0,
    top20: coverage === "unknown" ? null : 0,
    tracked: primary.length,
    measured: measuredRows.length,
    unknown,
    coverage,
  };
  let weightSum = 0;
  for (const row of measuredRows) {
    weightSum += positionWeight(row.rank);
    if (row.rank !== null && row.rank >= 1 && row.rank <= 3) kpis.top3 = (kpis.top3 ?? 0) + 1;
    if (row.rank !== null && row.rank >= 1 && row.rank <= 10) kpis.top10 = (kpis.top10 ?? 0) + 1;
    if (row.rank !== null && row.rank >= 1 && row.rank <= 20) kpis.top20 = (kpis.top20 ?? 0) + 1;
  }
  if (measuredRows.length > 0) kpis.visibilityPct = (100 * weightSum) / (measuredRows.length * RANK_ONE);

  const rows: KeywordRankRow[] = primary
    .map((row) => {
      const prior = previousPrimary.get(keyOf(row));
      return {
        keyword: row.keyword,
        locationCode: row.locationCode,
        device: row.device,
        rank: row.rank,
        previousRank: prior ? observedRank(prior.rank) : null,
        delta: prior && rowObserved(row) && rowObserved(prior) ? asRank(observedRank(prior.rank)) - asRank(observedRank(row.rank)) : null,
        url: row.url,
        organicCount: row.organicCount,
        serpTop: row.serpTop ?? [],
        features: row.features,
      };
    })
    .sort((a, b) => a.keyword.localeCompare(b.keyword) || a.device.localeCompare(b.device));

  const competitors = input.competitors.slice(0, 3);
  const voices: Array<{ domain: string; role: "primary" | "competitor" }> = [
    { domain: input.primaryDomain, role: "primary" },
    ...competitors.map((domain) => ({ domain, role: "competitor" as const })),
  ];
  const groups = new Map<string, RankResultLike[]>();
  for (const row of input.current) {
    const key = keyOf(row);
    const list = groups.get(key) ?? [];
    list.push(row);
    groups.set(key, list);
  }
  const comparable = new Set([...groups.entries()].filter(([, rows]) => rows.every(rowObserved)).map(([key]) => key));
  const shareOfVoice: ShareOfVoiceRow[] = voices.map((voice) => {
    const mine = input.current.filter((row) => row.domain.toLowerCase() === voice.domain.toLowerCase() && comparable.has(keyOf(row)));
    const measured = mine.filter(rowObserved);
    if (measured.length === 0) return { domain: voice.domain, role: voice.role, visibilityPct: null, top10: null };
    const weight = measured.reduce((sum, row) => sum + positionWeight(row.rank), 0);
    const top10 = measured.filter((row) => row.rank !== null && row.rank >= 1 && row.rank <= 10).length;
    return { domain: voice.domain, role: voice.role, visibilityPct: weight, top10 };
  });
  const total = shareOfVoice.reduce((sum, row) => sum + (row.visibilityPct ?? 0), 0);
  for (const row of shareOfVoice) {
    if (row.visibilityPct === null) continue;
    row.visibilityPct = total === 0 ? 0 : (100 * row.visibilityPct) / total;
  }
  return { kpis, rows, shareOfVoice };
}
