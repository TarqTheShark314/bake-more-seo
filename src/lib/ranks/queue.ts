import { cacheKey } from "@/lib/cache/key";
import { CACHE_TTL_MS, etMonthStart, expiresAt } from "@/lib/cache/ttl";
import { estimateStandardOrganic } from "@/lib/cost/estimates";
import { spendForVendorFailure } from "@/lib/cost/ledger";
import { roundUsd } from "@/lib/cost/money";
import { claimPaidSend, finishPaidCall, screenPaidCall } from "@/lib/cost/paid-guard";
import type { DataForSeoClient } from "@/lib/dataforseo/client";
import { responseCostUsd } from "@/lib/dataforseo/normalize";
import { VendorError } from "@/lib/dataforseo/types";
import { weekStamp } from "@/lib/ranks/mock-serp";
import { normalizeSerp } from "@/lib/ranks/normalize-serp";
import { rankWeekFreshnessMs, type ScheduledRankResult } from "@/lib/ranks/run";
import { RANK_LOAD_ASYNC_AI_OVERVIEW, RANK_RESOLVE_POISONED_RESULTS } from "@/lib/ranks/serp-flags";
import { budgetSourceFor } from "@/lib/research/service";
import type { Project, Stores } from "@/lib/store/types";

export const RANK_QUEUE_FLAG = "RANK_SCHEDULE_QUEUE";

export function rankQueueEnabled(env: NodeJS.ProcessEnv): boolean {
  return env[RANK_QUEUE_FLAG] === "standard";
}

type QueuedTask = {
  trackedKeywordId: string;
  keyword: string;
  device: string;
  locationCode: number;
  taskId: string | null;
  reservationId: string | null;
  fingerprint: string;
  status: "posted" | "collected" | "failed";
  postedCost: number | null;
};

type QueueFile = { week: string; tasks: QueuedTask[] };

const READY = new Set([20000]);
const WAITING = new Set([20100, 40601, 40602, 40603]);

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function queueParams(week: string) {
  return { week, queue: "serp.google_organic" };
}

async function readQueue(stores: Stores, projectId: string, week: string): Promise<QueueFile> {
  const key = cacheKey("serp.rank_queue", queueParams(week));
  const entry = await stores.cache.get(projectId, "serp.rank_queue", key.hash);
  const row = entry?.rows[0];
  const record = asRecord(row);
  const tasks = Array.isArray(record?.tasks) ? (record.tasks as QueuedTask[]) : [];
  return { week, tasks };
}

async function writeQueue(stores: Stores, projectId: string, file: QueueFile, now: Date): Promise<void> {
  const key = cacheKey("serp.rank_queue", queueParams(file.week));
  await stores.cache.upsert({
    projectId,
    endpoint: "serp.rank_queue",
    paramsHash: key.hash,
    params: key.canonical,
    rawPayload: { week: file.week },
    rows: [file],
    meta: { totalCount: file.tasks.length, itemsCount: file.tasks.length },
    costUsd: 0,
    source: "live",
    fetchedAt: now,
    expiresAt: expiresAt(now, CACHE_TTL_MS["serp.rank_queue"]),
  });
}

/**
 * Scheduled ranks on the standard queue. The Monday call posts task ids and reserves the estimate.
 * A later call with phase "collect" reads those ids. It does not post a second task for the same keyword.
 */
export async function runQueuedRankBatch(input: {
  projects: Project[];
  stores: Stores;
  client: DataForSeoClient;
  env: NodeJS.ProcessEnv;
  now?: Date;
  phase?: "post" | "collect";
}): Promise<{
  projects: ScheduledRankResult[];
  ran: number;
  skipped: number;
  failed: number;
  keywordCount: number;
  costUsd: number;
  durationMs: number;
}> {
  const now = input.now ?? new Date();
  const started = Date.now();
  const phase = input.phase ?? "post";
  const projects: ScheduledRankResult[] = [];
  for (const project of input.projects) {
    projects.push(await runOne(project, input.stores, input.client, input.env, now, phase));
  }
  return {
    projects,
    ran: projects.filter((item) => item.status === "ran").length,
    skipped: projects.filter((item) => item.status === "skipped").length,
    failed: projects.filter((item) => item.status === "failed").length,
    keywordCount: projects.reduce((sum, item) => sum + item.keywordCount, 0),
    costUsd: roundUsd(projects.reduce((sum, item) => sum + item.costUsd, 0)),
    durationMs: Date.now() - started,
  };
}

