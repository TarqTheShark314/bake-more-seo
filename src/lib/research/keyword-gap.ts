import { cacheKey } from "@/lib/cache/key";
import { CACHE_TTL_MS } from "@/lib/cache/ttl";
import { estimateDomainIntersection } from "@/lib/cost/estimates";
import { normalizeEndpoint } from "@/lib/dataforseo/normalize";
import { domainIntersectionTask } from "@/lib/dataforseo/tasks";
import type { IntersectionRow } from "@/lib/dataforseo/types";
import type { Market } from "@/lib/markets";
import { buildCompetitorGapView, gapRunLineage, type CompetitorGapView, type SavedGapItem } from "@/lib/research/compatibility";
import { isWeakOverlap, mergeGapList, type GapItem } from "@/lib/research/gap";
import { intersectionTargets } from "@/lib/research/intersection";
import { emptyOutcome, type QueryOutcome } from "@/lib/research/outcome";
import { runParallelCached, type ParallelCall } from "@/lib/research/parallel";
import type { ResearchContext } from "@/lib/research/service";
import { realCompetitorDomains } from "@/lib/projects/setup";
import { foreignClientPrimaries, leakedClientTargets } from "@/lib/research/tenant";
import type { KeywordGapItemRow, Stores } from "@/lib/store/types";

export type GapRunInput = {
  projectId: string;
  primaryDomain: string;
  competitors: string[];
  market: Market;
  limit: number;
  refresh: boolean;
};

const CSV_HEADER = "list,keyword,search_volume,keyword_difficulty,intent,our_position,best_competitor,best_competitor_position,score,competitor_positions";

export function selectGapCompetitors(saved: string[], posted: string[]): { ok: true; competitors: string[] } | { ok: false; message: string } {
  const unique = [...new Set(posted.map((domain) => domain.trim()).filter(Boolean))];
  if (unique.length < 1 || unique.length > 3) return { ok: false, message: "Choose one to three saved competitors." };
  if (unique.some((domain) => !saved.includes(domain))) return { ok: false, message: "Choose a competitor saved on this project." };
  return { ok: true, competitors: saved.filter((domain) => unique.includes(domain)) };
}

function gapTasks(input: GapRunInput) {
  return input.competitors.flatMap((competitor) => {
    const missing = intersectionTargets(input.primaryDomain, competitor, false);
    const weak = intersectionTargets(input.primaryDomain, competitor, true);
    return [
      { competitor, list: "missing" as const, task: domainIntersectionTask({ ...missing, intersections: false, market: input.market, limit: input.limit }) },
      { competitor, list: "weak" as const, task: domainIntersectionTask({ ...weak, intersections: true, market: input.market, limit: input.limit }) },
    ];
  });
}

/** Weak uses the same Labs task and cache key as Keyword overlap. */
function intersectionCacheParams(task: ReturnType<typeof domainIntersectionTask>, _list: "missing" | "weak") {
  return task;
}

function panel(items: GapItem[], calls: QueryOutcome<IntersectionRow>[]): QueryOutcome<GapItem> {
  const rows = items.slice(0, 100);
  const stale = calls.some((call) => call.stale);
  const fetched = calls.map((call) => call.fetchedAt).filter((value): value is string => Boolean(value)).sort().at(-1) ?? null;
  return {
    endpoint: "labs.domain_intersection",
    rows,
    meta: { totalCount: items.length, itemsCount: rows.length },
    params: calls[0]?.params ?? null,
    cacheHit: calls.length > 0 && calls.every((call) => call.cacheHit),
    stale,
    budgetBlocked: calls.some((call) => call.budgetBlocked),
    recorded: calls.some((call) => call.recorded),
    dataSource: calls.some((call) => call.dataSource === "mock") ? "mock" : calls.some((call) => call.dataSource === "live") ? "live" : null,
    servedFrom: calls.some((call) => call.servedFrom === "vendor") ? "vendor" : calls.some((call) => call.servedFrom === "cache") ? "cache" : "none",
    fetchedAt: fetched,
    expiresAt: calls.find((call) => call.expiresAt)?.expiresAt ?? null,
    costUsd: calls.reduce((sum, call) => sum + call.costUsd, 0),
    fetchedCostUsd: calls.reduce((sum, call) => sum + call.fetchedCostUsd, 0),
    estimatedCostUsd: calls.reduce((sum, call) => sum + call.estimatedCostUsd, 0),
    error: null,
  };
}

