import { hashParams } from "@/lib/cache/key";
import { DAY_MS, etMonthStart, type SpendEndpoint } from "@/lib/cache/ttl";
import { chargeForCaught, claimMonthFreshnessMs, providerForEndpoint } from "@/lib/cost/ledger";
import { responseCostUsd } from "@/lib/dataforseo/normalize";
import { ESTIMATE_LLM_MENTIONS_USD, estimateLlmResponse, estimatePromptAioReservation } from "@/lib/cost/estimates";
import { roundUsd } from "@/lib/cost/money";
import type { DataForSeoClient } from "@/lib/dataforseo/client";
import { resolveDataForSeoConfig } from "@/lib/dataforseo/config";
import { deriveMentionSnapshots } from "@/lib/aeo/aggregate";
import { grokAnswerFromProvider } from "@/lib/aeo/grok-answer";
import { flagOn, GROK_DISABLED, GROK_RESERVE_BLOCK, GROK_UNCONFIGURED, grokReserveUsd, PROMPT_AIO_DISABLED, selectGrokRoute } from "@/lib/aeo/grok-route";
import { defaultGrokTransport, type GrokTransport } from "@/lib/aeo/grok-transport";
import { mockAeoRow } from "@/lib/aeo/mock";
import { normalizeLlmMentions, normalizeLlmResponse } from "@/lib/aeo/normalize";
import { promptAioFromSerp } from "@/lib/aeo/prompt-aio";
import { provenanceSentence, withProvenance } from "@/lib/aeo/provenance";
import { monthStamp } from "@/lib/aeo/text";
import { LLM_RESPONSE_ENGINES, type AeoEngine, type LlmResponseEngine } from "@/lib/aeo/types";
import { MAX_RANK_COMPETITORS } from "@/lib/ranks/defaults";
import { AEO_SCHEDULE_INTERVAL_DAYS } from "@/lib/schedule/profile";

/** A failed live check reserves its estimate. Another purchase waits out this window unless force is set. */
export const AEO_FAILURE_COOLDOWN_MS = DAY_MS;

function sameUtcMonth(left: Date, right: Date): boolean {
  return left.getUTCFullYear() === right.getUTCFullYear() && left.getUTCMonth() === right.getUTCMonth();
}

function budgetBlockedError(error: string | null): boolean {
  return (error ?? "").includes("Monthly API budget reached");
}

function resumeTarget(check: { status: string; error: string | null; startedAt: Date }, now: Date): boolean {
  if (check.status === "completed" || budgetBlockedError(check.error)) return false;
  if (!sameUtcMonth(check.startedAt, now)) return false;
  const error = check.error ?? "";
  return check.status === "running" || error.includes(AEO_STOPPED_FOR_TIME) || error.includes(AEO_RESUME_SAVED);
}

/** Resume budget counts engines that do not already have a saved row, and mention calls that are not vendor yet. */
function estimateOpenPurchase(input: {
  prompts: Array<{ text: string }>;
  existing: Array<{ prompt: string; engine: string }>;
  snapshots: Array<{ engine: string; origin: string }>;
  env: NodeJS.ProcessEnv;
}): number {
  const saved = new Set(input.existing.map((row) => `${promptKey(row.prompt)}|${row.engine}`));
  const grokOn = flagOn(input.env, "AEO_GROK_ENABLED");
  const aioOn = flagOn(input.env, "AEO_PROMPT_AIO_ENABLED");
  const reserve = grokOn ? (grokReserveUsd(input.env) ?? 0) : 0;
  let usd = 0;
  for (const prompt of input.prompts) {
    const key = promptKey(prompt.text);
    for (const engine of LLM_RESPONSE_ENGINES) {
      if (!saved.has(`${key}|${engine}`)) usd += estimateLlmResponse(engine);
    }
    if (reserve > 0 && !saved.has(`${key}|grok`)) usd += reserve;
    if (aioOn && !saved.has(`${key}|google_aio`)) usd += estimatePromptAioReservation(1);
  }
  const vendor = new Set(input.snapshots.filter((row) => row.origin === "vendor").map((row) => row.engine));
  if (!vendor.has("chatgpt")) usd += ESTIMATE_LLM_MENTIONS_USD;
  if (!vendor.has("google_aio")) usd += ESTIMATE_LLM_MENTIONS_USD;
  return roundUsd(usd);
}