async function runOne(
  project: Project,
  stores: Stores,
  client: DataForSeoClient,
  env: NodeJS.ProcessEnv,
  now: Date,
  phase: "post" | "collect",
): Promise<ScheduledRankResult> {
  const base = {
    projectId: project.id,
    name: project.name,
    primaryDomain: project.primaryDomain,
    mode: "live" as const,
    durationMs: 0,
  };
  const keywords = await stores.ranks.listKeywords(project.id);
  if (keywords.length === 0) {
    return { ...base, status: "skipped", mode: null, keywordCount: 0, costUsd: 0, error: null, incomplete: false, uncheckedCount: 0 };
  }
  const week = weekStamp(now);
  const file = await readQueue(stores, project.id, week);
  const live = budgetSourceFor(env) === "live";
  let runHoldId: string | null = null;
  if (live && phase === "post" && !file.tasks.some((task) => task.status === "posted")) {
    const estimate = estimateStandardOrganic(keywords.length, 100, { resolvePoisonedResults: true, loadAsyncAiOverview: RANK_LOAD_ASYNC_AI_OVERVIEW });
    const hold = await stores.spend.reserve({
      monthlyBudgetUsd: project.monthlyApiBudgetUsd,
      monthStart: etMonthStart(now),
      entry: {
        projectId: project.id,
        endpoint: "serp.google_organic",
        cacheHit: false,
        stale: false,
        budgetBlocked: false,
        costUsd: estimate,
        estimatedCostUsd: estimate,
        costState: "reserved",
        source: "live",
        error: null,
        createdAt: now,
      },
    });
    if (!hold.ok) {
      return { ...base, status: "failed", keywordCount: keywords.length, costUsd: 0, error: hold.reason, incomplete: false, uncheckedCount: keywords.length };
    }
    runHoldId = hold.id;
  }
  try {
  if (phase === "collect" || file.tasks.some((task) => task.status === "posted")) {
    if (runHoldId) await stores.spend.touchReservation(runHoldId, now).catch(() => undefined);
    await collect(project, stores, client, file, now);
    await writeQueue(stores, project.id, file, now);
  }
  const pending = file.tasks.filter((task) => task.status === "posted");
  if (phase === "collect" || pending.length > 0) {
    const collected = file.tasks.filter((task) => task.status === "collected").length;
    return {
      ...base,
      status: pending.length > 0 ? "ran" : collected > 0 ? "ran" : "skipped",
      keywordCount: keywords.length,
      costUsd: roundUsd(file.tasks.reduce((sum, task) => sum + (task.status === "collected" ? task.postedCost ?? 0 : 0), 0)),
      error: pending.length > 0 ? "Standard-queue tasks are not ready. Call the collect route again." : null,
      incomplete: pending.length > 0,
      uncheckedCount: keywords.length - collected,
    };
  }
  if (runHoldId) await stores.spend.touchReservation(runHoldId, now).catch(() => undefined);
  await post(project, stores, client, keywords, file, now);
  await writeQueue(stores, project.id, file, now);
  const posted = file.tasks.filter((task) => task.status === "posted").length;
  return {
    ...base,
    status: posted > 0 ? "ran" : "failed",
    keywordCount: keywords.length,
    costUsd: 0,
    error: posted > 0 ? "Tasks posted. Collect them with POST /api/schedule/ranks/collect." : "No rank tasks were posted.",
    incomplete: posted > 0,
    uncheckedCount: keywords.length,
  };
  } finally {
    if (runHoldId) await stores.spend.release(runHoldId).catch(() => undefined);
  }
}

