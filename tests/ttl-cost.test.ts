import { describe, expect, it } from "vitest";
import { CACHE_TTL_MS, DAY_MS, etMonthPeriod, etMonthStart, expiresAt, isFresh, utcMonthStart } from "@/lib/cache/ttl";
import {
  estimateBacklinks,
  estimateBulkTraffic,
  estimateContentSerp,
  estimateDomainRankOverview,
  estimateHistoricalRankOverview,
  estimateKeywordOverview,
  estimateRankedKeywords,
  estimateRelevantPages,
} from "@/lib/cost/estimates";
import { evaluateBudget, summarizeSpend } from "@/lib/cost/money";

describe("cache TTLs", () => {
  it("matches the spec defaults", () => {
    expect(CACHE_TTL_MS["labs.keyword_overview"]).toBe(30 * DAY_MS);
    expect(CACHE_TTL_MS["labs.keyword_ideas"]).toBe(30 * DAY_MS);
    expect(CACHE_TTL_MS["labs.ranked_keywords"]).toBe(14 * DAY_MS);
    expect(CACHE_TTL_MS["labs.domain_intersection"]).toBe(14 * DAY_MS);
    expect(CACHE_TTL_MS["labs.bulk_traffic_estimation"]).toBe(14 * DAY_MS);
    expect(CACHE_TTL_MS["labs.domain_rank_overview"]).toBe(14 * DAY_MS);
    expect(CACHE_TTL_MS["labs.historical_rank_overview"]).toBe(14 * DAY_MS);
    expect(CACHE_TTL_MS["labs.relevant_pages"]).toBe(14 * DAY_MS);
    expect(CACHE_TTL_MS["serp.content_top10"]).toBe(7 * DAY_MS);
    expect(CACHE_TTL_MS["backlinks.summary"]).toBe(14 * DAY_MS);
    expect(CACHE_TTL_MS["backlinks.referring_domains"]).toBe(14 * DAY_MS);
    expect(CACHE_TTL_MS["backlinks.backlinks"]).toBe(14 * DAY_MS);
  });

  it("is fresh until the expiry instant and stale after it", () => {
    const fetched = new Date("2026-10-01T00:00:00.000Z");
    const expiry = expiresAt(fetched, 14 * DAY_MS);
    expect(isFresh({ expiresAt: expiry }, new Date(expiry.getTime() - 1))).toBe(true);
    expect(isFresh({ expiresAt: expiry }, expiry)).toBe(false);
  });

  it("uses a UTC calendar month", () => {
    expect(utcMonthStart(new Date("2026-10-26T23:59:00.000Z")).toISOString()).toBe("2026-10-01T00:00:00.000Z");
    expect(etMonthPeriod(new Date("2026-11-01T03:30:00.000Z"))).toBe("2026-10");
    expect(etMonthStart(new Date("2026-11-09T15:00:00.000Z")).toISOString()).toBe("2026-11-01T04:00:00.000Z");
  });
});

describe("cost accounting", () => {
  it("uses the published Labs and SERP prices", () => {
    expect(estimateRankedKeywords(10)).toBeCloseTo(0.0132, 6);
    expect(estimateBulkTraffic(3)).toBeCloseTo(0.01236, 6);
    expect(estimateKeywordOverview(5)).toBeCloseTo(0.0126, 6);
    expect(estimateDomainRankOverview()).toBeCloseTo(0.01212, 6);
    expect(estimateHistoricalRankOverview(13)).toBeCloseTo(0.1356, 6);
    expect(estimateRelevantPages(20)).toBeCloseTo(0.0144, 6);
    expect(estimateContentSerp()).toBe(0.002);
    expect(estimateBacklinks(1)).toBeCloseTo(0.024036, 6);
    expect(estimateBacklinks(25)).toBeCloseTo(0.0249, 6);
    expect(estimateDomainRankOverview() + estimateHistoricalRankOverview() + estimateRelevantPages(20) + estimateRankedKeywords(20)).toBeCloseTo(0.17652, 6);
  });

  it("hard-stops when the estimate would pass the monthly budget", () => {
    expect(evaluateBudget({ monthlyBudgetUsd: 1, monthSpendUsd: 0.99, estimateUsd: 0.02 }).ok).toBe(false);
    expect(evaluateBudget({ monthlyBudgetUsd: null, monthSpendUsd: 50, estimateUsd: 1 }).ok).toBe(true);
    expect(evaluateBudget({ monthlyBudgetUsd: 1, monthSpendUsd: 0.5, estimateUsd: 0.5 }).ok).toBe(true);
  });

  it("counts live spend, ignores mock toward live, and sums avoided cache cost", () => {
    const month = new Date("2026-10-01T00:00:00.000Z");
    const summary = summarizeSpend(
      [
        { cacheHit: false, source: "live", costUsd: 0.011, estimatedCostUsd: 0.015, createdAt: new Date("2026-10-02T00:00:00.000Z") },
        { cacheHit: true, source: "cache", costUsd: 0, estimatedCostUsd: 0.015, createdAt: new Date("2026-10-03T00:00:00.000Z") },
        { cacheHit: false, source: "mock", costUsd: 0.02, estimatedCostUsd: 0.02, createdAt: new Date("2026-10-04T00:00:00.000Z") },
        { cacheHit: false, source: "live", costUsd: 9, estimatedCostUsd: 9, createdAt: new Date("2026-09-30T00:00:00.000Z") },
      ],
      month,
    );
    expect(summary.liveSpendUsd).toBe(0.011);
    expect(summary.mockSpendUsd).toBe(0.02);
    expect(summary.cacheHits).toBe(1);
    expect(summary.avoidedSpendUsd).toBe(0.015);
    expect(summary.vendorCalls).toBe(2);
  });

  it("counts an unknown provider cost as its reservation, not as a failed call", () => {
    const month = new Date("2026-10-01T00:00:00.000Z");
    const summary = summarizeSpend(
      [
        {
          cacheHit: false,
          source: "live",
          costUsd: null,
          estimatedCostUsd: 0.25,
          costState: "unknown",
          error: null,
          createdAt: new Date("2026-10-02T00:00:00.000Z"),
        },
      ],
      month,
    );
    expect(summary.liveSpendUsd).toBe(0.25);
    expect(summary.vendorCalls).toBe(1);
  });
});
