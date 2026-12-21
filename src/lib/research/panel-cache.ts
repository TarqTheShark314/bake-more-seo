import { normalizeDomain } from "@/lib/domains";
import { LABS_PAGE_LIMIT } from "@/lib/schedule/profile";
import type { CacheEntry } from "@/lib/store/types";
import { intersectionTargets } from "@/lib/research/intersection";

/** Current project hosts. Cache rows for a renamed domain or a removed competitor are ignored. */
export type PanelScope = {
  primaryDomain: string | null;
  competitorDomains: string[];
};

/**
 * A full monthly snapshot is newer than the form query the panel should reopen:
 * 20 ranked pages, or 10 competitors × 8 pages × overlap and gap (160).
 * Scan past that block so the older interactive row is still visible.
 */
export const PANEL_CACHE_SCAN = 400;

function recordOf(params: unknown): Record<string, unknown> | null {
  if (!params || typeof params !== "object" || Array.isArray(params)) return null;
  return params as Record<string, unknown>;
}

function numberField(record: Record<string, unknown>, key: string): number | undefined {
  const value = record[key];
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

/** UI queries omit offset and stay under the Labs page size. Scheduled pages set both. */
function isInteractiveQuery(params: unknown): boolean {
  const record = recordOf(params);
  if (!record) return false;
  const offset = numberField(record, "offset");
  const limit = numberField(record, "limit");
  if (offset !== undefined && offset > 0) return false;
  if (limit !== undefined && limit >= LABS_PAGE_LIMIT) return false;
  return true;
}

function isFirstPage(params: unknown): boolean {
  const record = recordOf(params);
  if (!record) return false;
  return (numberField(record, "offset") ?? 0) === 0;
}

function byNewest(a: CacheEntry, b: CacheEntry): number {
  return b.fetchedAt.getTime() - a.fetchedAt.getTime();
}

function comparableDomain(value: unknown): string | null {
  if (typeof value !== "string") return null;
  try {
    return normalizeDomain(value);
  } catch {
    return null;
  }
}

/**
 * Ranked keywords must target the current primary domain.
 * Traffic targets must be the primary domain plus current competitors.
 * Intersection rows must pair the primary domain with a current competitor.
 * Keyword lookups have no domain and stay visible after a rename.
 */
export function panelTargetsMatch(params: unknown, scope: PanelScope): boolean {
  const record = recordOf(params);
  if (!record) return false;
  const primary = scope.primaryDomain ? comparableDomain(scope.primaryDomain) : null;
  const competitors = new Set(
    scope.competitorDomains
      .map((domain) => comparableDomain(domain))
      .filter((domain): domain is string => domain !== null),
  );

  if (typeof record.target === "string") {
    const target = comparableDomain(record.target);
    return Boolean(primary && target && target === primary);
  }
  if (Array.isArray(record.targets)) {
    if (!primary) return false;
    const targets = record.targets.map((item) => comparableDomain(item));
    if (targets.some((target) => target === null)) return false;
    const hosts = targets.filter((target): target is string => target !== null);
    if (!hosts.includes(primary)) return false;
    return hosts.every((target) => target === primary || competitors.has(target));
  }
  if (typeof record.target1 === "string" || typeof record.target2 === "string") {
    if (!primary) return false;
    const left = comparableDomain(record.target1);
    const right = comparableDomain(record.target2);
    if (!left || !right || left === right) return false;
    const pair = [left, right];
    if (!pair.includes(primary)) return false;
    return pair.every((target) => target === primary || competitors.has(target));
  }
  return true;
}

/** Last interactive query, otherwise the scheduled first page. Never a deep offset. */
export function selectPanelEntry(entries: CacheEntry[], scope?: PanelScope): CacheEntry | null {
  const pool = scope ? entries.filter((entry) => panelTargetsMatch(entry.params, scope)) : entries;
  const sorted = [...pool].sort(byNewest);
  const interactive = sorted.find((entry) => isInteractiveQuery(entry.params));
  if (interactive) return interactive;
  return sorted.find((entry) => isFirstPage(entry.params)) ?? null;
}

function hasIntersectionPair(params: unknown): boolean {
  const record = recordOf(params);
  if (!record) return false;
  return typeof record.target1 === "string" && typeof record.target2 === "string";
}

function intersectionsMatch(params: unknown, intersections: boolean): boolean {
  const record = recordOf(params);
  if (!record) return false;
  const flag = record.intersections;
  return intersections ? flag !== false : flag === false;
}

function targetsMatch(params: unknown, target1: string, target2: string): boolean {
  const record = recordOf(params);
  if (!record) return false;
  return record.target1 === target1 && record.target2 === target2;
}

/**
 * Overlap and gap panels reopen the competitor the user last compared.
 * With only a scheduled snapshot, that is page 1 for the project's first competitor.
 */
export function selectIntersectionEntry(
  entries: CacheEntry[],
  input: { intersections: boolean; primaryDomain: string | null; competitorDomains: string[] },
): CacheEntry | null {
  const scope: PanelScope = { primaryDomain: input.primaryDomain, competitorDomains: input.competitorDomains };
  const sorted = entries
    .filter(
      (entry) =>
        hasIntersectionPair(entry.params) &&
        intersectionsMatch(entry.params, input.intersections) &&
        panelTargetsMatch(entry.params, scope),
    )
    .sort(byNewest);
  const interactive = sorted.find((entry) => isInteractiveQuery(entry.params));
  if (interactive) return interactive;

  const competitor = input.competitorDomains[0];
  if (!input.primaryDomain || !competitor) return null;
  const pair = intersectionTargets(input.primaryDomain, competitor, input.intersections);
  return sorted.find((entry) => isFirstPage(entry.params) && targetsMatch(entry.params, pair.target1, pair.target2)) ?? null;
}
