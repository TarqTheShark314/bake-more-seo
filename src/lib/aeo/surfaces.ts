import { normalizeAiMode, type AiModePromptResult } from "@/lib/aeo/ai-mode";
import { BOUGHT_UNSAVED } from "@/lib/aeo/claim-ledger";
import { AEO_STOPPED_FOR_TIME, LLM_CALL_TIMEOUT_MS, claimPaidStep, promptKey, type PaidClaim } from "@/lib/aeo/call-window";
import { AEO_AI_MODE_FLAG, AEO_KEYWORD_VOLUME_FLAG, AEO_MENTION_INDEX_FLAG, AEO_VISIBILITY_FLAG, flagOn } from "@/lib/aeo/flags";
import { normalizeAiKeywordVolume } from "@/lib/aeo/keyword-volume";
import { extraMentionPlatforms, MENTION_INDEX_CATALOG, platformCounts, type MentionIndexPlatform } from "@/lib/aeo/platforms";
import { estimateAiKeywordVolume, estimateAiMode, estimateLlmMentions } from "@/lib/aeo/pricing";
import { normalizeVisibility } from "@/lib/aeo/visibility";
import { isRecord, readVendorTask } from "@/lib/aeo/vendor";
import type { DataForSeoConfig } from "@/lib/dataforseo/config";
import { evaluateBudget } from "@/lib/cost/money";

export type SurfaceKind = "ai_mode" | "keyword_volume" | "visibility" | "mention_index";
export type SurfaceStatus = "off" | "ok" | "error" | "partial" | "unsupported" | "blocked";
export type CostState = "known" | "unknown" | "none" | "reserved";

export type SurfaceCharge = {
  costUsd: number;
  estimatedCostUsd: number;
  budgetBlocked: boolean;
  error: string | null;
};

export type SurfaceDraft = {
  kind: SurfaceKind;
  status: SurfaceStatus;
  mode: "mock" | "live" | "off";
  target: string;
  costUsd: number | null;
  costState: CostState;
  summary: unknown;
  error: string | null;
  /** Null when no ledger row should be written. A reserved charge uses the estimate and is not a measured provider cost. */
  charge: SurfaceCharge | null;
};

export type SurfaceCaller = {
  googleAiMode(task: { keyword: string; location_code: number; language_code: string }, mockCtx?: { domain: string }): Promise<unknown>;
  aiKeywordVolume(task: { keywords: string[]; location_code: number; language_code: string }): Promise<unknown>;
  visibilityOverview(task: { domain: string; location_code: number; language_code: string }): Promise<unknown>;
  llmMentions(task: {
    platform: string;
    location_code: number;
    language_code: string;
    targets: Array<{ key: string; domain: string }>;
  }): Promise<unknown>;
};

export type SurfaceProject = {
  primaryDomain: string;
  seedKeywords: string[];
  locationCode: number;
  languageCode: string;
  monthlyApiBudgetUsd: number | null;
};

const MAX_PROMPTS = 40;
const SURFACE_HTTP_TIMEOUT_MS = 60_000;
const ALREADY_SAVED = "Already saved this month. This prompt was not bought again.";
const HELD = "Another run holds this prompt. It was not bought again.";

export type SurfacePurchase = {
  now: () => number;
  deadlineAt: number;
  saved: (engine: string, key: string) => boolean;
  /** Full result stored for this prompt earlier this month. */
  recall?: (engine: string, key: string) => unknown;
  claim: (engine: string, key: string) => Promise<PaidClaim>;
  save: (row: {
    kind: SurfaceKind;
    engine: string;
    key: string;
    costUsd: number | null;
    estimatedCostUsd: number;
    costState: CostState;
    error: string | null;
    result?: unknown;
  }) => Promise<void>;
  held?: (engine: string, key: string, estimateUsd: number) => Promise<void>;
};