async function post(
  project: Project,
  stores: Stores,
  client: DataForSeoClient,
  keywords: Awaited<ReturnType<Stores["ranks"]["listKeywords"]>>,
  file: QueueFile,
  now: Date,
): Promise<void> {
  const estimate = estimateStandardOrganic(1, 100, { resolvePoisonedResults: true, loadAsyncAiOverview: RANK_LOAD_ASYNC_AI_OVERVIEW });
  const freshness = rankWeekFreshnessMs(now);
  const check = await stores.ranks.createCheck({ projectId: project.id, mode: "live", startedAt: now });
  for (const keyword of keywords) {
    if (file.tasks.some((task) => task.trackedKeywordId === keyword.id && task.status !== "failed")) continue;
    const taskBody = {
      keyword: keyword.keyword,
      location_code: keyword.locationCode,
      language_code: project.languageCode,
      device: keyword.device,
      os: keyword.device === "mobile" ? "android" : "windows",
      depth: 100,
      resolve_poisoned_results: RANK_RESOLVE_POISONED_RESULTS,
      ...(RANK_LOAD_ASYNC_AI_OVERVIEW ? { load_async_ai_overview: true } : {}),
    };
    const fingerprint = cacheKey("serp.google_organic", { ...taskBody, queue: "standard" }).hash;
    const gate = await screenPaidCall({
      stores,
      projectId: project.id,
      fingerprint,
      endpoint: "serp.google_organic",
      estimatedCostUsd: estimate,
      freshnessMs: freshness,
      refresh: false,
      holdReserved: true,
      runId: check.id,
      now,
    });
    if (gate.state === "held") continue;
    const locked = await claimPaidSend({
      stores,
      projectId: project.id,
      fingerprint,
      endpoint: "serp.google_organic",
      estimatedCostUsd: estimate,
      runId: check.id,
      now,
    });
    if (!locked.ok) continue;
    const reserved = await stores.spend.record({
      projectId: project.id,
      endpoint: "serp.google_organic",
      cacheHit: false,
      stale: false,
      budgetBlocked: false,
      costUsd: estimate,
      costState: "reserved",
      estimatedCostUsd: estimate,
      source: "live",
      error: "Sent to DataForSEO. The cost is not settled.",
      provider: "dataforseo",
      paramsHash: fingerprint,
      runId: check.id,
      freshnessMs: freshness,
      createdAt: now,
    });
    try {
      const raw = await client.serpTaskPost([taskBody]);
      const created = taskIdOf(raw);
      if (!created) throw new VendorError("DataForSEO did not return a task id.");
      const postedCost = responseCostUsd(raw);
      await stores.spend.settle(reserved.id, {
        costUsd: postedCost,
        costState: postedCost == null ? "unknown" : "measured",
        estimatedCostUsd: postedCost ?? estimate,
        error: postedCost == null ? "Task posted. The SERP is not ready, so the charge stays at the estimate." : null,
        paramsHash: fingerprint,
        status: "ok",
        provider: "dataforseo",
        runId: check.id,
        freshnessMs: freshness,
      });
      file.tasks.push({
        trackedKeywordId: keyword.id,
        keyword: keyword.keyword,
        device: keyword.device,
        locationCode: keyword.locationCode,
        taskId: created,
        reservationId: reserved.id,
        fingerprint,
        status: "posted",
        postedCost,
      });
    } catch (error) {
      const failed = spendForVendorFailure(error);
      await stores.spend.settle(reserved.id, {
        costUsd: failed.costUsd,
        costState: failed.costState,
        error: error instanceof Error ? error.message : "Rank task was not posted.",
        paramsHash: fingerprint,
        status: failed.status,
        provider: "dataforseo",
        runId: check.id,
        freshnessMs: freshness,
      });
    } finally {
      await finishPaidCall(stores, project.id, fingerprint, locked.acquiredAt);
    }
  }
}

async function collect(project: Project, stores: Stores, client: DataForSeoClient, file: QueueFile, now: Date): Promise<void> {
  const waiting = file.tasks.filter((task) => task.status === "posted" && task.taskId);
  if (waiting.length === 0) return;
  const domains = [{ domain: project.primaryDomain, role: "primary" as const }, ...project.rankCompetitorDomains.map((domain) => ({ domain, role: "competitor" as const }))];
  for (const queued of waiting) {
    if (!queued.taskId) continue;
    let raw: unknown;
    try {
      raw = await client.serpTaskGet(queued.taskId, { keyword: queued.keyword, device: queued.device });
    } catch (error) {
      await writeQueue(stores, project.id, file, now);
      throw error;
    }
    const record = asRecord(asRecord(raw)?.tasks && Array.isArray(asRecord(raw)?.tasks) ? (asRecord(raw)?.tasks as unknown[])[0] : null);
    if (!record) continue;
    const status = typeof record.status_code === "number" ? record.status_code : 0;
    if (WAITING.has(status)) continue;
    if (!READY.has(status)) {
      queued.status = "failed";
      await writeQueue(stores, project.id, file, now);
      continue;
    }
    const normalized = normalizeSerp(raw, domains);
    const check = (await stores.ranks.listChecks(project.id, 1))[0];
    const device = queued.device === "mobile" ? "mobile" : "desktop";
    if (check) {
      const existing = await stores.ranks.listResults(project.id, check.id);
      const alreadySaved = existing.some((row) => row.trackedKeywordId === queued.trackedKeywordId && row.device === device);
      if (!alreadySaved) {
        await stores.ranks.insertResults(project.id, normalized.placements.map((placement) => ({
          projectId: project.id,
          checkId: check.id,
          trackedKeywordId: queued.trackedKeywordId,
          keyword: queued.keyword,
          locationCode: queued.locationCode,
          device,
          domain: placement.domain,
          role: placement.role,
          rank: placement.rank,
          url: placement.url,
          organicCount: normalized.organicCount,
          serpTop: normalized.top,
          features: normalized.features,
        })));
      }
    }
    queued.status = "collected";
    await writeQueue(stores, project.id, file, now);
  }
}

function taskIdOf(raw: unknown): string | null {
  const tasks = asRecord(raw)?.tasks;
  if (!Array.isArray(tasks)) return null;
  const first = asRecord(tasks[0]);
  return typeof first?.id === "string" ? first.id : null;
}
