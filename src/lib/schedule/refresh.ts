import { LABS_ENDPOINTS, type BacklinksEndpointId, type EndpointId, type LabsEndpointId } from "@/lib/cache/ttl";
import { shouldStartPaidCall } from "@/lib/cost/ledger";
import { roundUsd } from "@/lib/cost/money";
import { normalizeBacklinkHistory, normalizeBacklinkSummary } from "@/lib/dataforseo/normalize";
import { backlinkTimeseriesTask } from "@/lib/dataforseo/tasks";
import { VendorError } from "@/lib/dataforseo/types";
import { runCachedQuery } from "@/lib/research/run-query";
import { fetchResearchPayload, type ResearchContext } from "@/lib/research/service";
import { planProjectRefresh, scheduledKeywordPlan } from "@/lib/schedule/plan";
import { LABS_OFFSET_CEILING, labsSeriesKey, pageEndsSeries } from "@/lib/schedule/paging";
import { foreignClientPrimaries, withoutForeignClientTargets } from "@/lib/research/tenant";
import type { Project } from "@/lib/store/types";

function labsEndpoint(endpoint: EndpointId): LabsEndpointId {
  if ((LABS_ENDPOINTS as readonly string[]).includes(endpoint)) return endpoint as LabsEndpointId;
  throw new Error("The monthly research plan does not fetch this endpoint.");
}

async function fetchPlannedPayload(ctx: ResearchContext, endpoint: EndpointId, task: Record<string, unknown>, now: Date) {
  if (endpoint === "backlinks.summary" || endpoint === "backlinks.timeseries_new_lost") {
    const vendorTask = endpoint === "backlinks.timeseries_new_lost"
      ? backlinkTimeseriesTask({ target: String(task.target ?? ""), now })
      : task;
    const raw = await ctx.client.backlinks(endpoint as BacklinksEndpointId, vendorTask);
    const normalized = endpoint === "backlinks.summary" ? normalizeBacklinkSummary(raw) : normalizeBacklinkHistory(raw);
    return { raw, rows: normalized.rows, meta: normalized.meta, costUsd: normalized.costUsd, dataSource: ctx.budgetSource };
  }
  if (!(LABS_ENDPOINTS as readonly string[]).includes(endpoint)) {
    throw new VendorError("The monthly research plan does not fetch this endpoint.");
  }
  return fetchResearchPayload(ctx, labsEndpoint(endpoint), task);
}

export type ProjectRefreshResult = {
  projectId: string;
  name: string;
  primaryDomain: string;
  queries: number;
  cacheHits: number;
  cacheMisses: number;
  vendorCalls: number;
  budgetStops: number;
  errors: number;
  costUsd: number;
  keywordSource: "seeds" | "skipped";
  keywordPlanLabel: string;
};

export type BatchRefreshResult = {
  projects: ProjectRefreshResult[];
  queries: number;
  cacheHits: number;
  cacheMisses: number;
  vendorCalls: number;
  budgetStops: number;
  errors: number;
  costUsd: number;
  durationMs: number;
};

/**
 * Walk the monthly snapshot for one project.
 * `force` is the only way to bypass a warm cache, and the budget check still runs.
 * Vendor failures are recorded once and the next query continues. There is no retry loop.
 */
export const RESEARCH_SCHEDULE_BUDGET_MS = 200_000;