async function beginPaid(
  purchase: SurfacePurchase | undefined,
  engine: string,
  key: string,
  timeoutMs: number,
  estimateUsd: number,
): Promise<{ buy: true } | { buy: false; reason: string }> {
  if (!purchase) return { buy: true };
  const step = await claimPaidStep({
    now: purchase.now(),
    deadlineAt: purchase.deadlineAt,
    fullTimeoutMs: timeoutMs,
    alreadySaved: purchase.saved(engine, key),
    claim: () => purchase.claim(engine, key),
  });
  if (step === "buy") return { buy: true };
  if (step === "owned") {
    await purchase.held?.(engine, key, estimateUsd);
    return { buy: false, reason: BOUGHT_UNSAVED };
  }
  if (step === "saved") return { buy: false, reason: ALREADY_SAVED };
  if (step === "time") return { buy: false, reason: AEO_STOPPED_FOR_TIME };
  return { buy: false, reason: HELD };
}

function asAiModePrompt(value: unknown): AiModePromptResult | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Partial<AiModePromptResult>;
  if (typeof row.prompt !== "string" || (row.answer !== "present" && row.answer !== "none" && row.answer !== "error" && row.answer !== "not_checked")) return null;
  return {
    prompt: row.prompt,
    answer: row.answer,
    mentioned: typeof row.mentioned === "boolean" ? row.mentioned : null,
    citedUrl: typeof row.citedUrl === "string" ? row.citedUrl : null,
    rankInAnswer: typeof row.rankInAnswer === "number" ? row.rankInAnswer : null,
    excerpt: typeof row.excerpt === "string" ? row.excerpt : null,
    references: Array.isArray(row.references) ? row.references : [],
    reason: typeof row.reason === "string" ? row.reason : null,
  };
}

function off(kind: SurfaceKind, target: string, summary: unknown, error: string): SurfaceDraft {
  return { kind, status: "off", mode: "off", target, costUsd: null, costState: "none", summary, error, charge: null };
}

function failed(kind: SurfaceKind, mode: "mock" | "live", target: string, error: string, summary: unknown = {}): SurfaceDraft {
  return { kind, status: "error", mode, target, costUsd: null, costState: "none", summary, error, charge: null };
}

function blocked(kind: SurfaceKind, target: string, estimate: number, reason: string): SurfaceDraft {
  return {
    kind,
    status: "blocked",
    mode: "live",
    target,
    costUsd: null,
    costState: "none",
    summary: {},
    error: reason,
    charge: { costUsd: 0, estimatedCostUsd: estimate, budgetBlocked: true, error: reason },
  };
}

function priceOf(costUsd: number | null, estimate: number, live: boolean): { costUsd: number | null; costState: CostState; chargeCost: number } {
  if (!live) return { costUsd: 0, costState: "known", chargeCost: 0 };
  if (costUsd === null) return { costUsd: null, costState: "reserved", chargeCost: estimate };
  return { costUsd, costState: "known", chargeCost: costUsd };
}

function hostnameOf(value: string): string | null {
  const trimmed = value.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "").replace(/\.$/, "");
  const host = trimmed.startsWith("www.") ? trimmed.slice(4) : trimmed;
  if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/.test(host)) return null;
  return host;
}

/** Ceiling for one surface pass. Used to hold budget before any provider call. */
export function estimateSurfaceRun(input: {
  env: Record<string, string | undefined>;
  prompts: Array<{ text: string; active: boolean }>;
  keywords: readonly string[];
  platforms: number;
}): number {
  const prompts = input.prompts.filter((row) => row.active && row.text.trim()).slice(0, MAX_PROMPTS).length;
  let total = 0;
  if (flagOn(input.env, AEO_AI_MODE_FLAG)) total += estimateAiMode(prompts);
  if (flagOn(input.env, AEO_KEYWORD_VOLUME_FLAG) && input.keywords.length > 0) total += estimateAiKeywordVolume(input.keywords.length);
  if (flagOn(input.env, AEO_VISIBILITY_FLAG)) total += estimateLlmMentions(1);
  if (flagOn(input.env, AEO_MENTION_INDEX_FLAG)) total += estimateLlmMentions(Math.max(1, input.platforms));
  return Math.round(total * 1_000_000) / 1_000_000;
}

