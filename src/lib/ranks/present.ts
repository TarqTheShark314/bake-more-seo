import { cacheKey } from "@/lib/cache/key";
import { formatCheckedAt } from "@/lib/format";
import { weekStamp } from "@/lib/ranks/mock-serp";
import { observedRank, rankAbsenceLabel } from "@/lib/ranks/label";
import { aggregateRanks } from "@/lib/ranks/aggregate";
import type { RankDevice, RankResultLike, SerpFeatures } from "@/lib/ranks/types";

const EMPTY_FEATURES: SerpFeatures = { aio: false, snippet: false, localPack: false, paa: false, aioCitedUrl: null };

export type RankKeywordStatus = "ranked" | "not-in-top-100" | "no-organic" | "coverage-not-stored" | "depth-not-100" | "skipped-already-billed" | "failed" | "not-checked";

export type PresentedRankRow = {
  keyword: string;
  device: RankDevice;
  rank: number | null;
  previousRank: number | null;
  delta: number | null;
  url: string | null;
  organicCount: number | null;
  serpTop?: RankResultLike["serpTop"];
  features: SerpFeatures;
  status: RankKeywordStatus;
  /** Shown in the rank cell when there is no position. */
  statusLabel: string | null;
};

export function rankKeywordKey(keyword: string, device: string): string {
  return `${keyword.trim().toLowerCase()}|${device}`;
}

/** Same identity the rank runner uses when a stored row has no tracked keyword id. */
export function trackedRankKey(keyword: string, locationCode: number, device: string): string {
  return `${keyword.trim().toLowerCase().replace(/\s+/g, " ")}|${locationCode}|${device}`;
}

export function serpFingerprint(keyword: string, locationCode: number, languageCode: string, device: string): string {
  return cacheKey("serp.google_organic", {
    keyword,
    location_code: locationCode,
    language_code: languageCode,
    device,
    depth: 100,
  }).hash;
}

/** Keywords whose live spend row this week means the query was sent or settled. */
export function billedKeywordKeysFromHashes(input: {
  keywords: Array<{ keyword: string; device: string; locationCode: number }>;
  languageCode: string;
  hashes: Iterable<string>;
}): Set<string> {
  const wanted = new Set(input.hashes);
  const keys = new Set<string>();
  for (const keyword of input.keywords) {
    const hash = serpFingerprint(keyword.keyword, keyword.locationCode, input.languageCode, keyword.device);
    if (wanted.has(hash)) keys.add(rankKeywordKey(keyword.keyword, keyword.device));
  }
  return keys;
}

/**
 * How many saved keywords a weekly click would buy.
 * Stored ranks and billed notes count only inside the current ISO week (`weekStamp`).
 * A snapshot from an earlier week does not reduce the count.
 */
export function currentWeekPurchaseCounts(input: {
  now: Date;
  keywords: Array<{ keyword: string; device: string; locationCode: number }>;
  checks: Array<{ id: string; startedAt: Date; error: string | null }>;
  results: Array<{ checkId: string; keyword: string; locationCode: number; device: string; role: string }>;
  languageCode: string;
  billedHashes: Iterable<string>;
}): { buyableCount: number; refreshBuyableCount: number } {
  const stamp = weekStamp(input.now);
  const weekChecks = new Set(input.checks.filter((check) => weekStamp(check.startedAt) === stamp).map((check) => check.id));
  const stored = new Set<string>();
  for (const row of input.results) {
    if (row.role !== "primary" || !weekChecks.has(row.checkId)) continue;
    stored.add(trackedRankKey(row.keyword, row.locationCode, row.device));
  }
  const billed = billedKeywordKeysFromHashes({
    keywords: input.keywords,
    languageCode: input.languageCode,
    hashes: input.billedHashes,
  });
  const newest = [...input.checks].sort((a, b) => b.startedAt.getTime() - a.startedAt.getTime())[0];
  if (newest && weekStamp(newest.startedAt) === stamp) {
    for (const key of skippedKeysFromNote(newest.error, input.keywords)) billed.add(key);
  }
  let buyableCount = 0;
  let refreshBuyableCount = 0;
  for (const keyword of input.keywords) {
    if (stored.has(trackedRankKey(keyword.keyword, keyword.locationCode, keyword.device))) continue;
    refreshBuyableCount += 1;
    if (!billed.has(rankKeywordKey(keyword.keyword, keyword.device))) buyableCount += 1;
  }
  return { buyableCount, refreshBuyableCount };
}

