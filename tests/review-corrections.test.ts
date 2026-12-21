import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: () => undefined, replace: () => undefined }),
}));
import { AeoWorkspace, type AeoPageSnapshot } from "@/components/aeo-workspace";
import { RankWorkspace, type RankPageSnapshot } from "@/components/rank-workspace";
import { aeoKpis, deriveMentionSnapshots } from "@/lib/aeo/aggregate";
import { rankSourceForPrompt } from "@/lib/aeo/google-aio";
import { formatCheckedAt } from "@/lib/format";
import { rankAbsenceLabel } from "@/lib/ranks/label";
import { normalizeSerp } from "@/lib/ranks/normalize-serp";

const PROJECT = "00000000-0000-4000-8000-000000000001";

describe("checked-at formatting", () => {
  it("formats a valid ISO timestamp and returns invalid input unchanged", () => {
    const formatted = formatCheckedAt("2026-11-09T19:13:00Z");
    expect(formatted).toContain("2026-11-09 19:13 UTC");
    expect(formatted).not.toContain("Invalid option");
    expect(formatCheckedAt("not-a-date")).toBe("not-a-date");
  });

  it("renders a completed rank snapshot and a failed check without throwing", () => {
    const snapshot: RankPageSnapshot = {
      visibilityPct: 0,
      top3: 0,
      top10: 0,
      top20: 0,
      tracked: 1,
      measured: 1,
      unknown: 0,
      coverage: "measured",
      rows: [
        {
          keyword: "grass fed beef",
          device: "desktop",
          rank: null,
          previousRank: null,
          delta: null,
          url: null,
          organicCount: 10,
          features: { aio: false, snippet: false, localPack: false, paa: true, aioCitedUrl: null },
        },
      ],
      shareOfVoice: [],
      checkedAt: "2026-11-09T19:13:00Z",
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
        keywords: ["grass fed beef"],
        snapshot,
        failedCheck: null,
      }),
    );
    expect(html).toContain("2026-11-09 19:13 UTC");
    expect(html).toContain("Not in top 100");
    const failed = renderToStaticMarkup(
      createElement(RankWorkspace, {
        projectId: PROJECT,
        locationCode: 2840,
        languageCode: "en",
        devices: ["desktop"],
        rankCompetitorDomains: [],
        keywords: ["bake more pies"],
        snapshot: null,
        failedCheck: "DataForSEO returned HTTP 402.",
      }),
    );
    expect(failed).toContain("DataForSEO returned HTTP 402.");
    expect(failed).toContain("Rank check failed");
    expect(failed).not.toContain("No rank check yet");
  });

  it("renders a completed AEO snapshot time", () => {
    const snapshot: AeoPageSnapshot = {
      mentionRatePct: 50,
      citationRatePct: 0,
      enginesCovering: 1,
      enginesMeasured: 2,
      enginesUnknown: 4,
      measuredSlots: 2,
      uncheckedSlots: 4,
      checkedEngines: 2,
      readinessPct: null,
      checkedAt: "2026-11-09T19:13:00Z",
      mode: "live",
      promptCount: 1,
      costUsd: 0.12,
      rows: [],
      engines: [],
    };
    const html = renderToStaticMarkup(
      createElement(AeoWorkspace, {
        projectId: PROJECT,
        primaryDomain: "riverbendcattlecompany.com",
        prompts: [],
        snapshot,
        readiness: null,
        vendorMode: "live",
      }),
    );
    expect(html).toContain("2026-11-09 19:13 UTC");
    expect(html).toContain("4 not checked are excluded");
  });
});