export async function collectAeoSurfaces(input: {
  env: Record<string, string | undefined>;
  config: DataForSeoConfig;
  project: SurfaceProject;
  prompts: Array<{ text: string; active: boolean }>;
  monthSpendUsd: number;
  client: SurfaceCaller;
  catalog?: readonly MentionIndexPlatform[];
  domain?: string;
  purchase?: SurfacePurchase;
}): Promise<SurfaceDraft[]> {
  let spent = input.monthSpendUsd;
  const live = input.config.mode === "live";
  const mode: "mock" | "live" = live ? "live" : "mock";
  const guard = (estimate: number) => {
    if (!live) return null;
    const decision = evaluateBudget({
      monthlyBudgetUsd: input.project.monthlyApiBudgetUsd,
      monthSpendUsd: spent,
      estimateUsd: estimate,
    });
    return decision.ok ? null : decision.reason;
  };
  const noteSpend = (amount: number) => {
    if (live) spent = Math.round((spent + amount) * 1_000_000) / 1_000_000;
  };

  const aiMode = await collectAiMode(input, mode, guard, noteSpend);
  const volume = await collectKeywordVolume(input, mode, guard, noteSpend);
  const visibility = await collectVisibility(input, mode, guard, noteSpend);
  const mentions = await collectMentionIndex(input, mode, guard, noteSpend);
  return [aiMode, volume, visibility, mentions];
}

async function collectAiMode(
  input: Parameters<typeof collectAeoSurfaces>[0],
  mode: "mock" | "live",
  guard: (estimate: number) => string | null,
  noteSpend: (amount: number) => void,
): Promise<SurfaceDraft> {
  if (!flagOn(input.env, AEO_AI_MODE_FLAG)) {
    return off("ai_mode", input.project.primaryDomain, { engine: "google_ai_mode", separateFrom: "google_aio" }, "AI Mode tracking is off. No Google AI Mode request was sent.");
  }
  if (input.config.mode === "misconfigured") return failed("ai_mode", "live", input.project.primaryDomain, input.config.message);
  const prompts = input.prompts.filter((row) => row.active && row.text.trim()).slice(0, MAX_PROMPTS);
  if (prompts.length === 0) {
    return failed("ai_mode", mode, input.project.primaryDomain, "No active prompts are saved. AI Mode was not requested.");
  }
  const rows: AiModePromptResult[] = [];
  const costs: Array<number | null> = [];
  let calls = 0;
  for (const prompt of prompts) {
    const estimate = estimateAiMode(1);
    const reason = guard(estimate);
    const key = promptKey(prompt.text);
    const gate = reason ? { buy: false as const, reason } : await beginPaid(input.purchase, "google_ai_mode", key, SURFACE_HTTP_TIMEOUT_MS, estimate);
    if (!gate.buy) {
      const recalled = gate.reason === ALREADY_SAVED ? asAiModePrompt(input.purchase?.recall?.("google_ai_mode", key)) : null;
      rows.push(
        recalled ?? {
          prompt: prompt.text,
          answer: "not_checked",
          mentioned: null,
          citedUrl: null,
          rankInAnswer: null,
          excerpt: null,
          references: [],
          reason: gate.reason,
        },
      );
      continue;
    }
    try {
      const raw = await input.client.googleAiMode(
        {
          keyword: prompt.text,
          location_code: input.project.locationCode,
          language_code: input.project.languageCode,
        },
        { domain: input.project.primaryDomain },
      );
      const normalized = normalizeAiMode(raw, { prompt: prompt.text, domain: input.project.primaryDomain });
      rows.push(...normalized.prompts);
      costs.push(normalized.costUsd);
      calls += 1;
      const priced = priceOf(normalized.costUsd, estimate, mode === "live");
      noteSpend(priced.chargeCost);
      await input.purchase?.save({
        kind: "ai_mode",
        engine: "google_ai_mode",
        key,
        costUsd: priced.costUsd,
        estimatedCostUsd: estimate,
        costState: priced.costState,
        error: null,
        result: normalized.prompts[0] ?? null,
      });
    } catch (error) {
      calls += 1;
      costs.push(estimate);
      noteSpend(estimate);
      const message = error instanceof Error ? error.message : "AI Mode request failed.";
      await input.purchase?.save({
        kind: "ai_mode",
        engine: "google_ai_mode",
        key,
        costUsd: null,
        estimatedCostUsd: estimate,
        costState: "unknown",
        error: message,
      });
      rows.push({
        prompt: prompt.text,
        answer: "error",
        mentioned: null,
        citedUrl: null,
        rankInAnswer: null,
        excerpt: null,
        references: [],
        reason: message,
      });
    }
  }
  const checked = rows.filter((row) => row.answer === "present" || row.answer === "none");
  const problems = rows.filter((row) => row.answer === "error" || row.answer === "not_checked");
  const status: SurfaceStatus = checked.length === 0 ? "error" : problems.length > 0 ? "partial" : "ok";
  const priced = priceOf(costs.length > 0 && costs.every((cost) => cost !== null) ? costs.reduce<number>((sum, cost) => sum + (cost ?? 0), 0) : costs.length > 0 ? null : null, estimateAiMode(calls), mode === "live" && calls > 0);
  const costState: CostState = calls === 0 ? "none" : costs.some((cost) => cost === null) ? (mode === "live" ? "reserved" : "known") : priced.costState;
  return {
    kind: "ai_mode",
    status,
    mode,
    target: input.project.primaryDomain,
    costUsd: calls === 0 ? null : mode === "live" && costs.some((cost) => cost === null) ? null : priced.costUsd,
    costState,
    summary: { engine: "google_ai_mode", separateFrom: "google_aio", prompts: rows },
    error: problems[0]?.reason ?? null,
    charge:
      input.purchase || calls === 0
        ? null
        : {
            costUsd: mode === "live" && costs.some((cost) => cost === null) ? estimateAiMode(calls) : priced.chargeCost,
            estimatedCostUsd: estimateAiMode(calls),
            budgetBlocked: false,
            error: null,
          },
  };
}