export function billedKeywordKeys(input: {
  keywords: Array<{ keyword: string; device: string; locationCode: number }>;
  languageCode: string;
  since: Date;
  spend: Array<{
    paramsHash?: string | null;
    status?: string | null;
    source: string;
    cacheHit: boolean;
    budgetBlocked: boolean;
    createdAt: Date;
    costState?: string | null;
  }>;
}): Set<string> {
  const byHash = new Map<string, string>();
  for (const keyword of input.keywords) {
    byHash.set(serpFingerprint(keyword.keyword, keyword.locationCode, input.languageCode, keyword.device), rankKeywordKey(keyword.keyword, keyword.device));
  }
  const keys = new Set<string>();
  for (const row of input.spend) {
    if (row.source !== "live" || row.cacheHit || row.budgetBlocked || !row.paramsHash) continue;
    if (row.createdAt.getTime() < input.since.getTime()) continue;
    const sent = row.status === "ok" || row.status === "aborted-after-send" || row.costState === "reserved";
    if (!sent) continue;
    const key = byHash.get(row.paramsHash);
    if (key) keys.add(key);
  }
  return keys;
}

/** Backup when the ledger row is present but the fingerprint differs from the current task shape. */
export function skippedKeysFromNote(error: string | null, keywords: Array<{ keyword: string; device: string }>): Set<string> {
  const keys = new Set<string>();
  if (!error) return keys;
  for (const keyword of keywords) {
    const needle = `${keyword.keyword} (${keyword.device}):`;
    const at = error.toLowerCase().indexOf(needle.toLowerCase());
    if (at < 0) continue;
    const rest = error.slice(at, at + needle.length + 120).toLowerCase();
    if (rest.includes("possibly billed") || rest.includes("already billed")) keys.add(rankKeywordKey(keyword.keyword, keyword.device));
  }
  return keys;
}

function storedStatus(rank: number | null, organicCount: number | null, depth: number): { status: RankKeywordStatus; statusLabel: string | null } {
  if (observedRank(rank) !== null) return { status: "ranked", statusLabel: null };
  const label = rankAbsenceLabel({ rank: null, organicCount, depth });
  if (label === "Not in top 100") return { status: "not-in-top-100", statusLabel: label };
  if (label === "No organic results in the response") return { status: "no-organic", statusLabel: label };
  if (label === "Depth was not 100") return { status: "depth-not-100", statusLabel: label };
  return { status: "coverage-not-stored", statusLabel: label };
}

