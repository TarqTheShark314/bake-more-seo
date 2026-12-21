import { BOUGHT_UNSAVED } from "@/lib/aeo/claim-ledger";
import { LLM_CALL_TIMEOUT_MS, claimPaidStep, promptKey, type PaidClaim } from "@/lib/aeo/call-window";
import { evaluateBudget } from "@/lib/cost/money";

const TASK_USD = 0.1;
const ROW_USD = 0.001;

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function finite(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function text(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function readCost(raw: unknown): { costUsd: number | null; result: Record<string, unknown> } {
  if (!isRecord(raw)) throw new Error("Vendor returned an unreadable payload.");
  if (raw.status_code !== 20000) throw new Error(typeof raw.status_message === "string" ? raw.status_message : "Vendor request failed.");
  const task = Array.isArray(raw.tasks) ? raw.tasks[0] : null;
  if (!isRecord(task) || task.status_code !== 20000) {
    throw new Error(isRecord(task) && typeof task.status_message === "string" ? task.status_message : "Vendor task failed.");
  }
  const result = Array.isArray(task.result) ? task.result[0] : null;
  return { costUsd: finite(raw.cost) ?? finite(task.cost), result: isRecord(result) ? result : {} };
}

export const AEO_PROMPT_RESEARCH_FLAG = "AEO_PROMPT_RESEARCH_ENABLED";
export const PROMPT_RESEARCH_LIMIT = 10;

export type PromptResearchRow = {
  question: string;
  platform: string | null;
  aiSearchVolume: number | null;
  sources: string[];
};

export type PromptResearchPlan =
  | { status: "off"; reason: string; estimateUsd: 0 }
  | { status: "skipped"; reason: string; estimateUsd: 0 }
  | { status: "ready"; seeds: string[]; estimateUsd: number; platform: "google" };

export function planPromptResearch(input: { enabled: boolean; seeds: readonly string[] }): PromptResearchPlan {
  if (!input.enabled) {
    return { status: "off", reason: "Prompt research is off. No LLM Mentions search was sent. Ideas below are local templates from seed keywords.", estimateUsd: 0 };
  }
  const seeds = [...new Set(input.seeds.map((seed) => seed.trim()).filter(Boolean))].slice(0, 5);
  if (seeds.length === 0) {
    return { status: "skipped", reason: "No seed keywords are saved. Live prompt research was not requested, and the domain name was not used.", estimateUsd: 0 };
  }
  return { status: "ready", seeds, estimateUsd: round((TASK_USD + PROMPT_RESEARCH_LIMIT * ROW_USD) * seeds.length), platform: "google" };
}

export function promptResearchBody(input: { seed: string; locationCode: number; languageCode: string }) {
  return {
    target: [{ keyword: input.seed, search_filter: "include", search_scope: ["question"], match_type: "word_match" }],
    platform: "google",
    location_code: input.locationCode,
    language_code: input.languageCode,
    limit: PROMPT_RESEARCH_LIMIT,
  };
}

export function normalizePromptResearch(raw: unknown): { costUsd: number | null; rows: PromptResearchRow[] } {
  const { costUsd, result } = readCost(raw);
  const items = Array.isArray(result.items) ? result.items.filter(isRecord) : [];
  const rows: PromptResearchRow[] = [];
  for (const item of items) {
    const question = text(item.question);
    if (!question) continue;
    const sources = Array.isArray(item.sources)
      ? item.sources.flatMap((source) => (isRecord(source) && typeof source.domain === "string" ? [source.domain] : []))
      : [];
    rows.push({
      question,
      platform: text(item.platform),
      aiSearchVolume: finite(item.ai_search_volume),
      sources,
    });
  }
  if (items.length > 0 && rows.length === 0) return { costUsd, rows: [] };
  return { costUsd, rows };
}

function round(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000;
}

export function promptResearchEstimate(seeds: number): number {
  return round(Math.max(0, seeds) * (TASK_USD + PROMPT_RESEARCH_LIMIT * ROW_USD));
}

export async function collectPromptResearch(input: {
  enabled: boolean;
  seeds: readonly string[];
  locationCode: number;
  languageCode: string;
  monthSpendUsd: number;
  monthlyBudgetUsd: number | null;
  live: boolean;
  search: (body: ReturnType<typeof promptResearchBody>) => Promise<unknown>;
  purchase?: {
    now: () => number;
    deadlineAt: number;
    saved: (seed: string) => boolean;
    recall?: (seed: string) => PromptResearchRow[] | null;
    claim: (seed: string) => Promise<PaidClaim>;
    save: (seed: string, costUsd: number | null, estimateUsd: number, error: string | null, rows: PromptResearchRow[]) => Promise<void>;
    held?: (seed: string, estimateUsd: number) => Promise<void>;
  };
}): Promise<{
  status: "off" | "skipped" | "ok" | "error" | "partial" | "blocked";
  reason: string;
  rows: PromptResearchRow[];
  costUsd: number | null;
  costState: "known" | "unknown" | "none" | "reserved";
  chargeUsd: number | null;
  calls: number;
  ledgerSettled: boolean;
}> {
  const plan = planPromptResearch({ enabled: input.enabled, seeds: input.seeds });
  if (plan.status !== "ready") {
    return { status: plan.status, reason: plan.reason, rows: [], costUsd: null, costState: "none", chargeUsd: null, calls: 0, ledgerSettled: false };
  }
  const rows: PromptResearchRow[] = [];
  const costs: Array<number | null> = [];
  let spent = input.monthSpendUsd;
  let boughtUnsaved = false;
  for (const seed of plan.seeds) {
    const estimate = TASK_USD + PROMPT_RESEARCH_LIMIT * ROW_USD;
    if (input.live) {
      const decision = evaluateBudget({ monthlyBudgetUsd: input.monthlyBudgetUsd, monthSpendUsd: spent, estimateUsd: estimate });
      if (!decision.ok) {
        return {
          status: rows.length > 0 ? "partial" : "blocked",
          reason: decision.reason,
          rows,
          costUsd: rows.length > 0 ? costs.reduce<number>((sum, cost) => sum + (cost ?? estimate), 0) : null,
          costState: rows.length > 0 ? "reserved" : "none",
          chargeUsd: rows.length > 0 ? costs.reduce<number>((sum, cost) => sum + (cost ?? estimate), 0) : 0,
          calls: costs.length,
          ledgerSettled: Boolean(input.purchase),
        };
      }
    }
    const step = input.purchase
      ? await claimPaidStep({
          now: input.purchase.now(),
          deadlineAt: input.purchase.deadlineAt,
          fullTimeoutMs: LLM_CALL_TIMEOUT_MS,
          alreadySaved: input.purchase.saved(promptKey(seed)),
          claim: () => input.purchase!.claim(promptKey(seed)),
        })
      : "buy";
    if (step === "saved") {
      rows.push(...(input.purchase?.recall?.(promptKey(seed)) ?? []));
      continue;
    }
    if (step === "owned") {
      boughtUnsaved = true;
      await input.purchase?.held?.(promptKey(seed), estimate);
      continue;
    }
    if (step !== "buy") continue;
    try {
      const normalized = normalizePromptResearch(await input.search(promptResearchBody({ seed, locationCode: input.locationCode, languageCode: input.languageCode })));
      rows.push(...normalized.rows);
      costs.push(normalized.costUsd);
      if (input.live) spent = round(spent + (normalized.costUsd ?? estimate));
      await input.purchase?.save(promptKey(seed), normalized.costUsd, estimate, null, normalized.rows);
    } catch (error) {
      costs.push(estimate);
      if (input.live) spent = round(spent + estimate);
      await input.purchase?.save(promptKey(seed), null, estimate, error instanceof Error ? error.message : "Prompt research failed.", []);
    }
  }
  const missing = input.live && costs.some((cost) => cost === null);
  const knownSum = costs.every((cost) => cost !== null) ? round(costs.reduce<number>((sum, cost) => sum + (cost ?? 0), 0)) : null;
  return {
    status: rows.length === 0 ? "error" : "ok",
    reason: rows.length === 0
      ? boughtUnsaved
        ? BOUGHT_UNSAVED
        : "The mention index returned no questions. That is not zero questions found by another platform."
      : "Questions are from Google in the mention index. ChatGPT was not queried on this call, so its question count is unknown.",
    rows,
    costUsd: missing ? null : knownSum,
    costState: costs.length === 0 ? "none" : missing ? "reserved" : "known",
    chargeUsd: input.purchase ? null : missing ? promptResearchEstimate(costs.length) : knownSum,
    calls: costs.length,
    ledgerSettled: Boolean(input.purchase),
  };
}
