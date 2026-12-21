import { cacheKey } from "@/lib/cache/key";
import { etMonthStart } from "@/lib/cache/ttl";
import { estimateLiveOrganic } from "@/lib/cost/estimates";
import { chargeForCaught, isAbortAfterSend, spendForVendorFailure } from "@/lib/cost/ledger";
import { roundUsd } from "@/lib/cost/money";
import { claimPaidSend, finishPaidCall, screenPaidCall } from "@/lib/cost/paid-guard";
import type { DataForSeoClient } from "@/lib/dataforseo/client";
import { resolveDataForSeoConfig } from "@/lib/dataforseo/config";
import { MAX_RANK_COMPETITORS } from "@/lib/ranks/defaults";
import { weekStamp } from "@/lib/ranks/mock-serp";
import { trackedRankKey } from "@/lib/ranks/present";
import { RANK_LOAD_ASYNC_AI_OVERVIEW, RANK_RESOLVE_POISONED_RESULTS, RANK_SERP_EXTRAS } from "@/lib/ranks/serp-flags";
import { MAX_ATTEMPTS } from "@/lib/schedule/attempts";
import { normalizeSerp } from "@/lib/ranks/normalize-serp";
import type { RankDevice, SerpOrganicTask } from "@/lib/ranks/types";
import { budgetSourceFor } from "@/lib/research/service";
import type { Project, RankResultDraft, Stores } from "@/lib/store/types";

/**
 * One request shares this budget across every project in the batch.
 * `/api/schedule/ranks` sets maxDuration to 300s. 200s leaves time for the last SERP call to finish and the response to be written.
 */
export const RANK_SCHEDULE_BUDGET_MS = 200_000;
/** Saved on a failed week that stored no ranks, so the next Monday is not described as a continuation. */
export const RANK_NO_AUTOMATIC_REBUY =
  "No automatic re-buy this week. The next scheduled run is next Monday.";
/**
 * A second run leaves a check alone while its original started_at is younger than this,
 * or younger than that run's own budget when the budget is longer.
 * started_at is the displayed start and is not moved while the check runs.
 */
export const RANK_RUNNING_GUARD_MS = 300_000;
/** Observed upper bound of a live organic call before goto resolution (the Bake More Pies calls were 6–40s). */
export const RANK_SERP_OBSERVED_MS = 40_000;
/** DataForSEO adds up to this when resolve_goto_urls is set. The flag is free. */
export const RANK_GOTO_RESOLVE_MS = 40_000;
/**
 * Do not start another keyword unless this much of the 200s schedule budget remains.
 * A call already in flight is not aborted at this mark.
 */
export const RANK_SERP_SLOT_MS = RANK_SERP_OBSERVED_MS + RANK_GOTO_RESOLVE_MS;
/**
 * Paid SERP calls in flight for one project.
 * n8n allows 12 passes. One wave of this size, even when a second wave does not fit,
 * covers the 100 keyword cap: 9 × 12 = 108. Two waves fit when each call returns inside the slot:
 * floor(200s / 80s) = 2, so 18 per pass and 216 per Monday. Bake More Pies' 25 keywords need
 * ceil(25 / 9) = 3 passes in the one-wave case.
 */
export const RANK_KEYWORD_CONCURRENCY = 9;
/** Matches `/api/schedule/ranks` maxDuration. In-flight calls may use the slack after the 200s budget. */
export const RANK_FUNCTION_MS = 300_000;
/** Leave time to store rows and write the HTTP response before the platform stops the function. */
export const RANK_SAVE_MARGIN_MS = 15_000;
/**
 * How long one paid SERP call may run once it has started.
 * The operator script uses this for every keyword. The scheduled function shrinks it
 * only so the call ends before the 300s platform limit.
 */
export const RANK_SERP_CALL_TIMEOUT_MS = RANK_FUNCTION_MS - RANK_SAVE_MARGIN_MS;