export function presentRankKeywords(input: {
  keywords: Array<{ keyword: string; device: RankDevice; locationCode: number }>;
  current: RankResultLike[];
  previous: RankResultLike[];
  primaryDomain: string;
  competitors: string[];
  billedKeys: Set<string>;
  /** Newest attempt failed, so a keyword with no row and no bill is a failure rather than merely unchecked. */
  attemptFailed: boolean;
  depth: number;
}): {
  rows: PresentedRankRow[];
  visibilityPct: number | null;
  top3: number | null;
  top10: number | null;
  top20: number | null;
  tracked: number;
  measured: number;
  unknown: number;
  skippedBilled: number;
  coverage: "unknown" | "partial" | "measured";
  shareOfVoice: ReturnType<typeof aggregateRanks>["shareOfVoice"];
} {
  const aggregated = aggregateRanks({
    primaryDomain: input.primaryDomain,
    competitors: input.competitors,
    current: input.current,
    previous: input.previous,
  });
  const rows: PresentedRankRow[] = aggregated.rows.map((row) => {
    const status = storedStatus(row.rank, row.organicCount, input.depth);
    return { ...row, status: status.status, statusLabel: status.statusLabel };
  });
  const seen = new Set(rows.map((row) => rankKeywordKey(row.keyword, row.device)));
  let skippedBilled = 0;
  for (const keyword of input.keywords) {
    const key = rankKeywordKey(keyword.keyword, keyword.device);
    if (seen.has(key)) continue;
    seen.add(key);
    const billed = input.billedKeys.has(key);
    if (billed) skippedBilled += 1;
    const status: RankKeywordStatus = billed ? "skipped-already-billed" : input.attemptFailed ? "failed" : "not-checked";
    const statusLabel = billed ? "Possibly billed (unconfirmed), skipped" : input.attemptFailed ? "Failed" : "Not checked";
    rows.push({
      keyword: keyword.keyword,
      device: keyword.device,
      rank: null,
      previousRank: null,
      delta: null,
      url: null,
      organicCount: null,
      serpTop: [],
      features: EMPTY_FEATURES,
      status,
      statusLabel,
    });
  }
  rows.sort((a, b) => a.keyword.localeCompare(b.keyword) || a.device.localeCompare(b.device));
  const measured = rows.filter((row) => row.status === "ranked" || row.status === "not-in-top-100" || row.status === "no-organic" || row.status === "depth-not-100").length;
  const tracked = input.keywords.length > 0 ? input.keywords.length : aggregated.kpis.tracked;
  const unknown = Math.max(0, tracked - measured);
  const coverage = tracked === 0 || unknown === 0 ? "measured" : measured === 0 ? "unknown" : "partial";
  return {
    rows,
    visibilityPct: aggregated.kpis.visibilityPct,
    top3: coverage === "unknown" ? null : aggregated.kpis.top3,
    top10: coverage === "unknown" ? null : aggregated.kpis.top10,
    top20: coverage === "unknown" ? null : aggregated.kpis.top20,
    tracked,
    measured,
    unknown,
    skippedBilled,
    coverage,
    shareOfVoice: aggregated.shareOfVoice,
  };
}

/**
 * Messages from the newest check. A check from an earlier ISO week is never reported as this
 * week's failure or note. Its text is kept, labeled with the date it came from.
 */
export function newestCheckNotes(input: {
  now: Date;
  newest: { status: string; error: string | null; startedAt: Date } | null;
}): { failedCheck: string | null; checkNote: string | null; failedThisWeek: boolean } {
  const newest = input.newest;
  if (!newest) return { failedCheck: null, checkNote: null, failedThisWeek: false };
  const failed = newest.status === "failed";
  const text = failed
    ? newest.error ?? "The rank check failed before any ranks were stored."
    : newest.error && !newest.error.startsWith("provider:")
      ? newest.error
      : null;
  if (weekStamp(newest.startedAt) === weekStamp(input.now)) {
    return { failedCheck: failed ? text : null, checkNote: failed ? null : text, failedThisWeek: failed };
  }
  const label = `From a previous week (${formatCheckedAt(newest.startedAt.toISOString())}): `;
  return { failedCheck: null, checkNote: text ? label + text : null, failedThisWeek: false };
}

/** Marks rows that came from storage when the snapshot predates this ISO week. Placeholder rows were never stored. */
export function markCarriedOver(rows: PresentedRankRow[], priorWeek: boolean): Array<PresentedRankRow & { carriedOver: boolean }> {
  const placeholders: RankKeywordStatus[] = ["skipped-already-billed", "failed", "not-checked"];
  return rows.map((row) => ({ ...row, carriedOver: priorWeek && !placeholders.includes(row.status) }));
}