async function collectKeywordVolume(
  input: Parameters<typeof collectAeoSurfaces>[0],
  mode: "mock" | "live",
  guard: (estimate: number) => string | null,
  noteSpend: (amount: number) => void,
): Promise<SurfaceDraft> {
  const keywords = input.project.seedKeywords.map((keyword) => keyword.trim()).filter(Boolean).slice(0, 5);
  if (!flagOn(input.env, AEO_KEYWORD_VOLUME_FLAG)) {
    return off("keyword_volume", keywords.join(", "), { keywords }, "AI keyword search volume is off. No request was sent.");
  }
  if (keywords.length === 0) {
    return failed("keyword_volume", mode, "", "No seed keywords are saved. AI keyword volume was not requested. The domain name was not used.");
  }
  if (input.config.mode === "misconfigured") return failed("keyword_volume", "live", keywords.join(", "), input.config.message);
  const estimate = estimateAiKeywordVolume(keywords.length);
  const reason = guard(estimate);
  if (reason) return blocked("keyword_volume", keywords.join(", "), estimate, reason);
  const key = keywords.join("\n");
  const gate = await beginPaid(input.purchase, "keyword_volume", key, SURFACE_HTTP_TIMEOUT_MS, estimate);
  if (!gate.buy) {
    const recalled = gate.reason === ALREADY_SAVED ? input.purchase?.recall?.("keyword_volume", key) : null;
    if (recalled && typeof recalled === "object") {
      return {
        kind: "keyword_volume",
        status: "ok",
        mode,
        target: keywords.join(", "),
        costUsd: null,
        costState: "none",
        summary: recalled,
        error: null,
        charge: null,
      };
    }
    return failed("keyword_volume", mode, keywords.join(", "), gate.reason);
  }
  try {
    const raw = await input.client.aiKeywordVolume({
      keywords,
      location_code: input.project.locationCode,
      language_code: input.project.languageCode,
    });
    const normalized = normalizeAiKeywordVolume(raw, keywords);
    const unknown = normalized.rows.filter((row) => row.state === "unknown");
    const priced = priceOf(normalized.costUsd, estimate, mode === "live");
    noteSpend(priced.chargeCost);
    await input.purchase?.save({
      kind: "keyword_volume",
      engine: "keyword_volume",
      key,
      costUsd: priced.costUsd,
      estimatedCostUsd: estimate,
      costState: priced.costState,
      error: null,
      result: { rows: normalized.rows, prompt: key, engine: "keyword_volume" },
    });
    return {
      kind: "keyword_volume",
      status: unknown.length === normalized.rows.length ? "error" : unknown.length > 0 ? "partial" : "ok",
      mode,
      target: keywords.join(", "),
      costUsd: priced.costUsd,
      costState: priced.costState,
      summary: { rows: normalized.rows, prompt: key, engine: "keyword_volume" },
      error: unknown.length === normalized.rows.length ? "AI keyword volume did not include a measured value." : null,
      charge: input.purchase ? null : { costUsd: priced.chargeCost, estimatedCostUsd: estimate, budgetBlocked: false, error: null },
    };
  } catch (error) {
    noteSpend(estimate);
    const message = error instanceof Error ? error.message : "AI keyword volume failed.";
    await input.purchase?.save({
      kind: "keyword_volume",
      engine: "keyword_volume",
      key,
      costUsd: null,
      estimatedCostUsd: estimate,
      costState: "unknown",
      error: message,
    });
    return {
      ...failed("keyword_volume", mode, keywords.join(", "), message),
      costUsd: estimate,
      costState: "reserved",
      charge: input.purchase ? null : { costUsd: estimate, estimatedCostUsd: estimate, budgetBlocked: false, error: message },
    };
  }
}