export async function runKeywordGap(ctx: ResearchContext, input: GapRunInput): Promise<{ error: string | null; missing: QueryOutcome<GapItem>; weak: QueryOutcome<GapItem> }> {
  const tasks = gapTasks(input);
  const calls: ParallelCall[] = tasks.map((entry) => ({
    endpoint: "labs.domain_intersection",
    params: intersectionCacheParams(entry.task, entry.list),
    ttlMs: CACHE_TTL_MS["labs.domain_intersection"],
    estimateUsd: estimateDomainIntersection(entry.task.limit),
    refresh: input.refresh,
    fetchVendor: async () => {
      const raw = await ctx.client.post("labs.domain_intersection", entry.task);
      const normalized = normalizeEndpoint("labs.domain_intersection", raw);
      return { raw, rows: normalized.rows, meta: normalized.meta, costUsd: normalized.costUsd, dataSource: ctx.budgetSource };
    },
  }));
  const outcomes = (await runParallelCached(
    { stores: ctx.stores, projectId: input.projectId, budgetSource: ctx.budgetSource, now: ctx.now ?? new Date() },
    calls,
  )) as QueryOutcome<IntersectionRow>[];
  const failed = outcomes.find((outcome) => outcome.error && outcome.rows.length === 0);
  if (failed) {
    const empty = emptyOutcome<GapItem>("labs.domain_intersection", failed.error, {
      budgetBlocked: failed.budgetBlocked,
      estimatedCostUsd: failed.estimatedCostUsd,
      dataSource: failed.dataSource,
      recorded: true,
    });
    return { error: failed.error, missing: empty, weak: { ...empty } };
  }
  const missingGroups = input.competitors.map((domain, index) => ({ domain, rows: outcomes[index * 2]?.rows ?? [] }));
  const weakGroups = input.competitors.map((domain, index) => ({
    domain,
    rows: (outcomes[index * 2 + 1]?.rows ?? []).filter((row) => isWeakOverlap(row)),
  }));
  return {
    error: null,
    missing: panel(mergeGapList("missing", missingGroups), outcomes),
    weak: panel(mergeGapList("weak", weakGroups), outcomes),
  };
}

export async function saveKeywordGap(
  stores: Stores,
  input: Omit<GapRunInput, "refresh"> & { now: Date },
): Promise<{ ok: true; runId: string } | { ok: false; error: string }> {
  const tasks = gapTasks({ ...input, refresh: false });
  const groups = new Map<string, { missing: IntersectionRow[]; weak: IntersectionRow[] }>();
  for (const competitor of input.competitors) groups.set(competitor, { missing: [], weak: [] });
  for (const entry of tasks) {
    const { hash } = cacheKey("labs.domain_intersection", intersectionCacheParams(entry.task, entry.list));
    const cached = await stores.cache.get(input.projectId, "labs.domain_intersection", hash);
    if (!cached) return { ok: false, error: "Run the gap again before saving." };
    const bucket = groups.get(entry.competitor);
    if (!bucket) return { ok: false, error: "Run the gap again before saving." };
    const rows = (cached.rows as IntersectionRow[]).filter((row) => (entry.list === "weak" ? isWeakOverlap(row) : true));
    bucket[entry.list] = rows;
  }
  const missing = mergeGapList("missing", input.competitors.map((domain) => ({ domain, rows: groups.get(domain)?.missing ?? [] })));
  const weak = mergeGapList("weak", input.competitors.map((domain) => ({ domain, rows: groups.get(domain)?.weak ?? [] })));
  const run = await stores.keywordGaps.insertRun({
    projectId: input.projectId,
    competitors: input.competitors,
    locationCode: input.market.locationCode,
    languageCode: input.market.languageCode,
    limit: input.limit,
    createdAt: input.now,
    items: [...missing, ...weak],
  });
  return { ok: true, runId: run.id };
}

