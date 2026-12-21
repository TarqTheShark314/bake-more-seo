import { roundUsd } from "@/lib/cost/money";
import { DataForSeoClient } from "@/lib/dataforseo/client";
import { runScheduledAuditBatch } from "@/lib/schedule/audits";
import {
  ACTIVE_CLIENTS_EQUIVALENT,
  BACKTEST_AUDIT_COUNT,
  COLD_START_CEILING_USD,
  COLD_START_FLOOR_USD,
  PRICING_NOTE,
  STANDARD_MONTHLY_BUDGET_USD,
} from "@/lib/schedule/profile";
import { refreshResearchBatch, type BatchRefreshResult } from "@/lib/schedule/refresh";
import type { Project, Stores } from "@/lib/store/types";

export type BacktestPass = {
  projects: number;
  queries: number;
  cacheHits: number;
  cacheMisses: number;
  vendorCalls: number;
  budgetStops: number;
  errors: number;
  costUsd: number;
  durationMs: number;
};

export type MonthlyBacktestReport = {
  cold: BacktestPass;
  warm: BacktestPass;
  audits: {
    requested: number;
    ran: number;
    skipped: number;
    failed: number;
    issueCount: number;
    high: number;
    medium: number;
    low: number;
    durationMs: number;
    spendUsd: number;
  };
  activeEquivalent: { projects: number; costUsd: number };
  floorUsd: number;
  ceilingUsd: number;
  pricingNote: string;
};

function passFrom(batch: BatchRefreshResult): BacktestPass {
  return {
    projects: batch.projects.length,
    queries: batch.queries,
    cacheHits: batch.cacheHits,
    cacheMisses: batch.cacheMisses,
    vendorCalls: batch.vendorCalls,
    budgetStops: batch.budgetStops,
    errors: batch.errors,
    costUsd: batch.costUsd,
    durationMs: batch.durationMs,
  };
}

export function createMockClient(): DataForSeoClient {
  return new DataForSeoClient({
    config: { mode: "mock", reason: "explicit" },
    fetchImpl: async () => {
      throw new Error("Backtest attempted a network call. Mock mode must not reach fetch.");
    },
  });
}

/**
 * Cold pass, then an immediate warm pass, then mock audits for a subset.
 * The caller owns the project rows. Spend is whatever the ledger records.
 */
export async function runMonthlyBacktest(input: {
  stores: Stores;
  projects: Project[];
  now?: Date;
  auditCount?: number;
  env?: NodeJS.ProcessEnv;
}): Promise<MonthlyBacktestReport> {
  const now = input.now ?? new Date();
  const client = createMockClient();
  const ctx = { stores: input.stores, client, budgetSource: "mock" as const, now };
  const coldBatch = await refreshResearchBatch(ctx, input.projects, { now, force: false });
  const warmBatch = await refreshResearchBatch(ctx, input.projects, { now, force: false });

  const standardIds = input.projects
    .filter((project) => (project.monthlyApiBudgetUsd ?? 0) >= STANDARD_MONTHLY_BUDGET_USD)
    .slice(0, ACTIVE_CLIENTS_EQUIVALENT)
    .map((project) => project.id);
  const activeCost = roundUsd(
    coldBatch.projects.filter((project) => standardIds.includes(project.projectId)).reduce((sum, project) => sum + project.costUsd, 0),
  );

  const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const spendBeforeAudits = await sumMockSpend(input.stores, input.projects, monthStart);
  const auditProjects = input.projects.slice(0, input.auditCount ?? BACKTEST_AUDIT_COUNT);
  const auditEnv = {
    ...(input.env ?? {}),
    AUDIT_MODE: "mock",
    AUDIT_PLAYWRIGHT: "0",
    DATAFORSEO_MODE: "mock",
  } as NodeJS.ProcessEnv;
  const audits = await runScheduledAuditBatch({
    projects: auditProjects,
    stores: input.stores,
    env: auditEnv,
    now,
    force: true,
  });
  const spendAfterAudits = await sumMockSpend(input.stores, input.projects, monthStart);

  return {
    cold: passFrom(coldBatch),
    warm: passFrom(warmBatch),
    audits: {
      requested: auditProjects.length,
      ran: audits.ran,
      skipped: audits.skipped,
      failed: audits.failed,
      issueCount: audits.projects.reduce((sum, project) => sum + (project.status === "ran" ? project.issueCount : 0), 0),
      high: audits.projects.reduce((sum, project) => sum + (project.status === "ran" ? project.counts.bySeverity.high : 0), 0),
      medium: audits.projects.reduce((sum, project) => sum + (project.status === "ran" ? project.counts.bySeverity.medium : 0), 0),
      low: audits.projects.reduce((sum, project) => sum + (project.status === "ran" ? project.counts.bySeverity.low : 0), 0),
      durationMs: audits.durationMs,
      spendUsd: roundUsd(spendAfterAudits - spendBeforeAudits),
    },
    activeEquivalent: { projects: standardIds.length, costUsd: activeCost },
    floorUsd: COLD_START_FLOOR_USD,
    ceilingUsd: COLD_START_CEILING_USD,
    pricingNote: PRICING_NOTE,
  };
}

async function sumMockSpend(stores: Stores, projects: Project[], monthStart: Date): Promise<number> {
  let total = 0;
  for (const project of projects) {
    total = roundUsd(total + (await stores.spend.monthSpend(project.id, monthStart, "mock")));
  }
  return total;
}

function money(value: number): string {
  return value.toFixed(4).padStart(10);
}

function cell(value: string | number, width: number): string {
  return String(value).padStart(width);
}

export function formatMonthlyBacktest(report: MonthlyBacktestReport): string {
  const header = ["scenario", "projects", "hits", "misses", "vendor", "stops", "errors", "api_usd", "audits", "issues", "ms"];
  const widths = [22, 8, 8, 8, 8, 8, 8, 12, 8, 8, 8];
  const line = (cols: Array<string | number>) => cols.map((col, index) => cell(col, widths[index] ?? 8)).join("  ");
  const rows = [
    line(header),
    line(["cold", report.cold.projects, report.cold.cacheHits, report.cold.cacheMisses, report.cold.vendorCalls, report.cold.budgetStops, report.cold.errors, money(report.cold.costUsd), 0, 0, report.cold.durationMs]),
    line(["warm", report.warm.projects, report.warm.cacheHits, report.warm.cacheMisses, report.warm.vendorCalls, report.warm.budgetStops, report.warm.errors, money(report.warm.costUsd), 0, 0, report.warm.durationMs]),
    line([
      "25-active equivalent",
      report.activeEquivalent.projects,
      "",
      "",
      "",
      "",
      "",
      money(report.activeEquivalent.costUsd),
      "",
      "",
      "",
    ]),
    line(["audits (mock)", report.audits.requested, "", "", "", "", report.audits.failed, money(report.audits.spendUsd), report.audits.ran, report.audits.issueCount, report.audits.durationMs]),
  ];
  return [
    "Monthly refresh backtest (mock ledger, no DataForSEO network)",
    `Band $${report.floorUsd}–$${report.ceilingUsd}. Ceiling $${report.ceilingUsd}.`,
    report.pricingNote,
    "",
    ...rows,
    "",
    `Audit issues by severity: high ${report.audits.high}, medium ${report.audits.medium}, low ${report.audits.low}.`,
    "Warm api_usd is the second pass. It should be 0.0000 while caches from the cold pass are still inside TTL.",
  ].join("\n");
}
