import { CACHE_TTL_MS, isFresh, type LabsEndpointId } from "@/lib/cache/ttl";
import { estimateDomainRankOverview, estimateHistoricalRankOverview, estimateRankedKeywords, estimateRelevantPages } from "@/lib/cost/estimates";
import { normalizeEndpoint } from "@/lib/dataforseo/normalize";
import { domainRankOverviewTask, historicalRankOverviewTask, rankedKeywordsTask, relevantPagesTask } from "@/lib/dataforseo/tasks";
import type { DomainHistoryRow, DomainOverviewRow, RankedKeywordRow, RelevantPageRow } from "@/lib/dataforseo/types";
import type { EndpointId } from "@/lib/cache/ttl";
import type { Market } from "@/lib/markets";
import { visibleCacheEntries } from "@/lib/research/live-cache";
import { outcomeFromCache, type QueryOutcome } from "@/lib/research/outcome";
import { PANEL_CACHE_SCAN } from "@/lib/research/panel-cache";
import { runParallelCached, type ParallelCall } from "@/lib/research/parallel";
import { hasRankGroupFilter } from "@/lib/research/position";
import type { ResearchContext } from "@/lib/research/service";
import { LABS_PAGE_LIMIT } from "@/lib/schedule/profile";
import type { CacheEntry, Stores } from "@/lib/store/types";

export type DomainPanels = {
  overview: QueryOutcome<DomainOverviewRow> | null;
  history: QueryOutcome<DomainHistoryRow> | null;
  pages: QueryOutcome<RelevantPageRow> | null;
  keywords: QueryOutcome<RankedKeywordRow> | null;
};

const EMPTY_PANELS: DomainPanels = { overview: null, history: null, pages: null, keywords: null };

function interactive(params: unknown): boolean {
  if (!params || typeof params !== "object" || Array.isArray(params)) return false;
  const record = params as Record<string, unknown>;
  if (typeof record.offset === "number" && record.offset > 0) return false;
  if (typeof record.limit === "number" && record.limit >= LABS_PAGE_LIMIT) return false;
  return true;
}

function targetOf(params: unknown): string | null {
  if (!params || typeof params !== "object" || Array.isArray(params)) return null;
  const target = (params as { target?: unknown }).target;
  return typeof target === "string" ? target : null;
}

function callFor(ctx: ResearchContext, endpoint: LabsEndpointId, task: object, ttlMs: number, estimateUsd: number, refresh: boolean): ParallelCall {
  return {
    endpoint,
    params: task,
    ttlMs,
    estimateUsd,
    refresh,
    fetchVendor: async () => {
      const raw = await ctx.client.post(endpoint, { ...task });
      const normalized = normalizeEndpoint(endpoint, raw);
      return { raw, rows: normalized.rows, meta: normalized.meta, costUsd: normalized.costUsd, dataSource: ctx.budgetSource };
    },
  };
}

export async function runDomainOverview(
  ctx: ResearchContext,
  input: { projectId: string; target: string; market: Market; refresh: boolean },
): Promise<{
  overview: QueryOutcome<DomainOverviewRow>;
  history: QueryOutcome<DomainHistoryRow>;
  pages: QueryOutcome<RelevantPageRow>;
  keywords: QueryOutcome<RankedKeywordRow>;
}> {
  const overviewTask = domainRankOverviewTask(input);
  const historyTask = historicalRankOverviewTask({ ...input, now: ctx.now ?? new Date() });
  const pagesTask = relevantPagesTask({ ...input, limit: 20 });
  const keywordsTask = rankedKeywordsTask({ target: input.target, market: input.market, limit: 20 });
  const outcomes = await runParallelCached(
    { stores: ctx.stores, projectId: input.projectId, budgetSource: ctx.budgetSource, now: ctx.now ?? new Date() },
    [
      callFor(ctx, "labs.domain_rank_overview", overviewTask, CACHE_TTL_MS["labs.domain_rank_overview"], estimateDomainRankOverview(), input.refresh),
      callFor(ctx, "labs.historical_rank_overview", historyTask, CACHE_TTL_MS["labs.historical_rank_overview"], estimateHistoricalRankOverview(), input.refresh),
      callFor(ctx, "labs.relevant_pages", pagesTask, CACHE_TTL_MS["labs.relevant_pages"], estimateRelevantPages(pagesTask.limit), input.refresh),
      callFor(ctx, "labs.ranked_keywords", keywordsTask, CACHE_TTL_MS["labs.ranked_keywords"], estimateRankedKeywords(keywordsTask.limit), input.refresh),
    ],
  );
  return {
    overview: outcomes[0] as QueryOutcome<DomainOverviewRow>,
    history: outcomes[1] as QueryOutcome<DomainHistoryRow>,
    pages: outcomes[2] as QueryOutcome<RelevantPageRow>,
    keywords: outcomes[3] as QueryOutcome<RankedKeywordRow>,
  };
}

export function selectDomainEntry(entries: CacheEntry[], target: string): CacheEntry | null {
  return (
    entries
      .filter((entry) => interactive(entry.params) && targetOf(entry.params) === target && !hasRankGroupFilter(entry.params))
      .sort((a, b) => b.fetchedAt.getTime() - a.fetchedAt.getTime())[0] ?? null
  );
}

const TARGET_CACHE_LIMIT = 24;

function snapshotNote(entry: CacheEntry, projectId: string): string {
  const when = entry.fetchedAt.toISOString().slice(0, 10);
  const source = entry.source === "mock" ? "simulated" : "live";
  if (entry.projectId === projectId) return `This project's ${source} snapshot from ${when}`;
  return `Shared ${source} snapshot from ${when}`;
}

async function loadOne<T>(stores: Stores, projectId: string, endpoint: EndpointId, target: string, now: Date): Promise<QueryOutcome<T> | null> {
  const entry = selectDomainEntry(visibleCacheEntries(await stores.cache.listByTarget(endpoint, target, TARGET_CACHE_LIMIT)), target);
  if (!entry) return null;
  return outcomeFromCache<T>(entry, {
    cacheHit: false,
    stale: !isFresh(entry, now),
    budgetBlocked: false,
    recorded: false,
    error: null,
    estimatedCostUsd: 0,
    costUsd: 0,
    snapshotNote: snapshotNote(entry, projectId),
  });
}

export async function loadDomainTarget(stores: Stores, projectId: string, target: string, now = new Date()): Promise<DomainPanels> {
  const [overview, history, pages, keywords] = await Promise.all([
    loadOne<DomainOverviewRow>(stores, projectId, "labs.domain_rank_overview", target, now),
    loadOne<DomainHistoryRow>(stores, projectId, "labs.historical_rank_overview", target, now),
    loadOne<RelevantPageRow>(stores, projectId, "labs.relevant_pages", target, now),
    loadOne<RankedKeywordRow>(stores, projectId, "labs.ranked_keywords", target, now),
  ]);
  return { overview, history, pages, keywords };
}

export async function reopenProspectTarget(stores: Stores, projectId: string, now = new Date()): Promise<string | null> {
  const entries = visibleCacheEntries(await stores.cache.list(projectId, "labs.domain_rank_overview", PANEL_CACHE_SCAN));
  const interactiveRows = entries.filter((entry: CacheEntry) => interactive(entry.params));
  interactiveRows.sort((a, b) => b.fetchedAt.getTime() - a.fetchedAt.getTime());
  return targetOf(interactiveRows[0]?.params);
}

export { EMPTY_PANELS };
