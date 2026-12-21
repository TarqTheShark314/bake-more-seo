import { isFresh } from "@/lib/cache/ttl";
import { DomainError, normalizeDomain } from "@/lib/domains";
import type { TrafficRow } from "@/lib/dataforseo/types";
import { filterTrafficRows, savedTrafficInScope, trafficLineage, type TrafficScope } from "@/lib/research/compatibility";
import { visibleCacheEntries } from "@/lib/research/live-cache";
import { outcomeFromCache, type QueryOutcome } from "@/lib/research/outcome";
import { PANEL_CACHE_SCAN } from "@/lib/research/panel-cache";
import { foreignClientPrimaries, ownedCacheEntries, trafficEntryNamesForeign } from "@/lib/research/tenant";
import type { CacheEntry, Stores } from "@/lib/store/types";

export const TRAFFIC_TARGET_CAP = 12;
const PLACEHOLDER_DOMAIN = "prospects.example";

export function targetsFromParams(params: unknown): string[] {
  if (!params || typeof params !== "object" || Array.isArray(params)) return [];
  const targets = (params as { targets?: unknown }).targets;
  if (!Array.isArray(targets)) return [];
  return targets.filter((item): item is string => typeof item === "string");
}

export function resolveTrafficTargets(input: {
  mode: "project" | "prospect";
  primaryDomain: string;
  competitorDomains: string[];
  includeCompetitors: boolean;
  extraDomains: string[];
}): string[] {
  const targets: string[] = [];
  const push = (domain: string) => {
    if (domain === PLACEHOLDER_DOMAIN) {
      throw new DomainError("Enter a real domain. Prospects is not a site.");
    }
    if (!targets.includes(domain)) targets.push(domain);
  };
  if (input.mode === "project") push(normalizeDomain(input.primaryDomain));
  if (input.mode === "project" && input.includeCompetitors) {
    for (const domain of input.competitorDomains) push(normalizeDomain(domain));
  }
  for (const domain of input.extraDomains) push(normalizeDomain(domain));
  if (targets.length === 0) throw new DomainError("Enter a domain to estimate.");
  if (targets.length > TRAFFIC_TARGET_CAP) throw new DomainError(`Estimate at most ${TRAFFIC_TARGET_CAP} domains at once.`);
  return targets;
}

function interactive(params: unknown): boolean {
  if (!params || typeof params !== "object" || Array.isArray(params)) return false;
  const record = params as Record<string, unknown>;
  if (typeof record.offset === "number" && record.offset > 0) return false;
  if (typeof record.limit === "number" && record.limit >= 1000) return false;
  return true;
}

export type TrafficLookup = {
  current: QueryOutcome<TrafficRow> | null;
  legacy: QueryOutcome<TrafficRow> | null;
  legacyNote: string | null;
};

function outcomeOf(entry: CacheEntry, scope: TrafficScope, now: Date): QueryOutcome<TrafficRow> {
  const rows = filterTrafficRows(entry.rows as TrafficRow[], scope);
  return outcomeFromCache<TrafficRow>(
    {
      ...entry,
      rows,
      meta: { ...entry.meta, totalCount: rows.length, itemsCount: rows.length },
    },
    {
      cacheHit: false,
      stale: !isFresh(entry, now),
      budgetBlocked: false,
      recorded: false,
      error: null,
      estimatedCostUsd: 0,
      costUsd: 0,
    },
  );
}

export async function loadTrafficLookup(stores: Stores, projectId: string, scope: TrafficScope, now = new Date()): Promise<TrafficLookup> {
  const projects = await stores.projects.list();
  const foreign = foreignClientPrimaries(projects, projectId);
  const entries = visibleCacheEntries(
    ownedCacheEntries(await stores.cache.list(projectId, "labs.bulk_traffic_estimation", PANEL_CACHE_SCAN), projectId),
  ).filter(
    (entry) =>
      entry.projectId === projectId &&
      !trafficEntryNamesForeign(entry.params, entry.rows, foreign) &&
      savedTrafficInScope(entry.params, entry.rows, scope),
  );
  const sorted = entries.filter((entry) => interactive(entry.params)).sort((a, b) => b.fetchedAt.getTime() - a.fetchedAt.getTime());
  const currentEntry = sorted.find((entry) => trafficLineage(entry.params, scope).lineage === "current");
  const legacyEntry = sorted.find((entry) => entry !== currentEntry && trafficLineage(entry.params, scope).lineage === "legacy");
  const legacy = legacyEntry ? trafficLineage(legacyEntry.params, scope) : null;
  return {
    current: currentEntry ? outcomeOf(currentEntry, scope, now) : null,
    legacy: legacyEntry ? outcomeOf(legacyEntry, scope, now) : null,
    legacyNote: legacy?.note ?? null,
  };
}

export function trafficFormDefaults(input: {
  mode: "project" | "prospect";
  primaryDomain: string;
  competitorDomains: string[];
  params: unknown;
}): { includeCompetitors: boolean; extraDomain: string; prospectDomain: string; compareDomain: string } {
  const targets = targetsFromParams(input.params);
  if (input.mode === "prospect") {
    return {
      includeCompetitors: false,
      extraDomain: "",
      prospectDomain: targets[0] ?? "",
      compareDomain: targets[1] ?? "",
    };
  }
  const extras = targets.filter((target) => target !== input.primaryDomain && !input.competitorDomains.includes(target));
  const includeCompetitors =
    targets.length === 0
      ? input.competitorDomains.length > 0
      : input.competitorDomains.length > 0 && input.competitorDomains.every((domain) => targets.includes(domain));
  return { includeCompetitors, extraDomain: extras[0] ?? "", prospectDomain: "", compareDomain: "" };
}