async function collectVisibility(
  input: Parameters<typeof collectAeoSurfaces>[0],
  mode: "mock" | "live",
  guard: (estimate: number) => string | null,
  noteSpend: (amount: number) => void,
): Promise<SurfaceDraft> {
  const requested = input.domain?.trim() ? input.domain : input.project.primaryDomain;
  const domain = hostnameOf(requested);
  if (!flagOn(input.env, AEO_VISIBILITY_FLAG)) {
    return off("visibility", requested, { domain: domain ?? null }, "AI Visibility Overview is off. No LLM Mentions request was sent.");
  }
  if (!domain) return failed("visibility", mode, requested, "Enter a domain hostname. A label or a keyword is not a visibility target.");
  if (input.config.mode === "misconfigured") return failed("visibility", "live", domain, input.config.message);
  const estimate = estimateLlmMentions(1);
  const reason = guard(estimate);
  if (reason) return blocked("visibility", domain, estimate, reason);
  const gate = await beginPaid(input.purchase, "visibility", domain, LLM_CALL_TIMEOUT_MS, estimate);
  if (!gate.buy) {
    const recalled = gate.reason === ALREADY_SAVED ? input.purchase?.recall?.("visibility", domain) : null;
    if (recalled && typeof recalled === "object") {
      return { kind: "visibility", status: "ok", mode, target: domain, costUsd: null, costState: "none", summary: recalled, error: null, charge: null };
    }
    return failed("visibility", mode, domain, gate.reason);
  }
  try {
    const raw = await input.client.visibilityOverview({
      domain,
      location_code: input.project.locationCode,
      language_code: input.project.languageCode,
    });
    const normalized = normalizeVisibility(raw, domain);
    const unknown = normalized.platforms.filter((row) => row.state === "unknown");
    const priced = priceOf(normalized.costUsd, estimate, mode === "live");
    noteSpend(priced.chargeCost);
    const status: SurfaceStatus = !normalized.measured ? "error" : unknown.length > 0 ? "partial" : "ok";
    await input.purchase?.save({
      kind: "visibility",
      engine: "visibility",
      key: domain,
      costUsd: priced.costUsd,
      estimatedCostUsd: estimate,
      costState: priced.costState,
      error: null,
      result: { ...normalized, prompt: domain, engine: "visibility" },
    });
    return {
      kind: "visibility",
      status,
      mode,
      target: domain,
      costUsd: priced.costUsd,
      costState: priced.costState,
      summary: { ...normalized, prompt: domain, engine: "visibility" },
      error: status === "error" ? "AI Visibility Overview did not include platform totals." : null,
      charge: input.purchase ? null : { costUsd: priced.chargeCost, estimatedCostUsd: estimate, budgetBlocked: false, error: null },
    };
  } catch (error) {
    noteSpend(estimate);
    const message = error instanceof Error ? error.message : "AI Visibility Overview failed.";
    await input.purchase?.save({
      kind: "visibility",
      engine: "visibility",
      key: domain,
      costUsd: null,
      estimatedCostUsd: estimate,
      costState: "unknown",
      error: message,
    });
    return {
      ...failed("visibility", mode, domain, message),
      costUsd: estimate,
      costState: "reserved",
      charge: input.purchase ? null : { costUsd: estimate, estimatedCostUsd: estimate, budgetBlocked: false, error: message },
    };
  }
}

