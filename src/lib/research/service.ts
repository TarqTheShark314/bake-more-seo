import { CACHE_TTL_MS, isFresh, type EndpointId, type LabsEndpointId } from "@/lib/cache/ttl";
import { resolveDataForSeoConfig } from "@/lib/dataforseo/config";
import { DataForSeoClient } from "@/lib/dataforseo/client";
import { normalizeEndpoint } from "@/lib/dataforseo/normalize";
import {
  bulkTrafficTask,
  domainIntersectionTask,
  domainRankOverviewTask,
  historicalRankOverviewTask,
  keywordIdeasTask,
  keywordOverviewTask,
  rankedKeywordsTask,
  competitorsDomainTask,
  relevantPagesTask,
} from "@/lib/dataforseo/tasks";
import type { CompetitorDomainRow, DomainHistoryRow, DomainOverviewRow, IntersectionRow, KeywordMetricRow, RankedKeywordRow, RelevantPageRow, TrafficRow } from "@/lib/dataforseo/types";
import { VendorError } from "@/lib/dataforseo/types";
import {
  estimateBulkTraffic,
  estimateDomainIntersection,
  estimateDomainRankOverview,
  estimateHistoricalRankOverview,
  estimateKeywordIdeas,
  estimateKeywordOverview,
  estimateRankedKeywords,
  estimateCompetitorsDomain,
  estimateRelevantPages,
} from "@/lib/cost/estimates";
import type { Market } from "@/lib/markets";
import type { PositionWindow } from "@/lib/research/position";
import { loadSavedQuery, runCachedQuery, type VendorPayload } from "@/lib/research/run-query";
import { visibleCacheEntries } from "@/lib/research/live-cache";
import { foreignClientPrimaries, leakedClientTargets, ownedCacheEntries } from "@/lib/research/tenant";
import { outcomeFromCache, type QueryOutcome } from "@/lib/research/outcome";
import { PANEL_CACHE_SCAN, selectIntersectionEntry } from "@/lib/research/panel-cache";
import type { Stores } from "@/lib/store/types";

export type ResearchContext = {
  stores: Stores;
  client: DataForSeoClient;
  budgetSource: "live" | "mock";
  now?: Date;
};

export async function fetchResearchPayload<T>(
  ctx: ResearchContext,
  endpoint: LabsEndpointId,
  task: Record<string, unknown>,
): Promise<VendorPayload<T>> {
  return vendorCall(ctx.client, endpoint, task, ctx.budgetSource);
}

async function vendorCall<T>(client: DataForSeoClient, endpoint: LabsEndpointId, task: Record<string, unknown>, budgetSource: "live" | "mock"): Promise<VendorPayload<T>> {
  const raw = await client.post(endpoint, task);
  let normalized: ReturnType<typeof normalizeEndpoint>;
  try {
    normalized = normalizeEndpoint(endpoint, raw);
  } catch (error) {
    if (error instanceof VendorError) throw error;
    throw new VendorError(error instanceof Error ? error.message : "Could not read the vendor payload.");
  }
  return {
    raw,
    rows: normalized.rows as T[],
    meta: normalized.meta,
    costUsd: normalized.costUsd,
    dataSource: budgetSource,
  };
}

function nowOf(ctx: ResearchContext): Date {
  return ctx.now ?? new Date();
}

export async function runKeywordOverview(
  ctx: ResearchContext,
  input: { projectId: string; keywords: string[]; market: Market; refresh: boolean },
): Promise<QueryOutcome<KeywordMetricRow>> {
  const task = keywordOverviewTask(input);
  return runCachedQuery({
    stores: ctx.stores,
    projectId: input.projectId,
    endpoint: "labs.keyword_overview",
    params: task,
    ttlMs: CACHE_TTL_MS["labs.keyword_overview"],
    estimateUsd: estimateKeywordOverview(input.keywords.length),
    budgetSource: ctx.budgetSource,
    refresh: input.refresh,
    now: nowOf(ctx),
    fetchVendor: () => vendorCall(ctx.client, "labs.keyword_overview", task, ctx.budgetSource),
  });
}

