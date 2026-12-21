import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: () => undefined, replace: () => undefined }),
}));

import { RankWorkspace, type RankPageSnapshot } from "@/components/rank-workspace";
import { estimateLiveOrganic } from "@/lib/cost/estimates";
import { RANK_SERP_EXTRAS } from "@/lib/ranks/serp-flags";
import { billedKeywordKeys, presentRankKeywords, serpFingerprint } from "@/lib/ranks/present";
import type { RankResultLike } from "@/lib/ranks/types";

const PROJECT = "77b7a699-4ed0-424d-9a75-237978a5ec2b";

function primary(keyword: string, rank: number | null, organicCount: number | null): RankResultLike {
  return {
    keyword,
    locationCode: 2840,
    device: "desktop",
    domain: "bakemorepies.com",
    role: "primary",
    rank,
    url: rank ? "https://bakemorepies.com/" : null,
    organicCount,
    serpTop: [],
    features: { aio: false, snippet: false, localPack: false, paa: false, aioCitedUrl: null },
  };
}

describe("rank display", () => {
  it("shows stored ranks and labels a billed keyword that has no row", () => {
    const keywords = [
      { keyword: "video company tampa", device: "desktop" as const, locationCode: 2840 },
      { keyword: "website design tampa", device: "desktop" as const, locationCode: 2840 },
    ];
    const since = new Date("2026-12-14T00:00:00.000Z");
    const billed = billedKeywordKeys({
      keywords,
      languageCode: "en",
      since,
      spend: [
        {
          paramsHash: serpFingerprint("website design tampa", 2840, "en", "desktop"),
          status: "aborted-after-send",
          source: "live",
          cacheHit: false,
          budgetBlocked: false,
          createdAt: new Date("2026-12-14T22:01:00.000Z"),
          costState: "unknown",
        },
      ],
    });
    const presented = presentRankKeywords({
      keywords,
      current: [primary("video company tampa", 4, 10)],
      previous: [],
      primaryDomain: "bakemorepies.com",
      competitors: [],
      billedKeys: billed,
      attemptFailed: true,
      depth: 100,
    });
    const stored = presented.rows.find((row) => row.keyword === "video company tampa");
    const skipped = presented.rows.find((row) => row.keyword === "website design tampa");
    expect(stored?.status).toBe("ranked");
    expect(stored?.rank).toBe(4);
    expect(skipped?.status).toBe("skipped-already-billed");
    expect(skipped?.statusLabel).toBe("Possibly billed (unconfirmed), skipped");
    expect(presented.tracked).toBe(2);
    expect(presented.measured).toBe(1);

    const snapshot: RankPageSnapshot = {
      visibilityPct: presented.visibilityPct,
      top3: presented.top3,
      top10: presented.top10,
      top20: presented.top20,
      tracked: presented.tracked,
      measured: presented.measured,
      unknown: presented.unknown,
      skippedBilled: presented.skippedBilled,
      coverage: presented.coverage,
      rows: presented.rows,
      shareOfVoice: [],
      checkedAt: "2026-12-14T21:05:00.000Z",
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
        keywords: keywords.map((row) => row.keyword),
        buyableCount: 0,
        refreshBuyableCount: 1,
        snapshot,
        failedCheck: "Coverage is stored for 1 of 2 keywords.",
        seedKeywords: ["advertising"],
        businessSummary: "An agency.",
        vendorMode: "live",
      }),
    );
    expect(html).toContain("video company tampa");
    expect(html).toContain("Possibly billed (unconfirmed), skipped");
    expect(html).toContain("Coverage is stored for 1 of 2 keywords.");
    expect(html).not.toContain("No rank check yet");
    expect(html).toContain("May cost");
    expect(html).toContain("nothing to buy");
    expect(estimateLiveOrganic(3, 100, RANK_SERP_EXTRAS)).toBeCloseTo(0.066, 6);
  });
});
