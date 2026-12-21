import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: () => undefined, replace: () => undefined }),
}));

import { RankWorkspace, type RankPageSnapshot } from "@/components/rank-workspace";
import { estimateLiveOrganic } from "@/lib/cost/estimates";
import { weekStamp } from "@/lib/ranks/mock-serp";
import { currentWeekPurchaseCounts } from "@/lib/ranks/present";
import { RANK_SERP_EXTRAS } from "@/lib/ranks/serp-flags";

const NOW = new Date("2026-12-16T16:06:00.000Z");
const PROJECT = "6feaada2-12b8-4c55-93fb-544add06a7b2";

describe("ranks page purchase estimate", () => {
  it("prices three keywords when the only stored snapshot is a previous week", () => {
    const keywords = [
      { keyword: "grass fed beef", device: "desktop" as const, locationCode: 2840 },
      { keyword: "ribeye steak", device: "desktop" as const, locationCode: 2840 },
      { keyword: "brisket", device: "desktop" as const, locationCode: 2840 },
    ];
    const startedAt = new Date("2026-11-09T19:13:00.000Z");
    expect(weekStamp(startedAt)).not.toBe(weekStamp(NOW));
    const counts = currentWeekPurchaseCounts({
      now: NOW,
      keywords,
      checks: [
        {
          id: "nov-9",
          startedAt,
          error: "grass fed beef (desktop): already billed this week and was not bought again.",
        },
      ],
      results: keywords.map((keyword) => ({
        checkId: "nov-9",
        keyword: keyword.keyword,
        locationCode: keyword.locationCode,
        device: keyword.device,
        role: "primary",
      })),
      languageCode: "en",
      billedHashes: [],
    });
    expect(counts.buyableCount).toBe(3);
    expect(counts.refreshBuyableCount).toBe(3);
    expect(estimateLiveOrganic(counts.buyableCount, 100, RANK_SERP_EXTRAS)).toBeCloseTo(0.066, 6);

    const snapshot: RankPageSnapshot = {
      visibilityPct: 0,
      top3: 0,
      top10: 0,
      top20: 0,
      tracked: 3,
      measured: 3,
      unknown: 0,
      coverage: "measured",
      rows: [],
      shareOfVoice: [],
      checkedAt: startedAt.toISOString(),
      priorWeek: true,
      mode: "live",
      locationCode: 2840,
      depth: 100,
      providerNote: null,
    };
    const html = renderToStaticMarkup(
      createElement(RankWorkspace, {
        projectId: PROJECT,
        locationCode: 2840,
        languageCode: "en",
        devices: ["desktop"],
        rankCompetitorDomains: [],
        keywords: keywords.map((keyword) => keyword.keyword),
        buyableCount: counts.buyableCount,
        refreshBuyableCount: counts.refreshBuyableCount,
        snapshot,
        seedKeywords: ["beef"],
        businessSummary: "Sells beef.",
        vendorMode: "live",
      }),
    );
    expect(html).toContain("0.066");
    expect(html).toContain("from a previous week");
    expect(html).not.toContain("nothing to buy");
  });
});