export function csvCell(value: string): string {
  let cell = value;
  if (/^[=+\-@]/.test(cell)) cell = `'${cell}`;
  if (/[",\n\r]/.test(cell)) return `"${cell.replaceAll('"', '""')}"`;
  return cell;
}

export function keywordGapCsv(items: KeywordGapItemRow[]): string {
  const ordered = [...items.filter((item) => item.list === "missing"), ...items.filter((item) => item.list === "weak")];
  const lines = [CSV_HEADER];
  for (const item of ordered) {
    const positions = item.competitors.map((competitor) => `${competitor.domain}:${competitor.position ?? ""}`).join("; ");
    lines.push(
      [
        item.list,
        item.keyword,
        item.searchVolume === null ? "" : String(item.searchVolume),
        item.keywordDifficulty === null ? "" : String(item.keywordDifficulty),
        item.intent ?? "",
        item.ourPosition === null ? "" : String(item.ourPosition),
        item.bestCompetitor,
        item.bestCompetitorPosition === null ? "" : String(item.bestCompetitorPosition),
        item.score === null ? "" : String(item.score),
        positions,
      ].map(csvCell).join(","),
    );
  }
  return `${lines.join("\n")}\n`;
}

export function keywordGapFilename(primaryDomain: string, createdAt: Date): string {
  return `keyword-gap-${primaryDomain}-${createdAt.toISOString().slice(0, 10).replaceAll("-", "")}.csv`;
}

export async function readKeywordGapCsv(
  stores: Stores,
  projectId: string,
  runId: string,
): Promise<{ status: 404; body: { ok: false; error: string } } | { status: 200; filename: string; csv: string }> {
  const project = await stores.projects.get(projectId);
  const run = await stores.keywordGaps.getRun(projectId, runId);
  if (!project || !run || run.projectId !== projectId) return { status: 404, body: { ok: false, error: "Keyword gap not found." } };
  const scoped = gapRunLineage(
    {
      competitors: run.competitors,
      locationCode: run.locationCode,
      languageCode: run.languageCode,
      items: run.items,
    },
    {
      competitorDomains: realCompetitorDomains(project.competitorDomains),
      locationCode: project.locationCode,
      languageCode: project.languageCode,
    },
  );
  if (scoped.lineage === "none") return { status: 404, body: { ok: false, error: "Keyword gap not found." } };
  const items = run.items.filter((item) => item.projectId === projectId);
  return { status: 200, filename: keywordGapFilename(project.primaryDomain, run.createdAt), csv: keywordGapCsv(items) };
}

/** Saved keyword gap for this project only. Report and Competitors both use this. */
function gapNames(run: { competitors: string[]; items: KeywordGapItemRow[] }): string[] {
  return [
    ...run.competitors,
    ...run.items.flatMap((item) => [item.bestCompetitor, ...item.competitors.map((row) => row.domain)]),
  ];
}

export async function loadProjectKeywordGap(
  stores: Stores,
  project: { id: string; competitorDomains: string[]; locationCode: number; languageCode: string },
): Promise<CompetitorGapView<KeywordGapItemRow>> {
  const foreign = foreignClientPrimaries(await stores.projects.list(), project.id);
  const runs = (await stores.keywordGaps.listRuns(project.id, 40)).filter(
    (run) => run.projectId === project.id && leakedClientTargets(gapNames(run), foreign).length === 0,
  );
  return buildCompetitorGapView(
    runs.map((run) => ({
      ...run,
      items: run.items.filter((item) => item.projectId === project.id),
    })),
    {
      competitorDomains: realCompetitorDomains(project.competitorDomains),
      locationCode: project.locationCode,
      languageCode: project.languageCode,
    },
  );
}

/** One outcome for the report card. The row list is the same missing and weak rows Competitors shows. */
export function keywordGapCardOutcome<T extends SavedGapItem>(view: CompetitorGapView<T>): QueryOutcome<T> | null {
  if (!view.runId) return null;
  const rows = [...(view.missing?.rows ?? []), ...(view.weak?.rows ?? [])];
  const base = view.missing ?? view.weak;
  if (!base) return null;
  return { ...base, rows, meta: { totalCount: rows.length, itemsCount: rows.length } };
}
