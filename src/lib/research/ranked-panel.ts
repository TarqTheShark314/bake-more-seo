import { isFresh } from "@/lib/cache/ttl";
import type { RankedKeywordRow } from "@/lib/dataforseo/types";
import { visibleCacheEntries } from "@/lib/research/live-cache";
import { outcomeFromCache, type QueryOutcome } from "@/lib/research/outcome";
import { PANEL_CACHE_SCAN, selectPanelEntry } from "@/lib/research/panel-cache";
import { hasRankGroupFilter } from "@/lib/research/position";
import type { Stores } from "@/lib/store/types";

export async function loadUnfilteredRanked(stores: Stores, projectId: string, now = new Date()): Promise<QueryOutcome<RankedKeywordRow> | null> {
  const [project, entries] = await Promise.all([
    stores.projects.get(projectId),
    stores.cache.list(projectId, "labs.ranked_keywords", PANEL_CACHE_SCAN),
  ]);
  if (!project) return null;
  const entry = selectPanelEntry(
    visibleCacheEntries(entries).filter((candidate) => !hasRankGroupFilter(candidate.params)),
    { primaryDomain: project.primaryDomain, competitorDomains: project.competitorDomains },
  );
  if (!entry) return null;
  return outcomeFromCache(entry, {
    cacheHit: false,
    stale: !isFresh(entry, now),
    budgetBlocked: false,
    recorded: false,
    error: null,
    estimatedCostUsd: 0,
    costUsd: 0,
  });
}
