"use server";

import { requireUser } from "@/lib/auth/guard";
import { revalidatePath } from "next/cache";
import { aeoScheduleDeadline } from "@/lib/aeo/call-window";
import { BOUGHT_UNSAVED, claimLedgerKeys, noteStaleClaimOnce, savedSurfaceAnswers, STALE_CLAIM_NOTE } from "@/lib/aeo/claim-ledger";
import { AEO_PROMPT_RESEARCH_FLAG, collectPromptResearch, planPromptResearch, type PromptResearchRow } from "@/lib/aeo/prompt-research";
import { collectAeoSurfaces, estimateSurfaceRun } from "@/lib/aeo/surfaces";
import { AeoPromptError, parseAeoPrompts } from "@/lib/aeo/prompts";
import { aeoSetupBlock } from "@/lib/projects/setup";
import { foreignClientPrimaries, leakedClientTargets } from "@/lib/research/tenant";
import { runProjectAeoCheck } from "@/lib/aeo/run";
import { hashParams } from "@/lib/cache/key";
import { etMonthStart, type SpendEndpoint } from "@/lib/cache/ttl";
import { claimMonthFreshnessMs, providerForEndpoint, unsavedLedgerSettlement } from "@/lib/cost/ledger";
import { budgetSourceFor } from "@/lib/research/service";
import type { AeoIntent, AeoPromptDraft } from "@/lib/store/types";
import { getRuntime, isUuid } from "@/server/runtime";

export type AeoFormState = { error: string | null; message: string | null };

export async function saveAeoPromptsAction(_prev: AeoFormState, formData: FormData): Promise<AeoFormState> {
  await requireUser();
  const projectId = String(formData.get("projectId") ?? "");
  if (!isUuid(projectId)) return { error: "Project not found.", message: null };
  const runtime = getRuntime();
  const project = await runtime.stores.projects.get(projectId);
  if (!project) return { error: "Project not found.", message: null };

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(String(formData.get("prompts") ?? ""));
  } catch {
    return { error: "Prompt list could not be read.", message: null };
  }
  if (!Array.isArray(parsedJson)) return { error: "Prompt list could not be read.", message: null };

  const drafts: AeoPromptDraft[] = parsedJson.map((row) => {
    const record = row && typeof row === "object" ? (row as Record<string, unknown>) : {};
    const intentRaw = typeof record.intent === "string" ? record.intent.trim() : "";
    return {
      text: typeof record.text === "string" ? record.text : "",
      intent: intentRaw === "" ? null : (intentRaw as AeoIntent),
      active: record.active === true,
    };
  });

  try {
    const prompts = parseAeoPrompts(drafts);
    await runtime.stores.aeo.replacePrompts(projectId, prompts);
  } catch (error) {
    if (error instanceof AeoPromptError) return { error: error.message, message: null };
    throw error;
  }

  revalidatePath(`/projects/${projectId}/aeo`);
  const count = drafts.length;
  return { error: null, message: `Saved ${count} prompt${count === 1 ? "" : "s"}.` };
}

export async function runAeoCheckAction(projectId: string): Promise<{ ok: true; message: string } | { ok: false; error: string }> {
  await requireUser();
  if (!isUuid(projectId)) return { ok: false, error: "Project not found." };
  const runtime = getRuntime();
  const project = await runtime.stores.projects.get(projectId);
  if (!project) return { ok: false, error: "Project not found." };
  const blocked = aeoSetupBlock(project);
  if (blocked) return { ok: false, error: blocked };
  const savedPrompts = await runtime.stores.aeo.listPrompts(project.id);
  if (!savedPrompts.some((row) => row.active)) {
    return { ok: false, error: "Add at least one prompt before running a check." };
  }
  const result = await runProjectAeoCheck({
    project,
    stores: runtime.stores,
    client: runtime.client,
    env: process.env,
    force: false,
  });
  revalidatePath(`/projects/${projectId}`);
  revalidatePath(`/projects/${projectId}/aeo`);
  if (result.status === "failed") return { ok: false, error: result.error ?? "AEO check failed." };
  if (result.status === "skipped" && result.error) return { ok: false, error: result.error };
  if (result.status === "skipped" && result.promptCount === 0) {
    return { ok: false, error: "Add an active prompt before running a monthly check." };
  }
  if (result.status === "skipped") {
    return {
      ok: false,
      error: "A monthly check already finished within 30 days. This run was skipped, and the results table was left unchanged.",
    };
  }
  return { ok: true, message: "Monthly check finished." };
}