const ALREADY_BILLED = "A previous attempt may have been billed. This prompt was not bought again.";
const ENGINE_FAILURE_STOP = 3;
import {
  AEO_RESUME_SAVED,
  AEO_RUNNING_GUARD_MS,
  AEO_STOPPED_FOR_TIME,
  GROK_CALL_TIMEOUT_MS,
  LLM_CALL_TIMEOUT_MS,
  PROMPT_AIO_TIMEOUT_MS,
  aeoScheduleDeadline,
  canStartPaidCall,
  promptKey,
} from "@/lib/aeo/call-window";
import { aeoSetupBlock } from "@/lib/projects/setup";
import { budgetSourceFor } from "@/lib/research/service";
import type { AeoMentionSnapshotDraft, AeoResultDraft, Project, Stores } from "@/lib/store/types";

export type ScheduledAeoResult = {
  projectId: string;
  name: string;
  primaryDomain: string;
  status: "ran" | "skipped" | "failed";
  mode: "mock" | "live" | null;
  promptCount: number;
  costUsd: number;
  error: string | null;
  durationMs: number;
};

export async function runProjectAeoCheck(input: {
  project: Project;
  stores: Stores;
  client: DataForSeoClient;
  env: NodeJS.ProcessEnv;
  now?: Date;
  force?: boolean;
  /** Test double. Production uses the direct Responses call or the AI SDK gateway call. */
  grokTransport?: GrokTransport;
  /** Test clock. Production uses Date.now. A call is not started unless its full timeout fits before deadlineAt. */
  clock?: () => number;
  deadlineAt?: number;
}): Promise<ScheduledAeoResult> {
  const now = input.now ?? new Date();
  const started = Date.now();
  const config = resolveDataForSeoConfig(input.env);
  const mode = config.mode === "live" ? "live" : "mock";
  const base = {
    projectId: input.project.id,
    name: input.project.name,
    primaryDomain: input.project.primaryDomain,
    mode: mode as "mock" | "live" | null,
    promptCount: 0,
    costUsd: 0,
    error: null as string | null,
    durationMs: 0,
  };

  if (config.mode === "misconfigured") {
    return { ...base, status: "failed", mode: null, error: config.message, durationMs: Date.now() - started };
  }

  const blocked = aeoSetupBlock(input.project);
  if (blocked) {
    return { ...base, status: "skipped", mode: null, error: blocked, durationMs: Date.now() - started };
  }

  const prompts = await input.stores.aeo.listPrompts(input.project.id);
  const active = prompts.filter((row) => row.active);
  if (active.length === 0) {
    return {
      ...base,
      status: "skipped",
      mode: null,
      error: "Add an active prompt before running a monthly check.",
      durationMs: Date.now() - started,
    };
  }

  const clock = input.clock ?? Date.now;
  const recent = await input.stores.aeo.listChecks(input.project.id, 24);
  const resumable = recent.find((check) => resumeTarget(check, now)) ?? null;
  const openRows = resumable ? await input.stores.aeo.listResults(input.project.id, resumable.id) : [];
  const runningAgeMs = resumable ? now.getTime() - resumable.startedAt.getTime() : Number.POSITIVE_INFINITY;
  if (resumable?.status === "running" && runningAgeMs < AEO_RUNNING_GUARD_MS) {
    return {
      ...base,
      status: "skipped",
      mode: resumable.mode,
      promptCount: active.length,
      error: "An AEO check is already running.",
      durationMs: clock() - started,
    };
  }
  if (!resumable) {
    await input.stores.aeo.releaseStaleClaims(input.project.id, new Date(now.getTime() - AEO_RUNNING_GUARD_MS));
  }

  if (!resumable && input.force !== true && budgetSourceFor(input.env) === "live") {
    const failed = recent.find((check) => check.status === "failed" && check.finishedAt);
    if (failed?.finishedAt && now.getTime() - failed.finishedAt.getTime() < AEO_FAILURE_COOLDOWN_MS) {
      return {
        ...base,
        status: "skipped",
        mode: "live",
        promptCount: active.length,
        error: "A live AEO check failed within the last day. Its estimated cost stays on the cap. Another check was not bought.",
        durationMs: Date.now() - started,
      };
    }
  }

  if (input.force !== true) {
    const latest = await input.stores.aeo.latestCompleted(input.project.id);
    if (latest?.finishedAt && now.getTime() - latest.finishedAt.getTime() < AEO_SCHEDULE_INTERVAL_DAYS * DAY_MS) {
      return {
        ...base,
        status: "skipped",
        mode: latest.mode,
        promptCount: latest.promptCount,
        costUsd: latest.costUsd,
        durationMs: Date.now() - started,
      };
    }
  }

  const reserve = flagOn(input.env, "AEO_GROK_ENABLED") ? grokReserveUsd(input.env) : null;
  const priorSnapshots = resumable ? await input.stores.aeo.listSnapshots(input.project.id, resumable.id) : [];
  const estimateUsd = estimateOpenPurchase({
    prompts: active,
    existing: resumable ? openRows : [],
    snapshots: priorSnapshots,
    env: input.env,
  });
  const budgetSource = budgetSourceFor(input.env);

  const competitors = input.project.rankCompetitorDomains
    .filter((domain) => domain !== input.project.primaryDomain)
    .slice(0, MAX_RANK_COMPETITORS);
  const check = resumable ?? (await input.stores.aeo.createCheck({ projectId: input.project.id, mode, startedAt: now }));
  let runHoldId: string | null = null;
  if (budgetSource === "live") {
    const hold = await input.stores.spend.reserve({
      monthlyBudgetUsd: input.project.monthlyApiBudgetUsd,
      monthStart: etMonthStart(now),
      entry: {
        projectId: input.project.id,
        endpoint: "aeo.llm_responses",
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
      await input.stores.aeo.finishCheck(input.project.id, check.id, {
        status: "failed",
        promptCount: active.length,
        costUsd: 0,
        error: hold.reason,
        finishedAt: now,
      });
      await input.stores.spend.record({
        projectId: input.project.id,
        endpoint: "aeo.llm_responses",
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
      return { ...base, status: "failed", mode: "live", promptCount: active.length, error: hold.reason, durationMs: Date.now() - started };
    }
    runHoldId = hold.id;
  }
  const existingRows = resumable ? openRows : [];
  const deadlineAt = input.deadlineAt ?? aeoScheduleDeadline(clock());
  let promptsSaved = existingRows.length > 0;
  let billedWriteFailed = false;

  try {
    const built = await buildRows({
      project: input.project,
      stores: input.stores,
      client: input.client,
      checkId: check.id,
      active,
      competitors,
      mode,
      now,
      env: input.env,
      grokTransport: input.grokTransport ?? defaultGrokTransport,
      reserve,
      clock,
      deadlineAt,
      existingRows,
      persistPrompt: async (rows) => {
        if (rows.length === 0) return;
        try {
          await input.stores.aeo.insertResults(input.project.id, rows);
        } catch (error) {
          billedWriteFailed = true;
          throw error;
        }
        promptsSaved = true;
      },
    });
    const snapshotsToSave = built.snapshots.map((row) => {
      const prior = priorSnapshots.find((item) => item.engine === row.engine);
      if (prior?.origin !== "vendor") return row;
      return { ...row, origin: prior.origin, mentionCount: prior.mentionCount, competitors: prior.competitors };
    });
    await input.stores.aeo.insertSnapshots(input.project.id, snapshotsToSave);
    let mentionCost = 0;
    let mentionError: string | null = null;
    let mentionStopped = false;
    if (mode === "live" && built.results.some((row) => row.origin === "live")) {
      const mentions = await vendorMentions({
        project: input.project,
        stores: input.stores,
        client: input.client,
        checkId: check.id,
        competitors,
        snapshots: snapshotsToSave,
        now,
        clock,
        deadlineAt,
      });
      mentionCost = mentions.costUsd;
      mentionError = mentions.error;
      mentionStopped = mentions.stoppedForTime;
      await input.stores.aeo.updateSnapshots(input.project.id, check.id, mentions.snapshots);
    }
    const measured = roundUsd((mode === "mock" ? 0 : built.measuredCost) + (mode === "mock" ? 0 : mentionCost));
    const notes = checkNotes(built, mentionError);
    const failed = !built.results.some((row) => row.origin === "live" || row.origin === "mock" || row.origin === "unverified");
    const summary = failed
      ? [built.results.filter((row) => row.origin === "error").map((row) => `${row.engine}: ${row.excerpt ?? "failed"}`).join(" "), notes].filter(Boolean).join(" ")
      : notes;
    const stopped = built.stoppedForTime || mentionStopped;
    const stoppedNote = stopped ? AEO_STOPPED_FOR_TIME : null;
    const finishedError = [summary, stoppedNote].filter(Boolean).join(" ") || null;
    await input.stores.aeo.finishCheck(input.project.id, check.id, {
      status: failed || stopped ? "failed" : "completed",
      promptCount: active.length,
      costUsd: measured,
      error: finishedError,
      finishedAt: now,
    });
    await input.stores.aeo.releaseClaims(check.id);
    if (mode === "mock") {
      await recordSpend(input.stores, input.project.id, "aeo.llm_responses", 0, estimateUsd, mode, summary, now, "measured");
      await recordSpend(input.stores, input.project.id, "aeo.llm_mentions", 0, estimateUsd, mode, summary, now, "measured");
    }
    return {
      ...base,
      status: failed || stopped ? "failed" : "ran",
      mode,
      promptCount: active.length,
      costUsd: measured,
      error: finishedError,
      durationMs: Date.now() - started,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : "AEO check failed.";
    const resume = promptsSaved || billedWriteFailed;
    const stored = resume ? `${message} ${AEO_RESUME_SAVED}` : message;
    await input.stores.aeo.finishCheck(input.project.id, check.id, {
      status: "failed",
      promptCount: active.length,
      costUsd: 0,
      error: stored,
      finishedAt: now,
    });
    if (!resume) await input.stores.aeo.releaseClaims(check.id);
    if (!promptsSaved && !billedWriteFailed) {
      await recordSpend(
        input.stores,
        input.project.id,
        "aeo.llm_responses",
        0,
        0,
        budgetSource === "live" ? "live" : "mock",
        stored,
        now,
        "measured",
      );
    }
    return { ...base, status: "failed", mode, promptCount: active.length, error: stored, durationMs: Date.now() - started };
  } finally {
    if (runHoldId) await input.stores.spend.release(runHoldId).catch(() => undefined);
  }
}

type LedgerLine = {
  endpoint: SpendEndpoint;
  costUsd: number | null;
  estimatedCostUsd: number;
  costState: "measured" | "unknown";
  error: string | null;
  status?: "failed" | "aborted-after-send" | "ok";
  provider?: string;
};

async function buildRows(input: {
  project: Project;
  stores: Stores;
  client: DataForSeoClient;
  checkId: string;
  active: Array<{ id: string; text: string }>;
  competitors: string[];
  mode: "mock" | "live";
  now: Date;
  env: NodeJS.ProcessEnv;
  grokTransport: GrokTransport;
  reserve: number | null;
  clock: () => number;
  deadlineAt: number;
  existingRows: Array<AeoResultDraft & { id?: string }>;
  persistPrompt: (rows: AeoResultDraft[]) => Promise<void>;
}): Promise<{
  results: AeoResultDraft[];
  snapshots: AeoMentionSnapshotDraft[];
  responseCosts: number;
  measuredCost: number;
  ledger: LedgerLine[];
  unknownCalls: number;
  overReserve: boolean;
  stoppedForTime: boolean;
}> {
  const stamp = monthStamp(input.now);
  const results: AeoResultDraft[] = [];
  const ledger: LedgerLine[] = [];
  let responseCosts = 0;
  let unknownCalls = 0;
  let overReserve = false;
  let consecutiveFailures = 0;
  let stoppedForFailures = false;
  let stoppedForTime = false;
  const saved = new Map(input.existingRows.map((row) => [`${promptKey(row.prompt)}|${row.engine}`, row]));
  const commit = async (row: AeoResultDraft, line: LedgerLine | null) => {
    await input.persistPrompt([row]);
    saved.set(`${promptKey(row.prompt)}|${row.engine}`, row);
    if (!line || input.mode !== "live") return;
    if (line.costState === "measured") responseCosts = roundUsd(responseCosts + (line.costUsd ?? 0));
    else {
      ledger.push(line);
      unknownCalls += 1;
    }
    await recordSpend(input.stores, input.project.id, line.endpoint, line.costUsd, line.estimatedCostUsd, "live", line.error, input.now, line.costState, {
      engine: row.engine,
      prompt: promptKey(row.prompt),
      runId: input.checkId,
      provider: line.provider,
      status: line.status,
    });
  };
  for (const prompt of input.active) {
    if (stoppedForFailures || stoppedForTime) break;
    for (const engine of LLM_RESPONSE_ENGINES) {
      const key = `${promptKey(prompt.text)}|${engine}`;
      const prior = saved.get(key);
      if (prior) {
        results.push(prior);
        continue;
      }
      if (!canStartPaidCall(input.clock(), input.deadlineAt, LLM_CALL_TIMEOUT_MS)) {
        stoppedForTime = true;
        break;
      }
      const claim = await input.stores.aeo.claimEngine(input.project.id, input.checkId, promptKey(prompt.text), engine);
      if (claim !== "claimed") {
        const row = errorDraft(input, prompt, engine, "Another run holds this prompt. It was not bought again.");
        const line =
          claim === "owned"
            ? {
                endpoint: "aeo.llm_responses" as const,
                costUsd: null,
                estimatedCostUsd: estimateLlmResponse(engine),
                costState: "unknown" as const,
                error: ALREADY_BILLED,
              }
            : null;
        results.push(row);
        await commit(row, line);
        continue;
      }
      let raw: unknown = null;
      try {
        raw = await input.client.llmResponses(
          { engine, user_prompt: prompt.text, locationCode: input.project.locationCode },
          { domain: input.project.primaryDomain, competitors: input.competitors, monthStamp: stamp },
        );
        const normalized = normalizeLlmResponse(raw, { domain: input.project.primaryDomain, competitors: input.competitors });
        const sentence = provenanceSentence({
          locationCode: input.project.locationCode,
          languageCode: input.project.languageCode,
          kind: "adapter",
          engine,
        });
        const row = resultDraft(input, prompt, engine, input.mode === "live" ? "live" : "mock", {
          ...normalized,
          excerpt: input.mode === "live" ? withProvenance(normalized.excerpt, sentence) : normalized.excerpt,
        });
        results.push(row);
        await commit(row, input.mode === "live" ? {
          endpoint: "aeo.llm_responses",
          costUsd: normalized.costUsd,
          estimatedCostUsd: estimateLlmResponse(engine),
          costState: "measured",
          error: null,
        } : null);
        consecutiveFailures = 0;
      } catch (error) {
        if (input.mode !== "live") throw error;
        const message = error instanceof Error ? error.message : "This engine failed.";
        const row = errorDraft(input, prompt, engine, message);
        const failed = chargeForCaught(error, raw);
        const line: LedgerLine = {
          endpoint: "aeo.llm_responses",
          costUsd: failed.costUsd,
          estimatedCostUsd: estimateLlmResponse(engine),
          costState: failed.costState,
          status: failed.status,
          error: message,
        };
        results.push(row);
        await commit(row, line);
        consecutiveFailures += 1;
        if (consecutiveFailures >= ENGINE_FAILURE_STOP) stoppedForFailures = true;
      }
    }
    if (stoppedForTime) break;
    const grokPrior = saved.get(`${promptKey(prompt.text)}|grok`);
    if (grokPrior) {
      results.push(grokPrior);
    } else if (!canStartPaidCall(input.clock(), input.deadlineAt, GROK_CALL_TIMEOUT_MS)) {
      stoppedForTime = true;
      break;
    } else {
      const grok = await grokResult(input, prompt, stamp);
      results.push(grok.row);
      await commit(grok.row, grok.line);
      if (grok.overReserve) {
        overReserve = true;
        break;
      }
    }
    const aioPrior = saved.get(`${promptKey(prompt.text)}|google_aio`);
    if (aioPrior) {
      results.push(aioPrior);
    } else if (!canStartPaidCall(input.clock(), input.deadlineAt, PROMPT_AIO_TIMEOUT_MS)) {
      stoppedForTime = true;
      break;
    } else {
      const aio = await promptAioResult(input, prompt);
      results.push(aio.row);
      await commit(aio.row, aio.line);
    }
  }
  const snapshots = deriveMentionSnapshots(results, input.competitors).map((row) => ({
    projectId: input.project.id,
    checkId: input.checkId,
    engine: row.engine,
    origin: row.origin,
    mentionCount: row.mentionCount,
    competitors: row.competitors,
  }));
  const measuredCost = roundUsd(responseCosts + ledger.reduce((sum, line) => sum + (line.costState === "measured" ? line.costUsd ?? 0 : 0), 0));
  return { results, snapshots, responseCosts, measuredCost, ledger, unknownCalls, overReserve, stoppedForTime };
}

function errorDraft(
  input: { project: Project; checkId: string },
  prompt: { id: string; text: string },
  engine: AeoEngine,
  message: string,
): AeoResultDraft {
  const sentence = provenanceSentence({
    locationCode: input.project.locationCode,
    languageCode: input.project.languageCode,
    kind: (LLM_RESPONSE_ENGINES as readonly string[]).includes(engine) ? "adapter" : "plain",
    engine: (LLM_RESPONSE_ENGINES as readonly string[]).includes(engine) ? engine as LlmResponseEngine : undefined,
  });
  return resultDraft(input, prompt, engine, "error", {
    mentioned: false,
    citedUrl: null,
    rankInAnswer: null,
    competitorsNamed: [],
    excerpt: withProvenance(message, sentence),
  });
}

async function grokResult(
  input: {
    project: Project;
    stores: Stores;
    checkId: string;
    competitors: string[];
    mode: "mock" | "live";
    env: NodeJS.ProcessEnv;
    grokTransport: GrokTransport;
    reserve: number | null;
    now: Date;
  },
  prompt: { id: string; text: string },
  stamp: string,
): Promise<{ row: AeoResultDraft; line: LedgerLine | null; unknown: boolean; overReserve: boolean }> {
  if (input.mode !== "live") {
    return {
      row: resultDraft(input, prompt, "grok", "mock", mockAeoRow({
        domain: input.project.primaryDomain,
        prompt: prompt.text,
        engine: "grok",
        monthStamp: stamp,
        competitors: input.competitors,
      })),
      line: null,
      unknown: false,
      overReserve: false,
    };
  }
  const market = { locationCode: input.project.locationCode, languageCode: input.project.languageCode };
  if (!flagOn(input.env, "AEO_GROK_ENABLED")) {
    return { row: errorDraft(input, prompt, "grok", GROK_DISABLED), line: null, unknown: false, overReserve: false };
  }
  if (input.reserve === null) {
    return { row: errorDraft(input, prompt, "grok", GROK_RESERVE_BLOCK), line: null, unknown: false, overReserve: false };
  }
  const route = selectGrokRoute(input.env);
  if (route.kind === "blocked") {
    return { row: errorDraft(input, prompt, "grok", route.message), line: null, unknown: false, overReserve: false };
  }
  if (route.kind !== "gateway" && route.kind !== "direct") {
    return { row: errorDraft(input, prompt, "grok", GROK_UNCONFIGURED), line: null, unknown: false, overReserve: false };
  }
  const sentence = provenanceSentence({ ...market, kind: "grok", route: route.kind });
  const grokProvider = route.kind === "gateway" ? "grok-gateway" : "xai";
  const claim = await input.stores.aeo.claimEngine(input.project.id, input.checkId, promptKey(prompt.text), "grok");
  if (claim !== "claimed") {
    return {
      row: errorDraft(input, prompt, "grok", "Another run holds this prompt. It was not bought again."),
      line:
        claim === "owned"
          ? { endpoint: "aeo.grok", costUsd: null, estimatedCostUsd: input.reserve ?? 0, costState: "unknown", error: ALREADY_BILLED, provider: grokProvider }
          : null,
      unknown: claim === "owned",
      overReserve: false,
    };
  }
  let grokBody: unknown = null;
  try {
    const response = await input.grokTransport({
      route: route.kind,
      model: route.model,
      prompt: prompt.text,
      authorization: route.auth,
    });
    grokBody = response.ok ? response.body : null;
    if (!response.ok) {
      return {
        row: errorDraft(input, prompt, "grok", `Grok ${route.kind} request failed with HTTP ${response.status}.`),
        line: {
          endpoint: "aeo.grok",
          costUsd: 0,
          estimatedCostUsd: input.reserve,
          costState: "measured",
          error: `Grok ${route.kind} request failed with HTTP ${response.status}.`,
          provider: grokProvider,
        },
        unknown: false,
        overReserve: false,
      };
    }
    const parsed = grokAnswerFromProvider(response.body, input.project.primaryDomain, input.competitors);
    const unknown = parsed.costUsd === null;
    const overReserve = parsed.costUsd !== null && parsed.costUsd > input.reserve;
    return {
      row: resultDraft(input, prompt, "grok", parsed.origin, {
        ...parsed,
        excerpt: withProvenance(parsed.excerpt, sentence),
      }),
      line: {
        endpoint: "aeo.grok",
        costUsd: unknown ? null : parsed.costUsd,
        estimatedCostUsd: input.reserve,
        costState: unknown ? "unknown" : "measured",
        error: null,
        provider: grokProvider,
      },
      unknown,
      overReserve,
    };
  } catch (error) {
    return {
      row: errorDraft(input, prompt, "grok", error instanceof Error ? error.message : "Grok request failed."),
      line: {
        endpoint: "aeo.grok",
        costUsd: chargeForCaught(error, grokBody).costUsd,
        estimatedCostUsd: input.reserve,
        costState: chargeForCaught(error, grokBody).costState,
        status: chargeForCaught(error, grokBody).status,
        error: error instanceof Error ? error.message : "Grok request failed.",
        provider: grokProvider,
      },
      unknown: chargeForCaught(error, grokBody).costState === "unknown",
      overReserve: false,
    };
  }
}

async function promptAioResult(
  input: { project: Project; stores: Stores; client: DataForSeoClient; checkId: string; competitors: string[]; mode: "mock" | "live"; env: NodeJS.ProcessEnv; now: Date },
  prompt: { id: string; text: string },
): Promise<{ row: AeoResultDraft; line: LedgerLine | null; unknown: boolean }> {
  const stamp = monthStamp(input.now);
  if (input.mode !== "live") {
    return {
      row: resultDraft(input, prompt, "google_aio", "mock", mockAeoRow({
        domain: input.project.primaryDomain,
        prompt: prompt.text,
        engine: "google_aio",
        monthStamp: stamp,
        competitors: input.competitors,
      })),
      line: null,
      unknown: false,
    };
  }
  if (!flagOn(input.env, "AEO_PROMPT_AIO_ENABLED")) {
    return { row: errorDraft(input, prompt, "google_aio", PROMPT_AIO_DISABLED), line: null, unknown: false };
  }
  const sentence = provenanceSentence({
    locationCode: input.project.locationCode,
    languageCode: input.project.languageCode,
    kind: "prompt_aio",
  });
  const claim = await input.stores.aeo.claimEngine(input.project.id, input.checkId, promptKey(prompt.text), "google_aio");
  if (claim !== "claimed") {
    return {
      row: errorDraft(input, prompt, "google_aio", "Another run holds this prompt. It was not bought again."),
      line:
        claim === "owned"
          ? {
              endpoint: "aeo.prompt_aio",
              costUsd: null,
              estimatedCostUsd: estimatePromptAioReservation(1),
              costState: "unknown",
              error: ALREADY_BILLED,
            }
          : null,
      unknown: claim === "owned",
    };
  }
  let raw: unknown = null;
  try {
    raw = await input.client.serpOrganic(
      {
        keyword: prompt.text,
        location_code: input.project.locationCode,
        language_code: input.project.languageCode,
        device: "desktop",
        depth: 10,
      },
      undefined,
      PROMPT_AIO_TIMEOUT_MS,
      false,
      true,
    );
    const parsed = promptAioFromSerp(raw, input.project.primaryDomain, input.competitors);
    const cost = responseCostUsd(raw);
    const unknown = cost === null;
    return {
      row: resultDraft(input, prompt, "google_aio", "live", {
        ...parsed,
        excerpt: withProvenance(parsed.excerpt, sentence),
      }),
      line: {
        endpoint: "aeo.prompt_aio",
        costUsd: cost,
        estimatedCostUsd: estimatePromptAioReservation(1),
        costState: unknown ? "unknown" : "measured",
        error: null,
      },
      unknown,
    };
  } catch (error) {
    return {
      row: errorDraft(input, prompt, "google_aio", error instanceof Error ? error.message : "Prompt-level Google AI Overview failed."),
      line: {
        endpoint: "aeo.prompt_aio",
        costUsd: chargeForCaught(error, raw).costUsd,
        estimatedCostUsd: estimatePromptAioReservation(1),
        costState: chargeForCaught(error, raw).costState,
        status: chargeForCaught(error, raw).status,
        error: error instanceof Error ? error.message : "Prompt-level Google AI Overview failed.",
      },
      unknown: chargeForCaught(error, raw).costState === "unknown",
    };
  }
}

async function vendorMentions(input: {
  project: Project;
  stores: Stores;
  client: DataForSeoClient;
  checkId: string;
  competitors: string[];
  snapshots: AeoMentionSnapshotDraft[];
  now: Date;
  clock: () => number;
  deadlineAt: number;
}): Promise<{ snapshots: AeoMentionSnapshotDraft[]; costUsd: number; error: string | null; stoppedForTime: boolean }> {
  const targets = [
    { key: "primary", domain: input.project.primaryDomain },
    ...input.competitors.map((domain) => ({ key: domain, domain })),
  ];
  const platforms = [
    ["chat_gpt", "chatgpt"],
    ["google", "google_aio"],
  ] as const;
  let costUsd = 0;
  let error: string | null = null;
  let stoppedForTime = false;
  let snapshots = input.snapshots;
  for (const [platform, engine] of platforms) {
    if (snapshots.some((row) => row.engine === engine && row.origin === "vendor")) continue;
    if (!canStartPaidCall(input.clock(), input.deadlineAt, LLM_CALL_TIMEOUT_MS)) {
      stoppedForTime = true;
      break;
    }
    const claim = await input.stores.aeo.claimEngine(input.project.id, input.checkId, `mentions:${platform}`, "llm_mentions");
    if (claim !== "claimed") {
      if (claim === "owned") {
        await recordSpend(
          input.stores,
          input.project.id,
          "aeo.llm_mentions",
          null,
          ESTIMATE_LLM_MENTIONS_USD,
          "live",
          ALREADY_BILLED,
          input.now,
          "unknown",
          { engine: "llm_mentions", prompt: `mentions:${platform}`, runId: input.checkId },
        );
      }
      continue;
    }
    let raw: unknown = null;
    try {
      raw = await input.client.llmMentions({
        platform,
        location_code: input.project.locationCode,
        language_code: input.project.languageCode,
        targets,
      });
      const normalized = normalizeLlmMentions(raw, platform, input.competitors);
      const measured = responseCostUsd(raw);
      if (measured === null) {
        await recordSpend(input.stores, input.project.id, "aeo.llm_mentions", null, ESTIMATE_LLM_MENTIONS_USD, "live", null, input.now, "unknown", {
          engine: "llm_mentions",
          prompt: `mentions:${platform}`,
          runId: input.checkId,
        });
      } else {
        costUsd = roundUsd(costUsd + measured);
        await recordSpend(input.stores, input.project.id, "aeo.llm_mentions", measured, ESTIMATE_LLM_MENTIONS_USD, "live", null, input.now, "measured", {
          engine: "llm_mentions",
          prompt: `mentions:${platform}`,
          runId: input.checkId,
        });
      }
      const measuredCount = normalized.brandMentions;
      snapshots = snapshots.map((row) =>
        row.engine === engine
          ? {
              ...row,
              origin: measuredCount === null ? "unknown" : "vendor",
              mentionCount: measuredCount ?? 0,
              competitors: normalized.competitors.map((item) => ({ domain: item.domain, mentionCount: item.mentionCount ?? 0 })),
            }
          : row,
      );
    } catch (caught) {
      error = `LLM Mentions failed: ${caught instanceof Error ? caught.message : "The mention index failed."}`;
      const failed = chargeForCaught(caught, raw);
      await recordSpend(input.stores, input.project.id, "aeo.llm_mentions", failed.costUsd, ESTIMATE_LLM_MENTIONS_USD, "live", error, input.now, failed.costState, {
        engine: "llm_mentions",
        prompt: `mentions:${platform}`,
        runId: input.checkId,
        status: failed.status,
      });
      break;
    }
  }
  return { snapshots, costUsd, error, stoppedForTime };
}

function checkNotes(built: { unknownCalls: number; overReserve: boolean }, mentionError: string | null): string | null {
  const notes = [
    mentionError,
    built.unknownCalls > 0 ? `Cost unknown for ${built.unknownCalls} calls. The check total excludes them.` : null,
    built.overReserve ? "Grok cost exceeded the reservation." : null,
  ].filter((note): note is string => Boolean(note));
  return notes.length > 0 ? notes.join(" ") : null;
}

function resultDraft(
  input: { project: Project; checkId: string },
  prompt: { id: string; text: string },
  engine: AeoEngine,
  origin: AeoResultDraft["origin"],
  row: {
    mentioned: boolean;
    citedUrl: string | null;
    citedUrls?: string[];
    rankInAnswer: number | null;
    competitorsNamed: string[];
    excerpt: string | null;
  },
): AeoResultDraft {
  return {
    projectId: input.project.id,
    checkId: input.checkId,
    promptId: prompt.id,
    prompt: prompt.text,
    engine,
    origin,
    mentioned: row.mentioned,
    citedUrl: row.citedUrl,
    citedUrls: row.citedUrls ?? (row.citedUrl ? [row.citedUrl] : []),
    rankInAnswer: row.rankInAnswer,
    competitorsNamed: row.competitorsNamed,
    excerpt: row.excerpt,
  };
}

async function recordSpend(
  stores: Stores,
  projectId: string,
  endpoint: SpendEndpoint,
  costUsd: number | null,
  estimatedCostUsd: number,
  source: "live" | "mock",
  error: string | null,
  createdAt: Date,
  costState: "measured" | "unknown",
  identity?: { engine: string; prompt: string; runId?: string; provider?: string; status?: "failed" | "aborted-after-send" | "ok" },
) {
  await stores.spend.record({
    projectId,
    endpoint,
    cacheHit: false,
    stale: false,
    budgetBlocked: false,
    costUsd,
    estimatedCostUsd,
    costState,
    source,
    error,
    status: identity?.status,
    provider: identity?.provider ?? providerForEndpoint(endpoint),
    paramsHash: identity ? hashParams({ endpoint, engine: identity.engine, prompt: identity.prompt }) : null,
    runId: identity?.runId ?? null,
    freshnessMs: claimMonthFreshnessMs(createdAt),
    createdAt,
  });
}

export async function runScheduledAeoBatch(input: {
  projects: Project[];
  stores: Stores;
  client: DataForSeoClient;
  env: NodeJS.ProcessEnv;
  now?: Date;
  force?: boolean;
  /** One deadline for every project in this request. The handler computes it from the route limit. */
  deadlineAt?: number;
  clock?: () => number;
}): Promise<{
  projects: ScheduledAeoResult[];
  ran: number;
  skipped: number;
  failed: number;
  promptCount: number;
  costUsd: number;
  durationMs: number;
}> {
  const started = Date.now();
  const clock = input.clock ?? Date.now;
  const deadlineAt = input.deadlineAt ?? aeoScheduleDeadline(clock());
  const projects: ScheduledAeoResult[] = [];
  for (const project of input.projects) {
    projects.push(
      await runProjectAeoCheck({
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
    promptCount: projects.reduce((sum, item) => sum + item.promptCount, 0),
    costUsd: roundUsd(projects.reduce((sum, item) => sum + item.costUsd, 0)),
    durationMs: Date.now() - started,
  };
}
