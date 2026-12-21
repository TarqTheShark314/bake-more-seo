import { cache } from "react";
import { requireUser } from "@/lib/auth/guard";
import { etMonthStart } from "@/lib/cache/ttl";
import type { SpendSummary } from "@/lib/cost/money";
import { getRuntime, isUuid } from "@/server/runtime";

/** Session first. Workspace pages use this instead of getRuntime(). */
export async function getWorkspaceRuntime() {
  await requireUser();
  return getRuntime();
}

export const loadProject = cache(async (projectId: string) => {
  await requireUser();
  if (!isUuid(projectId)) return null;
  return getRuntime().stores.projects.get(projectId);
});

export const loadMonthRollup = cache(async () => {
  await requireUser();
  return getRuntime().stores.spend.summarizeByProject(etMonthStart(new Date()));
});

export const EMPTY_SUMMARY: SpendSummary = {
  liveSpendUsd: 0,
  reservedUsd: 0,
  mockSpendUsd: 0,
  cacheHits: 0,
  vendorCalls: 0,
  avoidedSpendUsd: 0,
};