async function collectMentionIndex(
  input: Parameters<typeof collectAeoSurfaces>[0],
  mode: "mock" | "live",
  guard: (estimate: number) => string | null,
  noteSpend: (amount: number) => void,
): Promise<SurfaceDraft> {
  const catalog = input.catalog ?? MENTION_INDEX_CATALOG;
  const summary = { catalog, extra: extraMentionPlatforms(catalog).map((row) => row.platform) };
  if (!flagOn(input.env, AEO_MENTION_INDEX_FLAG)) {
    return off("mention_index", input.project.primaryDomain, summary, "Additional mention-index platforms are off. chat_gpt and google stay on the monthly check. No extra request was sent.");
  }
  const extras = extraMentionPlatforms(catalog);
  if (extras.length === 0) {
    return {
      kind: "mention_index",
      status: "unsupported",
      mode,
      target: input.project.primaryDomain,
      costUsd: null,
      costState: "none",
      summary,
      error: "DataForSEO LLM Mentions has no platforms beyond chat_gpt and google. Unsupported engines were not queried and were not stored as zero.",
      charge: null,
    };
  }
  if (input.config.mode === "misconfigured") return failed("mention_index", "live", input.project.primaryDomain, input.config.message, summary);
  const domain = hostnameOf(input.project.primaryDomain);
  if (!domain) return failed("mention_index", mode, input.project.primaryDomain, "The project domain is not a hostname.", summary);
  const rows: unknown[] = [];
  const costs: Array<number | null> = [];
  let calls = 0;
  for (const platform of extras) {
    const estimate = estimateLlmMentions(1);
    const reason = guard(estimate);
    const gate = reason
      ? { buy: false as const, reason }
      : await beginPaid(input.purchase, "mention_index", platform.platform, LLM_CALL_TIMEOUT_MS, estimate);
    if (!gate.buy) {
      rows.push({ platform: platform.platform, state: "not_checked", reason: gate.reason });
      continue;
    }
    try {
      const raw = await input.client.llmMentions({
        platform: platform.platform,
        location_code: input.project.locationCode,
        language_code: input.project.languageCode,
        targets: [{ key: "primary", domain }],
      });
      const { costUsd, result } = readVendorTask(raw);
      const platforms = isRecord(result.total) ? result.total.platform : null;
      const counts = platformCounts(platforms, [platform.platform]);
      rows.push({ platform: platform.platform, counts: counts[0] });
      costs.push(costUsd);
      calls += 1;
      const pricedCall = priceOf(costUsd, estimate, mode === "live");
      noteSpend(pricedCall.chargeCost);
      await input.purchase?.save({
        kind: "mention_index",
        engine: "mention_index",
        key: platform.platform,
        costUsd: pricedCall.costUsd,
        estimatedCostUsd: estimate,
        costState: pricedCall.costState,
        error: null,
        result: { platform: platform.platform, counts: counts[0] },
      });
    } catch (error) {
      calls += 1;
      costs.push(estimate);
      noteSpend(estimate);
      const message = error instanceof Error ? error.message : "Mention index request failed.";
      await input.purchase?.save({
        kind: "mention_index",
        engine: "mention_index",
        key: platform.platform,
        costUsd: null,
        estimatedCostUsd: estimate,
        costState: "unknown",
        error: message,
      });
      rows.push({ platform: platform.platform, state: "error", reason: message });
    }
  }
  const priced = priceOf(
    calls > 0 && costs.every((cost) => cost !== null) ? costs.reduce<number>((sum, cost) => sum + (cost ?? 0), 0) : null,
    estimateLlmMentions(calls),
    mode === "live" && calls > 0,
  );
  return {
    kind: "mention_index",
    status: calls === 0 ? "error" : rows.some((row) => isRecord(row) && row.state === "error") ? "partial" : "ok",
    mode,
    target: domain,
    costUsd: priced.costUsd,
    costState: calls === 0 ? "none" : priced.costState,
    summary: { ...summary, rows },
    error: null,
    charge:
      input.purchase || calls === 0
        ? null
        : { costUsd: priced.chargeCost, estimatedCostUsd: estimateLlmMentions(calls), budgetBlocked: false, error: null },
  };
}