function surfaceLedger(endpoint: SpendEndpoint, engine: string, key: string, createdAt: Date) {
  return {
    provider: providerForEndpoint(endpoint),
    paramsHash: hashParams({ endpoint, engine, key }),
    freshnessMs: claimMonthFreshnessMs(createdAt),
  };
}

function mayHaveBeenBilled(error: string | null): boolean {
  if (!error) return false;
  const text = error.toLowerCase();
  return text.includes("aborted after send") || error === STALE_CLAIM_NOTE || error === BOUGHT_UNSAVED;
}

function actionLedger(costUsd: number | null, estimateUsd: number, error: string | null): {
  costUsd: number | null;
  costState: "measured" | "unknown";
  status?: "failed" | "ok" | "aborted-after-send";
  estimatedCostUsd: number;
} {
  if (mayHaveBeenBilled(error)) return { costUsd: null, costState: "unknown", status: "aborted-after-send", estimatedCostUsd: estimateUsd };
  if (error) return { costUsd: 0, costState: "measured", status: "failed", estimatedCostUsd: estimateUsd };
  if (costUsd === null) return { costUsd: null, costState: "unknown", estimatedCostUsd: estimateUsd };
  return { costUsd, costState: "measured", status: "ok", estimatedCostUsd: estimateUsd };
}

const SURFACE_ENDPOINT = {
  ai_mode: "aeo.ai_mode",
  keyword_volume: "aeo.ai_keyword_volume",
  visibility: "aeo.visibility",
  mention_index: "aeo.mention_index",
} as const;

