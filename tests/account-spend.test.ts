import { describe, expect, it } from "vitest";
import { summarizeSpend } from "@/lib/cost/money";
import { rollupAccount } from "@/lib/reports/account";
import type { Project } from "@/lib/store/types";

function project(id: string, budget: number | null): Project {
  return {
    id,
    name: id,
    primaryDomain: `${id}.example`,
    competitorDomains: [],
    monthlyApiBudgetUsd: budget,
    crawlPageCap: 25,
    cmsProvider: null,
    locationCode: 2840,
    languageCode: "en",
    devices: ["desktop", "mobile"],
    rankCompetitorDomains: [],
    systemKey: null,
    gscProperty: null,
    seedKeywords: [],
    businessSummary: null,
    hasPhysicalLocation: false,
    physicalAddress: null,
    physicalCity: null,
    createdAt: new Date("2026-10-01T00:00:00.000Z"),
    updatedAt: new Date("2026-10-01T00:00:00.000Z"),
  };
}

describe("account spend", () => {
  it("separates live and simulated spend and ignores budget stops as vendor calls", () => {
    const month = new Date("2026-10-01T00:00:00.000Z");
    const summary = summarizeSpend(
      [
        { cacheHit: false, source: "mock", costUsd: 4.3, estimatedCostUsd: 4.3, createdAt: new Date("2026-10-02T00:00:00.000Z") },
        { cacheHit: true, source: "cache", costUsd: 0, estimatedCostUsd: 4.3, createdAt: new Date("2026-10-03T00:00:00.000Z") },
        {
          cacheHit: false,
          source: "mock",
          costUsd: 0,
          estimatedCostUsd: 0.11,
          budgetBlocked: true,
          error: "budget",
          createdAt: new Date("2026-10-04T00:00:00.000Z"),
        },
        { cacheHit: false, source: "live", costUsd: 1.25, estimatedCostUsd: 1.25, createdAt: new Date("2026-10-05T00:00:00.000Z") },
      ],
      month,
    );
    expect(summary.vendorCalls).toBe(2);
    expect(summary.mockSpendUsd).toBe(4.3);
    expect(summary.liveSpendUsd).toBe(1.25);
    expect(summary.cacheHits).toBe(1);

    const projects = [project("a", 6), project("b", null)];
    const rollup = rollupAccount(
      projects,
      new Map([
        ["a", summary],
        ["b", { liveSpendUsd: 0, reservedUsd: 0, mockSpendUsd: 0, cacheHits: 0, vendorCalls: 0, avoidedSpendUsd: 0 }],
      ]),
      "mock",
    );
    expect(rollup.mockSpendUsd).toBe(4.3);
    expect(rollup.liveSpendUsd).toBe(1.25);
    expect(rollup.cacheHitRate).toBeCloseTo(1 / 3, 6);
    expect(rollup.uncappedProjects).toBe(1);
    expect(rollup.budgetUsd).toBe(6);
    expect(rollup.budgetUtilization).toBeCloseTo(1.25 / 6, 6);
    expect(rollup.activeSpendUsd).toBe(1.25);
  });

  it("counts a reserved row in the month dollars and not as a vendor call", () => {
    const createdAt = new Date();
    const summary = summarizeSpend(
      [
        {
          cacheHit: false,
          source: "live",
          costUsd: 0.04,
          estimatedCostUsd: 0.04,
          costState: "reserved",
          createdAt,
        },
      ],
      new Date(Date.UTC(createdAt.getUTCFullYear(), createdAt.getUTCMonth(), 1)),
    );
    expect(summary.vendorCalls).toBe(0);
    expect(summary.liveSpendUsd).toBe(0);
    expect(summary.reservedUsd).toBeCloseTo(0.04, 5);
  });
});
