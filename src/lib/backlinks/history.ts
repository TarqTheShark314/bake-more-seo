import { CACHE_TTL_MS, isFresh, type BacklinksEndpointId } from "@/lib/cache/ttl";
import { estimateBacklinks } from "@/lib/cost/estimates";
import { normalizeBacklinkGap, normalizeBacklinkHistory, normalizeSpamScores } from "@/lib/dataforseo/normalize";
import { backlinkGapTask, backlinkTimeseriesCacheParams, backlinkTimeseriesTask, bulkSpamScoreTask, SPAM_SCORE_LIMIT } from "@/lib/dataforseo/tasks";
import type { BacklinkGapRow, BacklinkHistoryPoint, SpamScoreRow } from "@/lib/dataforseo/types";
import { visibleCacheEntries } from "@/lib/research/live-cache";
import { outcomeFromCache, type QueryOutcome } from "@/lib/research/outcome";
import { PANEL_CACHE_SCAN } from "@/lib/research/panel-cache";
import { runParallelCached, type ParallelCall } from "@/lib/research/parallel";
import type { ResearchContext } from "@/lib/research/service";
import type { CacheEntry, Stores } from "@/lib/store/types";

function targetOf(params: unknown): string | null {
  if (!params || typeof params !== "object" || Array.isArray(params)) return null;
  const target = (params as { target?: unknown }).target;
  return typeof target === "string" ? target : null;
}

function callFor(
  ctx: ResearchContext,
  endpoint: BacklinksEndpointId,
  cacheParams: object,
  vendorTask: object,
  estimateUsd: number,
  refresh: boolean,
): ParallelCall {
  return {
    endpoint,
    params: cacheParams,
    ttlMs: CACHE_TTL_MS[endpoint],
    estimateUsd,
    refresh,
    fetchVendor: async () => {
      const raw = await ctx.client.backlinks(endpoint, { ...vendorTask });
      const normalized =
        endpoint === "backlinks.timeseries_new_lost"
          ? normalizeBacklinkHistory(raw)
          : endpoint === "backlinks.bulk_spam_score"
            ? normalizeSpamScores(raw)
            : normalizeBacklinkGap(raw);
      return { raw, rows: normalized.rows, meta: normalized.meta, costUsd: normalized.costUsd, dataSource: ctx.budgetSource };
    },
  };
}

export async function runBacklinkHistory(
  ctx: ResearchContext,
  input: { projectId: string; target: string; competitor: string | null; spamTargets: string[]; limit: number; refresh: boolean },
): Promise<{
  history: QueryOutcome<BacklinkHistoryPoint>;
  spam: QueryOutcome<SpamScoreRow> | null;
  gap: QueryOutcome<BacklinkGapRow> | null;
}> {
  const now = ctx.now ?? new Date();
  const historyTask = backlinkTimeseriesTask({ target: input.target, now });
  const stableHistory = backlinkTimeseriesCacheParams({ target: input.target, now });
  const storedHistory = await ctx.stores.cache.list(input.projectId, "backlinks.timeseries_new_lost", PANEL_CACHE_SCAN);
  const freshHistory = storedHistory.find((entry) => targetOf(entry.params) === input.target && isFresh(entry, now));
  const spamTask = bulkSpamScoreTask(input.spamTargets.length > 0 ? input.spamTargets : [input.target]);
  const gapTask = input.competitor ? backlinkGapTask({ target: input.target, competitor: input.competitor, limit: input.limit }) : null;
  const calls = [
    callFor(
      ctx,
      "backlinks.timeseries_new_lost",
      freshHistory && freshHistory.params && typeof freshHistory.params === "object" ? freshHistory.params : stableHistory,
      historyTask,
      estimateBacklinks(13),
      input.refresh,
    ),
    callFor(ctx, "backlinks.bulk_spam_score", spamTask, spamTask, estimateBacklinks(Math.max(1, spamTask.targets.length)), input.refresh),
  ];
  if (gapTask) calls.push(callFor(ctx, "backlinks.domain_intersection", gapTask, gapTask, estimateBacklinks(gapTask.limit), input.refresh));
  const outcomes = await runParallelCached(
    { stores: ctx.stores, projectId: input.projectId, budgetSource: ctx.budgetSource, now: ctx.now ?? new Date() },
    calls,
  );
  return {
    history: outcomes[0] as QueryOutcome<BacklinkHistoryPoint>,
    spam: (outcomes[1] as QueryOutcome<SpamScoreRow>) ?? null,
    gap: gapTask ? (outcomes[2] as QueryOutcome<BacklinkGapRow>) : null,
  };
}

function newest<T>(entries: CacheEntry[], match: (entry: CacheEntry) => boolean): QueryOutcome<T> | null {
  const rows = visibleCacheEntries(entries).filter(match).sort((a, b) => b.fetchedAt.getTime() - a.fetchedAt.getTime());
  const entry = rows[0];
  if (!entry) return null;
  return outcomeFromCache<T>(entry, {
    cacheHit: false,
    stale: !isFresh(entry, new Date()),
    budgetBlocked: false,
    recorded: false,
    error: null,
    estimatedCostUsd: 0,
    costUsd: 0,
  });
}

export async function loadBacklinkHistory(stores: Stores, projectId: string, target: string): Promise<{
  history: QueryOutcome<BacklinkHistoryPoint> | null;
  spam: QueryOutcome<SpamScoreRow> | null;
  gap: QueryOutcome<BacklinkGapRow> | null;
}> {
  const [historyEntries, spamEntries, gapEntries] = await Promise.all([
    stores.cache.list(projectId, "backlinks.timeseries_new_lost", PANEL_CACHE_SCAN),
    stores.cache.list(projectId, "backlinks.bulk_spam_score", PANEL_CACHE_SCAN),
    stores.cache.list(projectId, "backlinks.domain_intersection", PANEL_CACHE_SCAN),
  ]);
  return {
    history: newest<BacklinkHistoryPoint>(historyEntries, (entry) => targetOf(entry.params) === target),
    spam: newest<SpamScoreRow>(spamEntries, (entry) => {
      const targets = entry.params && typeof entry.params === "object" ? (entry.params as { targets?: unknown }).targets : null;
      return Array.isArray(targets) && targets.includes(target);
    }),
    gap: newest<BacklinkGapRow>(gapEntries, (entry) => {
      const targets = entry.params && typeof entry.params === "object" ? (entry.params as { targets?: unknown }).targets : null;
      return Boolean(targets && typeof targets === "object" && (targets as { "1"?: unknown })["1"] === target);
    }),
  };
}

export { SPAM_SCORE_LIMIT };