export async function runAeoSurfacesAction(
  projectId: string,
  domain?: string,
): Promise<{ ok: true; message: string } | { ok: false; error: string }> {
  await requireUser();
  if (!isUuid(projectId)) return { ok: false, error: "Project not found." };
  const runtime = getRuntime();
  const project = await runtime.stores.projects.get(projectId);
  if (!project) return { ok: false, error: "Project not found." };
  const blocked = aeoSetupBlock(project);
  if (blocked) return { ok: false, error: blocked };
  if (domain) {
    const projects = await runtime.stores.projects.list();
    if (leakedClientTargets([domain], foreignClientPrimaries(projects, project.id)).length > 0) {
      return { ok: false, error: "That domain is another client's primary domain." };
    }
  }
  const now = new Date();
  const monthStart = etMonthStart(now);
  const live = runtime.config.mode === "live";
  const surfaceKinds = ["ai_mode", "keyword_volume", "visibility", "mention_index"] as const;
  const [prompts, monthSpendUsd, priorRuns] = await Promise.all([
    runtime.stores.aeo.listPrompts(project.id),
    runtime.stores.spend.monthSpend(project.id, monthStart, budgetSourceFor(process.env)),
    runtime.stores.aeo.listSurfaceRunsSince(project.id, monthStart, surfaceKinds),
  ]);
  const surfaceEstimate = live ? estimateSurfaceRun({ env: process.env, prompts, keywords: project.seedKeywords, platforms: 1 }) : 0;
  let surfaceHold: string | null = null;
  if (live && surfaceEstimate > 0) {
    const hold = await runtime.stores.spend.reserve({
      monthlyBudgetUsd: project.monthlyApiBudgetUsd,
      monthStart,
      entry: {
        projectId: project.id,
        endpoint: "aeo.ai_mode",
        cacheHit: false,
        stale: false,
        budgetBlocked: false,
        costUsd: surfaceEstimate,
        estimatedCostUsd: surfaceEstimate,
        costState: "reserved",
        source: "live",
        error: null,
        createdAt: now,
      },
    });
    if (!hold.ok) return { ok: false, error: hold.reason };
    surfaceHold = hold.id;
  }
  let ledgerWriteFailed = false;
  const writeSpend: typeof runtime.stores.spend.record = async (entry) => {
    try {
      return await runtime.stores.spend.record(entry);
    } catch (error) {
      ledgerWriteFailed = true;
      throw error;
    }
  };
  if (live) await runtime.stores.aeo.releaseSurfaceClaimsBefore(project.id, monthStart);
  const ledgered = claimLedgerKeys(priorRuns);
  const answers = savedSurfaceAnswers(priorRuns);
  const saved = answers.saved;
  const stored = answers.stored;
  const deadlineAt = aeoScheduleDeadline(now.getTime());
  let drafts;
  try {
  drafts = await collectAeoSurfaces({
    env: process.env,
    config: runtime.config,
    project,
    prompts,
    monthSpendUsd,
    client: runtime.client,
    domain,
    purchase: live
      ? {
          now: () => Date.now(),
          deadlineAt,
          saved: (engine, key) => saved.has(`${engine}|${key}`),
          recall: (engine, key) => stored.get(`${engine}|${key}`),
          claim: (engine, key) => runtime.stores.aeo.claimEngine(project.id, null, key, engine),
          held: async (engine, key, estimateUsd) => {
            const kind = engine === "google_ai_mode" ? "ai_mode" : engine === "keyword_volume" || engine === "visibility" || engine === "mention_index" ? engine : "ai_mode";
            await noteStaleClaimOnce({
              noted: ledgered,
              engine,
              prompt: key,
              write: async () => {
                const at = new Date();
                await runtime.stores.aeo.insertSurfaceRuns(project.id, [
                  {
                    projectId: project.id,
                    kind,
                    status: "error",
                    mode: "live",
                    target: key,
                    costUsd: null,
                    costState: "unknown",
                    summary: { claimLedger: true, engine, prompt: key },
                    error: STALE_CLAIM_NOTE,
                    createdAt: at,
                  },
                ]);
                await writeSpend({
                  projectId: project.id,
                  endpoint: SURFACE_ENDPOINT[kind],
                  cacheHit: false,
                  stale: false,
                  budgetBlocked: false,
                  source: "live",
                  error: STALE_CLAIM_NOTE,
                  createdAt: at,
                  ...actionLedger(null, estimateUsd, STALE_CLAIM_NOTE),
                  ...surfaceLedger(SURFACE_ENDPOINT[kind], engine, key, at),
                });
              },
            });
          },
          save: async (row) => {
            const at = new Date();
            await runtime.stores.aeo.insertSurfaceRuns(project.id, [
              {
                projectId: project.id,
                kind: row.kind,
                status: row.error ? "error" : "ok",
                mode: "live",
                target: row.key,
                costUsd: row.costUsd,
                costState: row.costState,
                summary: {
                  ...(row.result && typeof row.result === "object" ? (row.result as Record<string, unknown>) : {}),
                  engine: row.engine,
                  prompt: row.key,
                  result: row.result ?? null,
                  prompts: row.kind === "ai_mode" && row.result ? [row.result] : undefined,
                },
                error: row.error,
                createdAt: at,
              },
            ]);
            await writeSpend({
              projectId: project.id,
              endpoint: SURFACE_ENDPOINT[row.kind],
              cacheHit: false,
              stale: false,
              budgetBlocked: false,
              source: "live",
              error: row.error,
              createdAt: at,
              ...actionLedger(row.costUsd, row.estimatedCostUsd, row.error),
              ...surfaceLedger(SURFACE_ENDPOINT[row.kind], row.engine, row.key, at),
            });
            const key = `${row.engine}|${row.key}`;
            saved.add(key);
            if (row.result !== undefined && row.result !== null) stored.set(key, row.result);
          },
        }
      : undefined,
  });
  await runtime.stores.aeo.insertSurfaceRuns(
    project.id,
    drafts.map((draft) => ({ ...draft, projectId: project.id, createdAt: new Date() })),
  );
  for (const draft of drafts) {
    if (!draft.charge || draft.mode === "off") continue;
    await writeSpend({
      projectId: project.id,
      endpoint: SURFACE_ENDPOINT[draft.kind],
      cacheHit: false,
      stale: false,
      budgetBlocked: draft.charge.budgetBlocked,
      source: draft.mode === "live" ? "live" : "mock",
      error: draft.charge.error,
      createdAt: now,
      ...actionLedger(draft.charge.costUsd, draft.charge.estimatedCostUsd, draft.charge.error),
    });
  }
  revalidatePath(`/projects/${projectId}/aeo`);
  return { ok: true, message: "AI search surfaces finished. Flags that are off did not call a provider." };
  } finally {
    if (surfaceHold && ledgerWriteFailed) {
      await runtime.stores.spend.settle(surfaceHold, unsavedLedgerSettlement(hashParams({ kind: "aeo-surfaces", projectId: project.id, at: now.toISOString() }), null)).catch(() => undefined);
    } else if (surfaceHold) {
      await runtime.stores.spend.release(surfaceHold);
    }
  }
}

