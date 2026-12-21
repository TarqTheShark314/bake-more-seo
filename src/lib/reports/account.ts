import { roundUsd, type SpendSummary } from "@/lib/cost/money";
import type { Project } from "@/lib/store/types";

export const EMPTY_SPEND: SpendSummary = {
  liveSpendUsd: 0,
  reservedUsd: 0,
  mockSpendUsd: 0,
  cacheHits: 0,
  vendorCalls: 0,
  avoidedSpendUsd: 0,
};

export type AccountRollup = {
  projects: number;
  liveSpendUsd: number;
  reservedUsd: number;
  mockSpendUsd: number;
  cacheHits: number;
  vendorCalls: number;
  avoidedSpendUsd: number;
  cacheHitRate: number | null;
  budgetUsd: number;
  budgetedProjects: number;
  uncappedProjects: number;
  activeSpendUsd: number;
  budgetUtilization: number | null;
};

export function rollupAccount(projects: Project[], summaries: Map<string, SpendSummary>, _activeSource: "live" | "mock"): AccountRollup {
  let liveSpendUsd = 0;
  let reservedUsd = 0;
  let mockSpendUsd = 0;
  let cacheHits = 0;
  let vendorCalls = 0;
  let avoidedSpendUsd = 0;
  let budgetUsd = 0;
  let budgetedProjects = 0;
  let uncappedProjects = 0;

  for (const project of projects) {
    const summary = summaries.get(project.id) ?? EMPTY_SPEND;
    liveSpendUsd = roundUsd(liveSpendUsd + summary.liveSpendUsd);
    reservedUsd = roundUsd(reservedUsd + (summary.reservedUsd ?? 0));
    mockSpendUsd = roundUsd(mockSpendUsd + summary.mockSpendUsd);
    cacheHits += summary.cacheHits;
    vendorCalls += summary.vendorCalls;
    avoidedSpendUsd = roundUsd(avoidedSpendUsd + summary.avoidedSpendUsd);
    if (project.monthlyApiBudgetUsd === null) {
      uncappedProjects += 1;
    } else {
      budgetedProjects += 1;
      budgetUsd = roundUsd(budgetUsd + project.monthlyApiBudgetUsd);
    }
  }

  const attempts = cacheHits + vendorCalls;
  const activeSpendUsd = roundUsd(liveSpendUsd + reservedUsd);
  return {
    projects: projects.length,
    liveSpendUsd,
    reservedUsd,
    mockSpendUsd,
    cacheHits,
    vendorCalls,
    avoidedSpendUsd,
    cacheHitRate: attempts === 0 ? null : cacheHits / attempts,
    budgetUsd,
    budgetedProjects,
    uncappedProjects,
    activeSpendUsd,
    budgetUtilization: budgetUsd === 0 ? null : activeSpendUsd / budgetUsd,
  };
}

export function projectUtilization(budgetUsd: number | null, summary: SpendSummary, _activeSource: "live" | "mock"): number | null {
  if (budgetUsd === null || budgetUsd <= 0) return null;
  return (summary.liveSpendUsd + (summary.reservedUsd ?? 0)) / budgetUsd;
}