async function storedThisWeek(stores: Stores, projectId: string, stamp: string): Promise<{ ids: Set<string>; keys: Set<string> }> {
  const checks = await stores.ranks.listChecks(projectId, 12);
  const ids = new Set<string>();
  const keys = new Set<string>();
  for (const check of checks) {
    if (weekStamp(check.startedAt) !== stamp) continue;
    const rows = await stores.ranks.listResults(projectId, check.id);
    for (const row of rows) {
      if (row.trackedKeywordId) ids.add(row.trackedKeywordId);
      keys.add(trackedRankKey(row.keyword, row.locationCode, row.device));
    }
  }
  return { ids, keys };
}

function keywordIsStored(keyword: { id: string; keyword: string; locationCode: number; device: string }, ids: Set<string>, keys: Set<string>): boolean {
  return ids.has(keyword.id) || keys.has(trackedRankKey(keyword.keyword, keyword.locationCode, keyword.device));
}

/** Paid rows count only inside the ISO week of the check. A rolling seven days still covers next Monday morning. */
export function rankWeekFreshnessMs(now: Date): number {
  const start = new Date(`${weekStamp(now)}T00:00:00.000Z`).getTime();
  return Math.max(1, now.getTime() - start);
}

export function rankWeeklyCapacity(input?: {
  budgetMs?: number;
  slotMs?: number;
  concurrency?: number;
  attempts?: number;
}): {
  waves: number;
  perPass: number;
  attempts: number;
  concurrency: number;
  singleWaveCapacity: number;
  plannedCapacity: number;
} {
  const budgetMs = input?.budgetMs ?? RANK_SCHEDULE_BUDGET_MS;
  const slotMs = input?.slotMs ?? RANK_SERP_SLOT_MS;
  const concurrency = input?.concurrency ?? RANK_KEYWORD_CONCURRENCY;
  const attempts = input?.attempts ?? MAX_ATTEMPTS;
  const waves = Math.max(1, Math.floor(budgetMs / slotMs));
  const perPass = waves * concurrency;
  return {
    waves,
    perPass,
    attempts,
    concurrency,
    singleWaveCapacity: concurrency * attempts,
    plannedCapacity: perPass * attempts,
  };
}

export type ScheduledRankResult = {
  projectId: string;
  name: string;
  primaryDomain: string;
  status: "ran" | "skipped" | "failed";
  mode: "mock" | "live" | null;
  keywordCount: number;
  costUsd: number;
  error: string | null;
  durationMs: number;
  /** True when the time budget stopped the check before every keyword was stored. Call again to finish. */
  incomplete: boolean;
  /**
   * Keywords with no stored row after this pass.
   * Null when this pass did not decide coverage (still running, or the client is misconfigured).
   * Zero means the weekly check is complete.
   */
  uncheckedCount: number | null;
};