export type PromptResearchActionResult =
  | { ok: true; status: string; reason: string; rows: PromptResearchRow[]; costLabel: string }
  | { ok: false; error: string };

export async function runPromptResearchAction(projectId: string): Promise<PromptResearchActionResult> {
  await requireUser();
  if (!isUuid(projectId)) return { ok: false, error: "Project not found." };
  const runtime = getRuntime();
  const project = await runtime.stores.projects.get(projectId);
  if (!project) return { ok: false, error: "Project not found." };
  const now = new Date();
  const monthStart = etMonthStart(now);
  const live = runtime.config.mode === "live";
  if (live) await runtime.stores.aeo.releaseSurfaceClaimsBefore(project.id, monthStart);
  const priorResearch = live ? await runtime.stores.aeo.listSurfaceRunsSince(project.id, monthStart, ["prompt_research"]) : [];
  const researchLedger = claimLedgerKeys(priorResearch);
  const research = new Map<string, PromptResearchRow[]>();
  for (const run of priorResearch) {
    if (run.kind !== "prompt_research" || run.createdAt < monthStart || !run.summary || typeof run.summary !== "object") continue;
    const summary = run.summary as { seed?: unknown; rows?: unknown };
    if (typeof summary.seed !== "string" || !Array.isArray(summary.rows)) continue;
    research.set(summary.seed, summary.rows.filter((row): row is PromptResearchRow => Boolean(row) && typeof row === "object" && typeof (row as PromptResearchRow).question === "string"));
  }
  const researchPlan = planPromptResearch({ enabled: process.env[AEO_PROMPT_RESEARCH_FLAG] === "1", seeds: project.seedKeywords });
  const researchSpend = await runtime.stores.spend.monthSpend(project.id, monthStart, budgetSourceFor(process.env));
  let researchHold: string | null = null;
  if (live && researchPlan.estimateUsd > 0) {
    const hold = await runtime.stores.spend.reserve({
      monthlyBudgetUsd: project.monthlyApiBudgetUsd,
      monthStart,
      entry: {
        projectId: project.id,
        endpoint: "aeo.prompt_research",
        cacheHit: false,
        stale: false,
        budgetBlocked: false,
        costUsd: researchPlan.estimateUsd,
        estimatedCostUsd: researchPlan.estimateUsd,
        costState: "reserved",
        source: "live",
        error: null,
        createdAt: now,
      },
    });
    if (!hold.ok) return { ok: false, error: hold.reason };
    researchHold = hold.id;
  }
  let ledgerWriteFailed = false;
  const writeSpend: typeof runtime.stores.spend.record = async (entry) => {
    try {
      return await runtime.stores.spend.record(entry);
    } catch (error) {
      ledgerWriteFailed = true;
      throw error;
    }
  };
  let result;
  try {
  result = await collectPromptResearch({
    enabled: process.env[AEO_PROMPT_RESEARCH_FLAG] === "1",
    seeds: project.seedKeywords,
    locationCode: project.locationCode,
    languageCode: project.languageCode,
    monthSpendUsd: researchSpend,
    monthlyBudgetUsd: project.monthlyApiBudgetUsd,
    live,
    search: (body) => runtime.client.searchMentions(body),
    purchase: live
      ? {
          now: () => Date.now(),
          deadlineAt: aeoScheduleDeadline(now.getTime()),
          saved: (seed) => research.has(seed),
          recall: (seed) => research.get(seed) ?? null,
          claim: (seed) => runtime.stores.aeo.claimEngine(project.id, null, seed, "prompt_research"),
          held: async (seed, estimateUsd) => {
            await noteStaleClaimOnce({
              noted: researchLedger,
              engine: "prompt_research",
              prompt: seed,
              write: async () => {
                const at = new Date();
                await runtime.stores.aeo.insertSurfaceRuns(project.id, [
                  {
                    projectId: project.id,
                    kind: "prompt_research",
                    status: "error",
                    mode: "live",
                    target: seed,
                    costUsd: null,
                    costState: "unknown",
                    summary: { claimLedger: true, engine: "prompt_research", prompt: seed },
                    error: STALE_CLAIM_NOTE,
                    createdAt: at,
                  },
                ]);
                await writeSpend({
                  projectId: project.id,
                  endpoint: "aeo.prompt_research",
                  cacheHit: false,
                  stale: false,
                  budgetBlocked: false,
                  source: "live",
                  error: STALE_CLAIM_NOTE,
                  createdAt: at,
                  ...actionLedger(null, estimateUsd, STALE_CLAIM_NOTE),
                  ...surfaceLedger("aeo.prompt_research", "prompt_research", seed, at),
                });
              },
            });
          },
          save: async (seed, costUsd, estimateUsd, error, rows) => {
            const at = new Date();
            await runtime.stores.aeo.insertSurfaceRuns(project.id, [
              {
                projectId: project.id,
                kind: "prompt_research",
                status: error ? "error" : "ok",
                mode: "live",
                target: seed,
                costUsd,
                costState: error || costUsd === null ? "unknown" : "known",
                summary: { seed, rows },
                error,
                createdAt: at,
              },
            ]);
            await writeSpend({
              projectId: project.id,
              endpoint: "aeo.prompt_research",
              cacheHit: false,
              stale: false,
              budgetBlocked: false,
              source: "live",
              error,
              createdAt: at,
              ...actionLedger(costUsd, estimateUsd, error),
              ...surfaceLedger("aeo.prompt_research", "prompt_research", seed, at),
            });
            research.set(seed, rows);
          },
        }
      : undefined,
  });
  if (!result.ledgerSettled && result.calls > 0 && result.chargeUsd !== null) {
    await writeSpend({
      projectId: project.id,
      endpoint: "aeo.prompt_research",
      cacheHit: false,
      stale: false,
      budgetBlocked: result.status === "blocked",
      source: live ? "live" : "mock",
      error: result.status === "blocked" ? result.reason : null,
      createdAt: now,
      ...actionLedger(result.chargeUsd, result.chargeUsd, result.status === "blocked" ? result.reason : null),
    });
  }
  const costLabel =
    result.costState === "none"
      ? "No charge"
      : result.costState === "reserved"
        ? "Reserved estimate. The provider did not send a cost."
        : result.costState === "unknown" || result.costUsd === null
          ? "Unknown"
          : live
            ? `$${result.costUsd.toFixed(4)}`
            : `$${result.costUsd.toFixed(4)} fixture`;
  return { ok: true, status: result.status, reason: result.reason, rows: result.rows, costLabel };
  } finally {
    if (researchHold && ledgerWriteFailed) {
      await runtime.stores.spend.settle(researchHold, unsavedLedgerSettlement(hashParams({ kind: "aeo-prompt-research", projectId: project.id, at: now.toISOString() }), null)).catch(() => undefined);
    } else if (researchHold) {
      await runtime.stores.spend.release(researchHold);
    }
  }
}
