import { evaluateBudget, roundUsd } from "@/lib/cost/money";
import { planProjectRefresh } from "@/lib/schedule/plan";
import { ACTIVE_CLIENTS_EQUIVALENT, COLD_START_CEILING_USD, COLD_START_FLOOR_USD } from "@/lib/schedule/profile";
import type { RosterEntry } from "@/lib/schedule/roster";

export type RefreshQuote = {
  calls: number;
  vendorCalls: number;
  budgetStops: number;
  costUsd: number;
};

export function quoteProjectRefresh(input: {
  primaryDomain: string;
  competitorDomains: string[];
  monthlyApiBudgetUsd: number | null;
  monthSpendUsd?: number;
  seedKeywords?: readonly string[] | null;
  businessSummary?: string | null;
  systemKey?: string | null;
  locationCode: number;
  languageCode: string;
}): RefreshQuote {
  const plan = planProjectRefresh(input);
  let spent = roundUsd(input.monthSpendUsd ?? 0);
  let costUsd = 0;
  let vendorCalls = 0;
  let budgetStops = 0;
  for (const query of plan) {
    const decision = evaluateBudget({
      monthlyBudgetUsd: input.monthlyApiBudgetUsd,
      monthSpendUsd: spent,
      estimateUsd: query.estimateUsd,
    });
    if (!decision.ok) {
      budgetStops += 1;
      continue;
    }
    vendorCalls += 1;
    costUsd = roundUsd(costUsd + query.estimateUsd);
    spent = roundUsd(spent + query.estimateUsd);
  }
  return { calls: plan.length, vendorCalls, budgetStops, costUsd };
}

export function quoteRoster(entries: RosterEntry[], monthSpendUsd = 0): RefreshQuote & { projects: number } {
  let calls = 0;
  let vendorCalls = 0;
  let budgetStops = 0;
  let costUsd = 0;
  for (const entry of entries) {
    const quote = quoteProjectRefresh({ ...entry, monthSpendUsd });
    calls += quote.calls;
    vendorCalls += quote.vendorCalls;
    budgetStops += quote.budgetStops;
    costUsd = roundUsd(costUsd + quote.costUsd);
  }
  return { projects: entries.length, calls, vendorCalls, budgetStops, costUsd };
}

/** First 25 standard-budget projects. This is the ~25 active clients/month case. */
export function quoteActiveEquivalent(entries: RosterEntry[]): RefreshQuote & { projects: number } {
  const active = entries.filter((entry) => !entry.tight).slice(0, ACTIVE_CLIENTS_EQUIVALENT);
  return quoteRoster(active);
}

export function coldStartInBand(costUsd: number): boolean {
  return costUsd >= COLD_START_FLOOR_USD && costUsd <= COLD_START_CEILING_USD;
}

/** total_count the mock client returns for one Labs task. Page size is 1,000, so these stop the later pages. */
export function mockLabsTotalCount(endpoint: string, task: Record<string, unknown>): number | null {
  if (endpoint === "labs.keyword_overview") {
    const keywords = Array.isArray(task.keywords) ? task.keywords.filter((keyword) => typeof keyword === "string") : [];
    return keywords.length;
  }
  if (endpoint === "labs.keyword_ideas") {
    const limit = typeof task.limit === "number" ? task.limit : 50;
    return Math.min(limit, 10);
  }
  if (endpoint === "labs.ranked_keywords") {
    const target = typeof task.target === "string" ? task.target : "example.com";
    const name = target.split(".")[0] ?? target;
    return 240 + name.length * 3;
  }
  if (endpoint === "labs.domain_intersection") return task.intersections === false ? 420 : 860;
  if (endpoint === "labs.bulk_traffic_estimation") {
    const targets = Array.isArray(task.targets) ? task.targets.filter((target) => typeof target === "string") : [];
    return targets.length;
  }
  return null;
}

/** Dollars the mock refresh actually spends once paging stops at those totals. */
export function quoteMockExecuted(entries: RosterEntry[]): number {
  let total = 0;
  for (const entry of entries) {
    const plan = planProjectRefresh(entry);
    let spent = 0;
    const seen = new Map<string, number>();
    for (const query of plan) {
      const offset = typeof query.task.offset === "number" ? query.task.offset : 0;
      const series = JSON.stringify({ endpoint: query.endpoint, task: { ...query.task, offset: undefined } });
      const known = seen.get(series);
      if (known !== undefined && offset >= known) continue;
      const decision = evaluateBudget({
        monthlyBudgetUsd: entry.monthlyApiBudgetUsd,
        monthSpendUsd: spent,
        estimateUsd: query.estimateUsd,
      });
      if (!decision.ok) continue;
      total = roundUsd(total + query.estimateUsd);
      spent = roundUsd(spent + query.estimateUsd);
      const mockTotal = mockLabsTotalCount(query.endpoint, query.task);
      if (mockTotal != null) seen.set(series, mockTotal);
    }
  }
  return total;
}
