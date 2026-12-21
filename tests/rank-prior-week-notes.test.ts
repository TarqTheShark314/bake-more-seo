import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: () => undefined, replace: () => undefined }),
}));

import { RankWorkspace } from "@/components/rank-workspace";
import { estimateLiveOrganic } from "@/lib/cost/estimates";
import { currentWeekPurchaseCounts, markCarriedOver, newestCheckNotes, presentRankKeywords } from "@/lib/ranks/present";
import { RANK_SERP_EXTRAS } from "@/lib/ranks/serp-flags";

const NOW = new Date("2026-12-16T16:06:00.000Z");
const THIS_WEEK = new Date("2026-12-14T22:00:00.000Z");
const LAST_WEEK = new Date("2026-12-13T22:00:00.000Z");

describe("newest rank check notes", () => {
  it("reports a failure from the current ISO week as current", () => {
    const notes = newestCheckNotes({ now: NOW, newest: { status: "failed", error: "HTTP 402", startedAt: THIS_WEEK } });
    expect(notes).toEqual({ failedCheck: "HTTP 402", checkNote: null, failedThisWeek: true });
  });

  it("does not report last week's failure as this week's", () => {
    const notes = newestCheckNotes({ now: NOW, newest: { status: "failed", error: "HTTP 402", startedAt: LAST_WEEK } });
    expect(notes.failedCheck).toBeNull();
    expect(notes.failedThisWeek).toBe(false);
    expect(notes.checkNote).toMatch(/^From a previous week .*HTTP 402$/);
  });

  it("labels last week's note and drops a bare provider note", () => {
    const note = newestCheckNotes({ now: NOW, newest: { status: "completed", error: "Nothing left to buy this week.", startedAt: LAST_WEEK } });
    expect(note.checkNote).toMatch(/^From a previous week /);
    const provider = newestCheckNotes({ now: NOW, newest: { status: "completed", error: "provider: Depth 100.", startedAt: LAST_WEEK } });
    expect(provider.checkNote).toBeNull();
  });
});

describe("carried-over rank rows", () => {
  it("labels stored rows only, and bills Riverbend 3 x $0.022 when stored rows have no tracked keyword id", () => {
    const keywords = ["grass fed beef", "ribeye steak", "brisket"].map((keyword) => ({ keyword, device: "desktop" as const, locationCode: 2840 }));
    const features = { aio: false, snippet: false, localPack: false, paa: false, aioCitedUrl: null };
    const stored = keywords.slice(0, 2).map((row, index) => ({
      ...row,
      checkId: "last-week",
      trackedKeywordId: null,
      domain: "riverbendcattlecompany.com",
      role: "primary" as const,
      rank: index + 4,
      url: null,
      organicCount: 10,
      serpTop: [],
      features,
    }));
    const counts = currentWeekPurchaseCounts({
      now: NOW,
      keywords,
      checks: [{ id: "last-week", startedAt: LAST_WEEK, error: null }],
      results: stored,
      languageCode: "en",
      billedHashes: [],
    });
    expect(counts.buyableCount).toBe(3);
    expect(estimateLiveOrganic(counts.buyableCount, 100, RANK_SERP_EXTRAS)).toBeCloseTo(3 * 0.022, 6);

    const presented = presentRankKeywords({
      keywords,
      current: stored,
      previous: [],
      primaryDomain: "riverbendcattlecompany.com",
      competitors: [],
      billedKeys: new Set(),
      attemptFailed: false,
      depth: 100,
    });
    const rows = markCarriedOver(presented.rows, true);
    expect(rows.filter((row) => row.carriedOver).map((row) => row.keyword).sort()).toEqual(["grass fed beef", "ribeye steak"]);
    expect(markCarriedOver(presented.rows, false).some((row) => row.carriedOver)).toBe(false);

    const html = renderToStaticMarkup(
      createElement(RankWorkspace, {
        projectId: "6feaada2-12b8-4c55-93fb-544add06a7b2",
        locationCode: 2840,
        languageCode: "en",
        devices: ["desktop"],
        rankCompetitorDomains: [],
        keywords: keywords.map((row) => row.keyword),
        buyableCount: counts.buyableCount,
        refreshBuyableCount: counts.refreshBuyableCount,
        snapshot: { ...presented, rows, checkedAt: LAST_WEEK.toISOString(), priorWeek: false, mode: "live", locationCode: 2840, depth: 100, providerNote: null },
        vendorMode: "live",
      }),
    );
    expect(html.match(/from a previous week/g)).toHaveLength(2);
    expect(html).toContain("0.066");
  });
});