export async function runKeywordIdeas(
  ctx: ResearchContext,
  input: { projectId: string; keywords: string[]; market: Market; limit: number; refresh: boolean },
): Promise<QueryOutcome<KeywordMetricRow>> {
  const task = keywordIdeasTask(input);
  return runCachedQuery({
    stores: ctx.stores,
    projectId: input.projectId,
    endpoint: "labs.keyword_ideas",
    params: task,
    ttlMs: CACHE_TTL_MS["labs.keyword_ideas"],
    estimateUsd: estimateKeywordIdeas(task.limit),
    budgetSource: ctx.budgetSource,
    refresh: input.refresh,
    now: nowOf(ctx),
    fetchVendor: () => vendorCall(ctx.client, "labs.keyword_ideas", task, ctx.budgetSource),
  });
}

export async function runRankedKeywords(
  ctx: ResearchContext,
  input: { projectId: string; target: string; market: Market; limit: number; position?: PositionWindow; refresh: boolean },
): Promise<QueryOutcome<RankedKeywordRow>> {
  const task = rankedKeywordsTask({
    target: input.target,
    market: input.market,
    limit: input.limit,
    position: input.position,
  });
  return runCachedQuery({
    stores: ctx.stores,
    projectId: input.projectId,
    endpoint: "labs.ranked_keywords",
    params: task,
    ttlMs: CACHE_TTL_MS["labs.ranked_keywords"],
    estimateUsd: estimateRankedKeywords(task.limit),
    budgetSource: ctx.budgetSource,
    refresh: input.refresh,
    now: nowOf(ctx),
    fetchVendor: () => vendorCall(ctx.client, "labs.ranked_keywords", task, ctx.budgetSource),
  });
}

export async function runDomainIntersection(
  ctx: ResearchContext,
  input: {
    projectId: string;
    target1: string;
    target2: string;
    intersections: boolean;
    market: Market;
    limit: number;
    refresh: boolean;
  },
): Promise<QueryOutcome<IntersectionRow>> {
  const task = domainIntersectionTask(input);
  return runCachedQuery({
    stores: ctx.stores,
    projectId: input.projectId,
    endpoint: "labs.domain_intersection",
    params: task,
    ttlMs: CACHE_TTL_MS["labs.domain_intersection"],
    estimateUsd: estimateDomainIntersection(task.limit),
    budgetSource: ctx.budgetSource,
    refresh: input.refresh,
    now: nowOf(ctx),
    fetchVendor: () => vendorCall(ctx.client, "labs.domain_intersection", task, ctx.budgetSource),
  });
}

export async function runBulkTraffic(
  ctx: ResearchContext,
  input: { projectId: string; targets: string[]; market: Market; refresh: boolean },
): Promise<QueryOutcome<TrafficRow>> {
  const task = bulkTrafficTask(input);
  return runCachedQuery({
    stores: ctx.stores,
    projectId: input.projectId,
    endpoint: "labs.bulk_traffic_estimation",
    params: task,
    ttlMs: CACHE_TTL_MS["labs.bulk_traffic_estimation"],
    estimateUsd: estimateBulkTraffic(task.targets.length),
    budgetSource: ctx.budgetSource,
    refresh: input.refresh,
    now: nowOf(ctx),
    fetchVendor: () => vendorCall(ctx.client, "labs.bulk_traffic_estimation", task, ctx.budgetSource),
  });
}

export async function runDomainRankOverview(
  ctx: ResearchContext,
  input: { projectId: string; target: string; market: Market; refresh: boolean },
): Promise<QueryOutcome<DomainOverviewRow>> {
  const task = domainRankOverviewTask(input);
  return runCachedQuery({
    stores: ctx.stores,
    projectId: input.projectId,
    endpoint: "labs.domain_rank_overview",
    params: task,
    ttlMs: CACHE_TTL_MS["labs.domain_rank_overview"],
    estimateUsd: estimateDomainRankOverview(),
    budgetSource: ctx.budgetSource,
    refresh: input.refresh,
    now: nowOf(ctx),
    fetchVendor: () => vendorCall(ctx.client, "labs.domain_rank_overview", task, ctx.budgetSource),
  });
}