export async function runProjectRankCheck(input: {
  project: Project;
  stores: Stores;
  client: DataForSeoClient;
  env: NodeJS.ProcessEnv;
  now?: Date;
  force?: boolean;
  /** Real-time budget for SERP calls. Defaults to the schedule budget. Zero stops before the first keyword. */
  budgetMs?: number;
  /**
   * One operator retry after HTTP 402 with no stored rows.
   * Skips the same-week failure guard and the seven-day skip. The schedule never sets this.
   */
  operator402Retry?: boolean;
  /**
   * In-app run. A same-week failure that stored nothing does not block keywords
   * that were never billed. The schedule leaves this unset and still will not rebuy that failure.
   */
  manual?: boolean;
  /** Buy keywords billed this week that have no stored rank. The button labels this as may-cost. */
  rebuyUnstored?: boolean;
  /** Absolute clock time when this request must stop. The batch sets one deadline for every project. */
  deadlineAt?: number;
  clock?: () => number;
}): Promise<ScheduledRankResult> {
  const now = input.now ?? new Date();
  const clock = input.clock ?? Date.now;
  const started = clock();
  const config = resolveDataForSeoConfig(input.env);
  const mode = config.mode === "live" ? "live" : "mock";
  const base = {
    projectId: input.project.id,
    name: input.project.name,
    primaryDomain: input.project.primaryDomain,
    mode: mode as "mock" | "live" | null,
    keywordCount: 0,
    costUsd: 0,
    error: null as string | null,
    durationMs: 0,
    incomplete: false,
    uncheckedCount: null as number | null,
  };

  if (config.mode === "misconfigured") {
    return { ...base, status: "failed", mode: null, error: config.message, durationMs: clock() - started };
  }

  const keywords = await input.stores.ranks.listKeywords(input.project.id);
  if (keywords.length === 0) {
    return { ...base, status: "skipped", mode: null, uncheckedCount: 0, durationMs: clock() - started };
  }

  const stamp = weekStamp(now);
  const recentChecks = await input.stores.ranks.listChecks(input.project.id, 12);
  const newest = recentChecks[0] ?? null;
  let newestOpen = newest && newest.status !== "completed" ? newest : null;
  const runningGuardMs = Math.max(RANK_RUNNING_GUARD_MS, input.budgetMs ?? RANK_SCHEDULE_BUDGET_MS);
  const runningAgeMs = newestOpen ? now.getTime() - newestOpen.startedAt.getTime() : Number.POSITIVE_INFINITY;
  if (newestOpen?.status === "running" && runningAgeMs >= runningGuardMs) {
    const storedRows = await input.stores.ranks.listResults(input.project.id, newestOpen.id);
    const covered = new Set(storedRows.map((row) => row.trackedKeywordId).filter((id): id is string => Boolean(id)));
    const closedError = `Coverage is stored for ${covered.size} of ${keywords.length} keywords. The rank check was still running after its time limit and was closed. Keywords already paid this week were not bought again.`;
    await input.stores.ranks.finishCheck(input.project.id, newestOpen.id, {
      status: "failed",
      keywordCount: keywords.length,
      costUsd: newestOpen.costUsd,
      error: closedError,
      finishedAt: now,
    });
    newestOpen = { ...newestOpen, status: "failed", finishedAt: now, error: closedError };
  }
  const newestRows = newestOpen ? await input.stores.ranks.listResults(input.project.id, newestOpen.id) : [];
  const stoppedForTime = (newestOpen?.error ?? "").includes("Stopped before the platform timeout.");
  const sameWeekOpen = newestOpen && weekStamp(newestOpen.startedAt) === stamp ? newestOpen : null;
  if (newestOpen?.status === "running" && runningAgeMs < runningGuardMs) {
    return {
      ...base,
      status: "skipped",
      mode: newestOpen.mode,
      keywordCount: keywords.length,
      error: "A rank check is already running.",
      durationMs: clock() - started,
    };
  }
  const abandoned = (newestOpen?.error ?? "").includes("was closed");
  const resumable =
    sameWeekOpen && (newestRows.length > 0 || sameWeekOpen.status === "running" || stoppedForTime || abandoned) ? sameWeekOpen : null;

  let protectedStored = { ids: new Set<string>(), keys: new Set<string>() };
  if (input.rebuyUnstored === true) {
    protectedStored = await storedThisWeek(input.stores, input.project.id, stamp);
  }
  if (input.force !== true && input.operator402Retry !== true && !resumable) {
    const latest = await input.stores.ranks.latestCompleted(input.project.id);
    if (latest?.finishedAt && weekStamp(latest.startedAt) === stamp) {
      if (input.rebuyUnstored === true) {
        if (keywords.every((keyword) => keywordIsStored(keyword, protectedStored.ids, protectedStored.keys))) {
          return {
            ...base,
            status: "skipped",
            mode: latest.mode,
            keywordCount: latest.keywordCount,
            costUsd: latest.costUsd,
            uncheckedCount: 0,
            error: "Every keyword already has a stored rank this week. Nothing was bought.",
            durationMs: clock() - started,
          };
        }
      } else {
        return {
          ...base,
          status: "skipped",
          mode: latest.mode,
          keywordCount: latest.keywordCount,
          costUsd: latest.costUsd,
          uncheckedCount: 0,
          durationMs: clock() - started,
        };
      }
    }
    if (input.manual !== true && sameWeekOpen && sameWeekOpen.status === "failed" && budgetSourceFor(input.env) === "live") {
      return {
        ...base,
        status: "skipped",
        mode: "live",
        keywordCount: keywords.length,
        uncheckedCount: keywords.length,
        error: "A rank check already failed this week without stored keywords. It was not bought again.",
        durationMs: clock() - started,
      };
    }
  }

  const estimateUsd = estimateLiveOrganic(keywords.length, 100, RANK_SERP_EXTRAS);
  const budgetSource = budgetSourceFor(input.env);
  const competitors = [...input.project.rankCompetitorDomains]
    .filter((domain) => domain !== input.project.primaryDomain)
    .slice(0, MAX_RANK_COMPETITORS);
  const domains = [
    { domain: input.project.primaryDomain, role: "primary" as const },
    ...competitors.map((domain) => ({ domain, role: "competitor" as const })),
  ];
  const check = resumable ?? (await input.stores.ranks.createCheck({ projectId: input.project.id, mode, startedAt: now }));
  if (resumable) {
    const claimed = await input.stores.ranks.markRunning(input.project.id, check.id, now, runningGuardMs);
    if (!claimed) {
      return {
        ...base,
        status: "skipped",
        mode,
        keywordCount: keywords.length,
        error: "A rank check is already running.",
        durationMs: clock() - started,
      };
    }
  }
  const already = resumable ? await input.stores.ranks.listResults(input.project.id, check.id) : [];
  const doneIds = new Set<string>();
  const doneKeys = new Set<string>(protectedStored.keys);
  for (const row of already) {
    if (row.trackedKeywordId) doneIds.add(row.trackedKeywordId);
    doneKeys.add(trackedRankKey(row.keyword, row.locationCode, row.device));
  }
  for (const id of protectedStored.ids) doneIds.add(id);
  const deadlineAt = input.deadlineAt ?? clock() + (input.budgetMs ?? RANK_SCHEDULE_BUDGET_MS);
  const functionDeadline = started + RANK_FUNCTION_MS - RANK_SAVE_MARGIN_MS;
  const operatorCall = input.budgetMs != null && input.deadlineAt == null;
  let storedKeywords = new Set(doneIds);
  const storedKeys = doneKeys;
  let runHoldId: string | null = null;
  let keywordLedger = 0;
  if (budgetSource === "live") {
    const hold = await input.stores.spend.reserve({
      monthlyBudgetUsd: input.project.monthlyApiBudgetUsd,
      monthStart: etMonthStart(now),
      entry: {
        projectId: input.project.id,
        endpoint: "serp.google_organic",
        cacheHit: false,
        stale: false,
        budgetBlocked: false,
        costUsd: estimateUsd,
        estimatedCostUsd: estimateUsd,
        costState: "reserved",
        source: "live",
        error: null,
        runId: check.id,
        createdAt: now,
      },
    });
    if (!hold.ok) {
      await input.stores.ranks.finishCheck(input.project.id, check.id, {
        status: "failed",
        keywordCount: keywords.length,
        costUsd: 0,
        error: hold.reason,
        finishedAt: now,
      });
      await input.stores.spend.record({
        projectId: input.project.id,
        endpoint: "serp.google_organic",
        cacheHit: false,
        stale: false,
        budgetBlocked: true,
        costUsd: 0,
        costState: "measured",
        estimatedCostUsd: estimateUsd,
        source: "live",
        error: hold.reason,
        status: "failed",
        createdAt: now,
      });
      return {
        ...base,
        status: "failed",
        mode: "live",
        keywordCount: keywords.length,
        uncheckedCount: keywords.length,
        error: hold.reason,
        durationMs: clock() - started,
      };
    }
    runHoldId = hold.id;
  }

  try {
    const taskIds: string[] = [];
    let costUsd = 0;
    let unknownUsd = 0;
    const keywordErrors: string[] = [];
    let stoppedForBudget = false;
    const pending = keywords.filter((keyword) => !keywordIsStored(keyword, doneIds, storedKeys));
    const skippedBilled = new Set<string>();
    const executing = new Set<Promise<void>>();

    const runOne = async (keyword: (typeof keywords)[number]) => {
      const task: SerpOrganicTask = {
        keyword: keyword.keyword,
        location_code: keyword.locationCode,
        language_code: input.project.languageCode,
        device: keyword.device as RankDevice,
        depth: 100,
      };
      const fingerprint = cacheKey("serp.google_organic", task).hash;
      let acquiredAt: Date | null = null;
      let holdLock = false;
      let reservationId: string | null = null;
      const weekFreshness = rankWeekFreshnessMs(now);
      if (mode === "live") {
        const gate = await screenPaidCall({
          stores: input.stores,
          projectId: input.project.id,
          fingerprint,
          endpoint: "serp.google_organic",
          estimatedCostUsd: estimateLiveOrganic(1, 100, RANK_SERP_EXTRAS),
          freshnessMs: rankWeekFreshnessMs(now),
          refresh: input.rebuyUnstored === true,
          holdReserved: true,
          runId: check.id,
          now,
        });
        if (gate.state === "held") {
          skippedBilled.add(keyword.id);
          keywordErrors.push(`${keyword.keyword} (${keyword.device}): possibly billed (unconfirmed), skipped, and was not bought again.`);
          return;
        }
      }
      let raw: unknown = null;
      let countedCost = false;
      try {
        if (mode === "live") {
          const locked = await claimPaidSend({
            stores: input.stores,
            projectId: input.project.id,
            fingerprint,
            endpoint: "serp.google_organic",
            estimatedCostUsd: estimateLiveOrganic(1, 100, RANK_SERP_EXTRAS),
            runId: check.id,
            now,
          });
          if (!locked.ok) {
            keywordErrors.push(`${keyword.keyword} (${keyword.device}): a paid call is already running and was not bought again.`);
            return;
          }
          acquiredAt = locked.acquiredAt;
          const sent = await input.stores.spend.record({
            projectId: input.project.id,
            endpoint: "serp.google_organic",
            cacheHit: false,
            stale: false,
            budgetBlocked: false,
            costUsd: estimateLiveOrganic(1, 100, RANK_SERP_EXTRAS),
            costState: "reserved",
            estimatedCostUsd: estimateLiveOrganic(1, 100, RANK_SERP_EXTRAS),
            source: "live",
            error: "Sent to DataForSEO. The cost is not settled.",
            provider: "dataforseo",
            paramsHash: fingerprint,
            runId: check.id,
            freshnessMs: weekFreshness,
            intentional: input.rebuyUnstored === true,
            createdAt: now,
          });
          reservationId = sent.id;
          keywordLedger += 1;
        }
        const callTimeout = operatorCall
          ? RANK_SERP_CALL_TIMEOUT_MS
          : Math.max(RANK_SERP_SLOT_MS, functionDeadline - clock());
        raw = await input.client.serpOrganic(
          task,
          { domains: domains.map((item) => item.domain), weekStamp: stamp },
          callTimeout,
          true,
          RANK_LOAD_ASYNC_AI_OVERVIEW,
          RANK_RESOLVE_POISONED_RESULTS,
        );
        const normalized = normalizeSerp(raw, domains);
        if (normalized.taskId) taskIds.push(normalized.taskId);
        costUsd = roundUsd(costUsd + normalized.costUsd);
        countedCost = true;
        const drafts: RankResultDraft[] = normalized.placements.map((placement) => ({
          projectId: input.project.id,
          checkId: check.id,
          trackedKeywordId: keyword.id,
          keyword: keyword.keyword,
          locationCode: keyword.locationCode,
          device: keyword.device,
          domain: placement.domain,
          role: placement.role,
          rank: placement.rank,
          url: placement.url,
          organicCount: normalized.organicCount,
          serpTop: normalized.top,
          features: normalized.features,
        }));
        await input.stores.ranks.insertResults(input.project.id, drafts);
        storedKeywords.add(keyword.id);
        storedKeys.add(trackedRankKey(keyword.keyword, keyword.locationCode, keyword.device));
        if (mode === "live" && reservationId) {
          try {
            await input.stores.spend.settle(reservationId, {
              costUsd: normalized.costUsd,
              costState: "measured",
              error: null,
              paramsHash: fingerprint,
              status: "ok",
              provider: "dataforseo",
              runId: check.id,
              freshnessMs: weekFreshness,
              intentional: input.rebuyUnstored === true,
            });
          } catch {
            // The rank row is already stored. The reserved row stays visible until it is settled.
          }
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : "Rank check failed.";
        keywordErrors.push(`${keyword.keyword} (${keyword.device}): ${message}`);
        if (mode === "live" && reservationId) {
          const failed = raw === null ? spendForVendorFailure(error) : chargeForCaught(error, raw);
          if (!countedCost && failed.costState === "measured" && failed.costUsd != null) costUsd = roundUsd(costUsd + failed.costUsd);
          try {
            await input.stores.spend.settle(reservationId, {
              costUsd: failed.costUsd,
              costState: failed.costState,
              error: message,
              paramsHash: fingerprint,
              status: failed.status,
              provider: "dataforseo",
              runId: check.id,
              freshnessMs: weekFreshness,
            });
          } catch {
            holdLock = true;
            keywordErrors.push(
              `${keyword.keyword} (${keyword.device}): the call was sent and the spend log did not store the waste row. It was not bought again.`,
            );
          }
        } else if (mode === "live" && isAbortAfterSend(error)) {
          unknownUsd = roundUsd(unknownUsd + estimateLiveOrganic(1, 100, RANK_SERP_EXTRAS));
        }
      } finally {
        if (acquiredAt && !holdLock) await finishPaidCall(input.stores, input.project.id, fingerprint, acquiredAt);
      }
    };

    for (const keyword of pending) {
      if (runHoldId) await input.stores.spend.touchReservation(runHoldId, new Date(clock())).catch(() => undefined);
      if (deadlineAt - clock() < RANK_SERP_SLOT_MS) {
        keywordErrors.push("Stopped before the platform timeout.");
        stoppedForBudget = true;
        break;
      }
      const job = runOne(keyword).finally(() => {
        executing.delete(job);
      });
      executing.add(job);
      if (executing.size >= RANK_KEYWORD_CONCURRENCY) await Promise.race(executing);
      else await new Promise((resolve) => setImmediate(resolve));
    }
    await Promise.all(executing);
    const recordedCost = mode === "mock" ? 0 : costUsd;
    const unfinished = keywords.filter((keyword) => !keywordIsStored(keyword, storedKeywords, storedKeys) && !skippedBilled.has(keyword.id));
    const providerNote = taskIds.length > 0 ? `provider: DataForSEO tasks ${taskIds.join(", ")}. Depth 100.` : "provider: Depth 100. The response did not include a task id.";
    const incomplete = stoppedForBudget && unfinished.length > 0;
    const coveredCount = keywords.filter((keyword) => keywordIsStored(keyword, storedKeywords, storedKeys)).length;
    const nothingStored = coveredCount === 0 && unfinished.length > 0 && skippedBilled.size === 0 && !stoppedForBudget;
    const skipNote =
      skippedBilled.size === 0
        ? null
        : unfinished.length === 0 && coveredCount === 0
          ? `Nothing left to buy this week. ${skippedBilled.size} ${skippedBilled.size === 1 ? "keyword was" : "keywords were"} possibly billed (unconfirmed), skipped, and not bought again.`
          : `${skippedBilled.size} ${skippedBilled.size === 1 ? "keyword" : "keywords"} possibly billed (unconfirmed), skipped, and not bought again.`;
    const coverageNote =
      unfinished.length === 0
        ? skipNote
        : nothingStored
          ? RANK_NO_AUTOMATIC_REBUY
          : [`Coverage is stored for ${coveredCount} of ${keywords.length} keywords.`, skipNote, stoppedForBudget ? null : "Run the check again to finish the remaining keywords."]
              .filter(Boolean)
              .join(" ");
    const errorText = [coverageNote, keywordErrors.length > 0 ? keywordErrors.join(" ") : null, unfinished.length === 0 ? providerNote : null]
      .filter(Boolean)
      .join(" ");
    const finishedStatus = unfinished.length === 0 ? "completed" : "failed";
    const recordedWithPrior = mode === "mock" ? 0 : roundUsd((resumable?.costUsd ?? 0) + recordedCost);
    await input.stores.ranks.finishCheck(input.project.id, check.id, {
      status: finishedStatus,
      keywordCount: keywords.length,
      costUsd: recordedWithPrior,
      error: errorText || null,
      finishedAt: now,
    });
    const perKeyword = mode === "live" && (recordedCost > 0 || keywordLedger > 0);
    const skippedOnly = mode === "live" && skippedBilled.size > 0 && recordedCost === 0 && keywordLedger === 0;
    if (!perKeyword && !skippedOnly && (recordedCost > 0 || unknownUsd === 0)) {
      await input.stores.spend.record({
        projectId: input.project.id,
        endpoint: "serp.google_organic",
        cacheHit: false,
        stale: false,
        budgetBlocked: false,
        costUsd: recordedCost,
        estimatedCostUsd: estimateUsd,
        source: mode,
        error: recordedCost > 0 ? null : unknownUsd === 0 && unfinished.length > 0 ? errorText : null,
        status: recordedCost > 0 ? "ok" : undefined,
        createdAt: now,
      });
    }
    if (unknownUsd > 0) {
      await input.stores.spend.record({
        projectId: input.project.id,
        endpoint: "serp.google_organic",
        cacheHit: false,
        stale: false,
        budgetBlocked: false,
        costUsd: null,
        costState: "unknown",
        estimatedCostUsd: unknownUsd,
        source: mode,
        error: errorText,
        createdAt: now,
      });
    }
    return {
      ...base,
      status: finishedStatus === "completed" ? "ran" : "failed",
      mode,
      keywordCount: keywords.length,
      costUsd: recordedWithPrior,
      error: unfinished.length > 0 || skippedBilled.size > 0 ? errorText : null,
      durationMs: clock() - started,
      incomplete,
      uncheckedCount: unfinished.length,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Rank check failed.";
    await input.stores.ranks.finishCheck(input.project.id, check.id, {
      status: "failed",
      keywordCount: keywords.length,
      costUsd: 0,
      error: message,
      finishedAt: now,
    });
    if (keywordLedger === 0) {
      const failed = budgetSource === "live" ? spendForVendorFailure(error) : { costUsd: 0 as number | null, costState: "measured" as const, status: "failed" as const };
      await input.stores.spend.record({
        projectId: input.project.id,
        endpoint: "serp.google_organic",
        cacheHit: false,
        stale: false,
        budgetBlocked: false,
        costUsd: failed.costUsd ?? 0,
        costState: failed.costState,
        estimatedCostUsd: failed.costState === "unknown" ? estimateUsd : 0,
        source: budgetSource === "live" ? "live" : "mock",
        error: message,
        status: failed.status,
        runId: check.id,
        createdAt: now,
      });
    }
    const uncheckedCount = keywords.filter((keyword) => !keywordIsStored(keyword, storedKeywords, storedKeys)).length;
    return { ...base, status: "failed", mode, keywordCount: keywords.length, uncheckedCount, error: message, durationMs: clock() - started };
  } finally {
    if (runHoldId) await input.stores.spend.release(runHoldId).catch(() => undefined);
  }
}

export async function runScheduledRankBatch(input: {
  projects: Project[];
  stores: Stores;
  client: DataForSeoClient;
  env: NodeJS.ProcessEnv;
  now?: Date;
  force?: boolean;
  budgetMs?: number;
  clock?: () => number;
}): Promise<{
  projects: ScheduledRankResult[];
  ran: number;
  skipped: number;
  failed: number;
  keywordCount: number;
  costUsd: number;
  durationMs: number;
}> {
  const clock = input.clock ?? Date.now;
  const started = clock();
  const deadlineAt = started + (input.budgetMs ?? RANK_SCHEDULE_BUDGET_MS);
  const projects: ScheduledRankResult[] = [];
  for (const project of input.projects) {
    projects.push(
      await runProjectRankCheck({
        project,
        stores: input.stores,
        client: input.client,
        env: input.env,
        now: input.now,
        force: input.force,
        deadlineAt,
        clock,
      }),
    );
  }
  return {
    projects,
    ran: projects.filter((item) => item.status === "ran").length,
    skipped: projects.filter((item) => item.status === "skipped").length,
    failed: projects.filter((item) => item.status === "failed").length,
    keywordCount: projects.reduce((sum, item) => sum + item.keywordCount, 0),
    costUsd: roundUsd(projects.reduce((sum, item) => sum + item.costUsd, 0)),
    durationMs: clock() - started,
  };
}
