import { describe, expect, it } from "vitest";
import { etMonthStart } from "@/lib/cache/ttl";
import { createMemoryStores } from "@/lib/store/memory";

describe("spend reservation", () => {
  it("holds the estimate before a second call can pass the same budget", async () => {
    const stores = createMemoryStores();
    const project = await stores.projects.create({
      name: "Riverbend",
      primaryDomain: "riverbend.example",
      competitorDomains: [],
      monthlyApiBudgetUsd: 0.05,
      seedKeywords: ["grass fed beef"],
      businessSummary: "Sells grass-fed beef boxes to households.",
    });
    const now = new Date("2026-11-09T15:00:00.000Z");
    const monthStart = etMonthStart(now);
    const entry = {
      projectId: project.id,
      endpoint: "labs.keyword_overview" as const,
      cacheHit: false,
      stale: false,
      budgetBlocked: false,
      costUsd: 0.04,
      estimatedCostUsd: 0.04,
      source: "live" as const,
      error: null,
      createdAt: now,
    };
    const first = await stores.spend.reserve({ entry, monthlyBudgetUsd: 0.05, monthStart });
    expect(first.ok).toBe(true);
    const second = await stores.spend.reserve({ entry, monthlyBudgetUsd: 0.05, monthStart });
    expect(second.ok).toBe(false);
    if (first.ok) {
      await stores.spend.settle(first.id, { costUsd: 0.03, costState: "measured", error: null });
    }
    expect(await stores.spend.monthSpend(project.id, monthStart, "live")).toBeCloseTo(0.03, 5);
    if (first.ok) await stores.spend.release(first.id);
    expect(await stores.spend.monthSpend(project.id, monthStart, "live")).toBeCloseTo(0.03, 5);
  });
});