export async function refreshProjectResearch(
  ctx: ResearchContext,
  project: Project,
  options?: { now?: Date; force?: boolean; deadlineAt?: number; clock?: () => number },
): Promise<ProjectRefreshResult> {
  const now = options?.now ?? ctx.now ?? new Date();
  const keywordPlan = scheduledKeywordPlan(project);
  const foreign = foreignClientPrimaries(await ctx.stores.projects.list(), project.id);
  const plan = planProjectRefresh(project, now).map((query) => {
    if (query.endpoint !== "labs.bulk_traffic_estimation") return query;
    const targets = Array.isArray(query.task.targets) ? query.task.targets.filter((item): item is string => typeof item === "string") : [];
    return { ...query, task: { ...query.task, targets: withoutForeignClientTargets(targets, foreign) } };
  });
  const result: ProjectRefreshResult = {
    projectId: project.id,
    name: project.name,
    primaryDomain: project.primaryDomain,
    queries: plan.length,
    cacheHits: 0,
    cacheMisses: 0,
    vendorCalls: 0,
    budgetStops: 0,
    errors: 0,
    costUsd: 0,
    keywordSource: keywordPlan.source,
    keywordPlanLabel: keywordPlan.label,
  };

  const seriesTotals = new Map<string, number>();
  const stoppedSeries = new Set<string>();
  for (const query of plan) {
    const task = query.task;
    const offset = typeof task.offset === "number" ? task.offset : 0;
    const series = labsSeriesKey(query.endpoint, task);
    if (stoppedSeries.has(series)) continue;
    const knownTotal = seriesTotals.get(series);
    if (knownTotal !== undefined && offset >= knownTotal) continue;
    if (offset >= LABS_OFFSET_CEILING) {
      stoppedSeries.add(series);
      continue;
    }
    if (ctx.budgetSource === "live" && options?.deadlineAt !== undefined && !shouldStartPaidCall(options.deadlineAt - (options.clock ?? Date.now)())) {
      result.cacheMisses += 1;
      result.errors += 1;
      continue;
    }
    const outcome = await runCachedQuery({
      stores: ctx.stores,
      projectId: project.id,
      endpoint: query.endpoint,
      params: query.task,
      ttlMs: query.ttlMs,
      estimateUsd: query.estimateUsd,
      budgetSource: ctx.budgetSource,
      refresh: options?.force === true,
      now,
      deadlineAt: ctx.budgetSource === "live" ? options?.deadlineAt : undefined,
      clock: options?.clock,
      fetchVendor: () => fetchPlannedPayload(ctx, query.endpoint, query.task, now),
    });
    if (!outcome.error && !outcome.budgetBlocked && pageEndsSeries(query.task, outcome.meta, outcome.rows.length)) {
      stoppedSeries.add(series);
    }
    result.costUsd = roundUsd(result.costUsd + outcome.costUsd);
    if (typeof outcome.meta.totalCount === "number") seriesTotals.set(series, outcome.meta.totalCount);
    if (outcome.cacheHit) {
      result.cacheHits += 1;
      continue;
    }
    result.cacheMisses += 1;
    if (outcome.budgetBlocked) {
      result.budgetStops += 1;
      continue;
    }
    if (outcome.error) {
      result.errors += 1;
      continue;
    }
    if (outcome.servedFrom === "vendor") result.vendorCalls += 1;
  }

  return result;
}

export async function refreshResearchBatch(
  ctx: ResearchContext,
  projects: Project[],
  options?: { now?: Date; force?: boolean; deadlineAt?: number; clock?: () => number },
): Promise<BatchRefreshResult> {
  const clock = options?.clock ?? Date.now;
  const started = clock();
  const deadlineAt = options?.deadlineAt ?? (ctx.budgetSource === "live" ? started + RESEARCH_SCHEDULE_BUDGET_MS : undefined);
  const results: ProjectRefreshResult[] = [];
  for (const project of projects) {
    results.push(await refreshProjectResearch(ctx, project, { ...options, deadlineAt, clock }));
  }
  return {
    projects: results,
    queries: results.reduce((sum, item) => sum + item.queries, 0),
    cacheHits: results.reduce((sum, item) => sum + item.cacheHits, 0),
    cacheMisses: results.reduce((sum, item) => sum + item.cacheMisses, 0),
    vendorCalls: results.reduce((sum, item) => sum + item.vendorCalls, 0),
    budgetStops: results.reduce((sum, item) => sum + item.budgetStops, 0),
    errors: results.reduce((sum, item) => sum + item.errors, 0),
    costUsd: roundUsd(results.reduce((sum, item) => sum + item.costUsd, 0)),
    durationMs: clock() - started,
  };
}