describe("rank absence labels", () => {
  it("uses Not in top 100 only when organic results were returned", () => {
    expect(rankAbsenceLabel({ rank: 1, organicCount: 10, depth: 100 })).toBeNull();
    expect(rankAbsenceLabel({ rank: null, organicCount: 10, depth: 100 })).toBe("Not in top 100");
    expect(rankAbsenceLabel({ rank: null, organicCount: 0, depth: 100 })).toBe("No organic results in the response");
    expect(rankAbsenceLabel({ rank: null, organicCount: null, depth: 100 })).toBe("Coverage was not stored");
    expect(rankAbsenceLabel({ rank: null, organicCount: 4, depth: 10 })).toBe("Depth was not 100");
  });

  it("does not treat an empty or feature-only payload as not in top 100", () => {
    const empty = normalizeSerp(
      {
        status_code: 20000,
        status_message: "Ok.",
        cost: 0.02,
        tasks: [{ id: "empty", status_code: 20000, cost: 0.02, result: [{ items: [] }] }],
      },
      [{ domain: "riverbendcattlecompany.com", role: "primary" }],
    );
    expect(empty.organicCount).toBe(0);
    expect(rankAbsenceLabel({ rank: empty.placements[0]?.rank ?? null, organicCount: empty.organicCount, depth: 100 })).toBe(
      "No organic results in the response",
    );
    const featuresOnly = normalizeSerp(
      {
        status_code: 20000,
        status_message: "Ok.",
        cost: 0.02,
        tasks: [{ status_code: 20000, cost: 0.02, result: [{ items: [{ type: "people_also_ask" }, { type: "ai_overview" }] }] }],
      },
      [{ domain: "riverbendcattlecompany.com", role: "primary" }],
    );
    expect(featuresOnly.organicCount).toBe(0);
    expect(featuresOnly.features.paa).toBe(true);
    expect(() =>
      normalizeSerp(
        {
          status_code: 20000,
          status_message: "Ok.",
          cost: 0,
          tasks: [{ status_code: 40501, status_message: "Invalid Field", result: null }],
        },
        [{ domain: "riverbendcattlecompany.com", role: "primary" }],
      ),
    ).toThrow(/Invalid Field/);
  });
});

describe("AEO measured rates", () => {
  it("excludes not-checked engines from the rate and does not call them mentions", () => {
    const results = [
      { engine: "chatgpt" as const, mentioned: true, citedUrl: "https://riverbendcattlecompany.com/a", origin: "live" as const },
      { engine: "perplexity" as const, mentioned: false, citedUrl: null, origin: "live" as const },
      { engine: "gemini" as const, mentioned: false, citedUrl: null, origin: "error" as const },
      { engine: "claude" as const, mentioned: false, citedUrl: null, origin: "error" as const },
      { engine: "google_aio" as const, mentioned: false, citedUrl: null, origin: "error" as const },
      { engine: "grok" as const, mentioned: false, citedUrl: null, origin: "error" as const },
    ];
    const kpis = aeoKpis({ results, slots: 6, primaryDomain: "riverbendcattlecompany.com" });
    expect(kpis.slots).toBe(2);
    expect(kpis.uncheckedSlots).toBe(4);
    expect(kpis.mentionRatePct).toBe(50);
    expect(kpis.enginesCovering).toBe(1);
    expect(aeoKpis({ results: results.map((row) => ({ ...row, origin: "error" as const })), slots: 6, primaryDomain: "riverbendcattlecompany.com" })).toMatchObject({
      mentionRatePct: null,
      citationRatePct: null,
      slots: 0,
      uncheckedSlots: 6,
    });
    const snapshots = deriveMentionSnapshots(
      results.map((row) => ({ ...row, competitorsNamed: [] })),
      [],
    );
    expect(snapshots.find((row) => row.engine === "grok")?.origin).toBe("unchecked");
    expect(snapshots.find((row) => row.engine === "chatgpt")?.origin).toBe("derived");
  });

  it("does not attach an AI Overview from a different keyword", () => {
    const sources = [{ keyword: "pie", citedUrl: "https://riverbendcattlecompany.com/pie" }];
    expect(rankSourceForPrompt(sources, "Which online cattle farms sell grass-fed beef?")).toBeUndefined();
    expect(rankSourceForPrompt(sources, " pie ")?.citedUrl).toBe("https://riverbendcattlecompany.com/pie");
  });
});