export async function runHistoricalRankOverview(
  ctx: ResearchContext,
  input: { projectId: string; target: string; market: Market; refresh: boolean },
): Promise<QueryOutcome<DomainHistoryRow>> {
  const task = historicalRankOverviewTask({ ...input, now: nowOf(ctx) });
  return runCachedQuery({
    stores: ctx.stores,
    projectId: input.projectId,
    endpoint: "labs.historical_rank_overview",
    params: task,
    ttlMs: CACHE_TTL_MS["labs.historical_rank_overview"],
    estimateUsd: estimateHistoricalRankOverview(),
    budgetSource: ctx.budgetSource,
    refresh: input.refresh,
    now: nowOf(ctx),
    fetchVendor: () => vendorCall(ctx.client, "labs.historical_rank_overview", task, ctx.budgetSource),
  });
}

export async function runRelevantPages(
  ctx: ResearchContext,
  input: { projectId: string; target: string; market: Market; limit: number; refresh: boolean },
): Promise<QueryOutcome<RelevantPageRow>> {
  const task = relevantPagesTask(input);
  return runCachedQuery({
    stores: ctx.stores,
    projectId: input.projectId,
    endpoint: "labs.relevant_pages",
    params: task,
    ttlMs: CACHE_TTL_MS["labs.relevant_pages"],
    estimateUsd: estimateRelevantPages(task.limit),
    budgetSource: ctx.budgetSource,
    refresh: input.refresh,
    now: nowOf(ctx),
    fetchVendor: () => vendorCall(ctx.client, "labs.relevant_pages", task, ctx.budgetSource),
  });
}

export async function runCompetitorsDomain(
  ctx: ResearchContext,
  input: { projectId: string; target: string; market: Market; limit: number; excludeDomains: string[]; refresh: boolean },
): Promise<QueryOutcome<CompetitorDomainRow>> {
  const task = competitorsDomainTask(input);
  return runCachedQuery({
    stores: ctx.stores,
    projectId: input.projectId,
    endpoint: "labs.competitors_domain",
    params: task,
    ttlMs: CACHE_TTL_MS["labs.competitors_domain"],
    estimateUsd: estimateCompetitorsDomain(task.limit),
    budgetSource: ctx.budgetSource,
    refresh: input.refresh,
    now: nowOf(ctx),
    fetchVendor: () => vendorCall(ctx.client, "labs.competitors_domain", task, ctx.budgetSource),
  });
}

export async function loadLatest<T>(stores: Stores, projectId: string, endpoint: EndpointId, now = new Date()) {
  return loadSavedQuery<T>(stores, projectId, endpoint, now);
}

export async function loadSavedIntersection<T>(stores: Stores, projectId: string, intersections: boolean, now = new Date()) {
  const [project, listed] = await Promise.all([
    stores.projects.get(projectId),
    stores.cache.list(projectId, "labs.domain_intersection", PANEL_CACHE_SCAN),
  ]);
  const foreign = foreignClientPrimaries(await stores.projects.list(), projectId);
  const entries = ownedCacheEntries(visibleCacheEntries(listed), projectId).filter((entry) => {
    const record = entry.params;
    if (!record || typeof record !== "object") return false;
    const names = ["target", "target1", "target2"].flatMap((key) => {
      const value = (record as Record<string, unknown>)[key];
      return typeof value === "string" ? [value] : [];
    });
    return leakedClientTargets(names, foreign).length === 0;
  });
  const match = selectIntersectionEntry(entries, {
    intersections,
    primaryDomain: project?.primaryDomain ?? null,
    competitorDomains: project?.competitorDomains ?? [],
  });
  if (!match) return null;
  return outcomeFromCache<T>(match, {
    cacheHit: false,
    stale: !isFresh(match, now),
    budgetBlocked: false,
    recorded: false,
    error: null,
    estimatedCostUsd: 0,
    costUsd: 0,
  });
}

export function budgetSourceFor(env: NodeJS.ProcessEnv): "live" | "mock" {
  const config = resolveDataForSeoConfig(env);
  return config.mode === "live" ? "live" : "mock";
}
