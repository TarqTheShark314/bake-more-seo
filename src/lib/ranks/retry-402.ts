import type { DataForSeoClient } from "@/lib/dataforseo/client";
import { weekStamp } from "@/lib/ranks/mock-serp";
import { isRankInsufficientFunds, RANK_402_RETRY_MARK } from "@/lib/ranks/retry-mark";
import { runProjectRankCheck } from "@/lib/ranks/run";
import { budgetSourceFor } from "@/lib/research/service";
import type { Stores } from "@/lib/store/types";

export { isRankInsufficientFunds, RANK_402_RETRY_MARK } from "@/lib/ranks/retry-mark";

export function rankWeekRange(now: Date): { start: Date; end: Date } {
  const start = new Date(`${weekStamp(now)}T00:00:00.000Z`);
  return { start, end: new Date(start.getTime() + 7 * 24 * 60 * 60 * 1000) };
}

/** Default operator budget. Live calls can take about a minute once goto URLs are resolved. */
export const RANK_RETRY_DEFAULT_BUDGET_SECONDS = 1800;

export type Rank402RetryResult =
  | { ok: true; projectId: string; checkId: string; costUsd: number; keywordCount: number; note: string | null }
  | { ok: false; error: string };

/**
 * One paid rank retry for the current week, and only after HTTP 402 with no stored rows.
 * The schedule does not call this. A second call for the same project and week refuses.
 */
export async function retryFailed402RankWeek(input: {
  projectId: string;
  stores: Stores;
  client: DataForSeoClient;
  env: NodeJS.ProcessEnv;
  now?: Date;
  budgetMs?: number;
}): Promise<Rank402RetryResult> {
  if (budgetSourceFor(input.env) !== "live") {
    return { ok: false, error: "Retry is refused unless DATAFORSEO_MODE=live. No request was sent." };
  }
  const project = await input.stores.projects.get(input.projectId);
  if (!project || project.systemKey !== null) return { ok: false, error: "Project not found." };
  const now = input.now ?? new Date();
  const stamp = weekStamp(now);
  const checks = await input.stores.ranks.listChecks(project.id, 24);
  const weekChecks = checks.filter((check) => weekStamp(check.startedAt) === stamp);
  if (weekChecks.some((check) => (check.error ?? "").includes(RANK_402_RETRY_MARK))) {
    return { ok: false, error: "A retry was already used for this project this week." };
  }
  const failed = weekChecks.filter((check) => check.status === "failed");
  const funds = failed.filter((check) => isRankInsufficientFunds(check.error));
  if (funds.length === 0) {
    return { ok: false, error: "This week's rank check did not fail with HTTP 402. It was not retried." };
  }
  for (const check of funds) {
    const rows = await input.stores.ranks.listResults(project.id, check.id);
    if (rows.length > 0) {
      return { ok: false, error: "The failed check already stored rank results. It was not retried." };
    }
  }
  const { start, end } = rankWeekRange(now);
  const claimed = await input.stores.ranks.claim402Retry(project.id, start, end, RANK_402_RETRY_MARK);
  if (claimed.length === 0) {
    return { ok: false, error: "A retry was already used for this project this week." };
  }
  const retryAt = new Date(now.getTime() + 1000);
  await input.stores.spend.record({
    projectId: project.id,
    endpoint: "serp.google_organic",
    cacheHit: false,
    stale: false,
    budgetBlocked: false,
    costUsd: 0,
    estimatedCostUsd: 0,
    source: "live",
    error: `${RANK_402_RETRY_MARK} This row is not a purchase.`,
    createdAt: retryAt,
  });
  const result = await runProjectRankCheck({
    project,
    stores: input.stores,
    client: input.client,
    env: input.env,
    now: retryAt,
    operator402Retry: true,
    budgetMs: input.budgetMs,
  });
  if (result.status === "failed" || result.status === "skipped") {
    return { ok: false, error: result.error ?? "The retry did not store ranks." };
  }
  const latest = (await input.stores.ranks.listChecks(project.id, 1))[0];
  return {
    ok: true,
    projectId: project.id,
    checkId: latest?.id ?? "",
    costUsd: result.costUsd,
    keywordCount: result.keywordCount,
    note: null,
  };
}

/**
 * Continues the current week's partial check. Does not clear the one-shot 402 mark
 * and does not buy a keyword that already has a stored row or a paid spend row.
 */
export async function finishPartialRankWeek(input: {
  projectId: string;
  stores: Stores;
  client: DataForSeoClient;
  env: NodeJS.ProcessEnv;
  now?: Date;
  budgetMs: number;
}): Promise<Rank402RetryResult> {
  if (budgetSourceFor(input.env) !== "live") {
    return { ok: false, error: "Retry is refused unless DATAFORSEO_MODE=live. No request was sent." };
  }
  const project = await input.stores.projects.get(input.projectId);
  if (!project || project.systemKey !== null) return { ok: false, error: "Project not found." };
  const now = input.now ?? new Date();
  const stamp = weekStamp(now);
  const checks = await input.stores.ranks.listChecks(project.id, 24);
  const current = checks.find((check) => weekStamp(check.startedAt) === stamp && check.status !== "completed");
  if (!current) return { ok: false, error: "This week has no unfinished rank check to continue." };
  const rows = await input.stores.ranks.listResults(project.id, current.id);
  if (rows.length === 0) {
    return { ok: false, error: "This week's check stored no ranks. Use the 402 retry, not --complete." };
  }
  const result = await runProjectRankCheck({
    project,
    stores: input.stores,
    client: input.client,
    env: input.env,
    now,
    budgetMs: input.budgetMs,
  });
  if (result.status === "skipped") return { ok: false, error: result.error ?? "The partial check was not continued." };
  const settledWithoutRebuy = result.status === "failed" && result.incomplete !== true && (result.error ?? "").includes("not bought again");
  if (result.status === "failed" && !settledWithoutRebuy) {
    return { ok: false, error: result.error ?? "The partial check is still unfinished." };
  }
  const latest = (await input.stores.ranks.listChecks(project.id, 1))[0];
  return {
    ok: true,
    projectId: project.id,
    checkId: latest?.id ?? current.id,
    costUsd: result.costUsd,
    keywordCount: result.keywordCount,
    note: result.error,
  };
}
