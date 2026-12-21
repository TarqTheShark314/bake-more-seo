import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { cacheKey } from "@/lib/cache/key";
import { ContentBriefWorkspace } from "@/components/content-brief";
import { CompetitorResearch } from "@/components/competitor-research";
import { TrafficResearch } from "@/components/traffic-research";
import { selectWorkingBrief } from "@/lib/content/view";
import { buildCompetitorGapView, gapRunLineage, trafficLineage, trafficScopeNote } from "@/lib/research/compatibility";
import { loadTrafficLookup, trafficFormDefaults } from "@/lib/research/traffic";
import { loadProjectReport } from "@/lib/reports/load";
import { createMemoryStores } from "@/lib/store/memory";
import type { Project, Stores } from "@/lib/store/types";

vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: () => undefined }) }));

const now = new Date("2026-11-09T19:00:00.000Z");
const primary = "riverbendcattlecompany.com";
const saved = ["riverbendranch.com", "riverbendmeats.com", "rb-ranch.com"];
const niche = { seedKeywords: ["grass fed beef", "dry aged beef"], businessSummary: "Cattle farm selling grass-fed beef." };

async function project(stores: Stores): Promise<Project> {
  return stores.projects.create({
    name: "Riverbend",
    primaryDomain: primary,
    competitorDomains: saved,
    monthlyApiBudgetUsd: 10,
    locationCode: 2840,
    languageCode: "en",
    seedKeywords: niche.seedKeywords,
    businessSummary: niche.businessSummary,
  });
}

async function trafficRow(stores: Stores, projectId: string, targets: string[], fetchedAt: string, market = { locationCode: 2840, languageCode: "en" }) {
  const params = { targets, location_code: market.locationCode, language_code: market.languageCode, item_types: ["organic", "paid"] };
  const { hash, canonical } = cacheKey("labs.bulk_traffic_estimation", params);
  await stores.cache.upsert({
    projectId,
    endpoint: "labs.bulk_traffic_estimation",
    paramsHash: hash,
    params: canonical,
    rawPayload: {},
    rows: targets.map((target) => ({ target, organicEtv: 1, organicCount: 1, paidEtv: 0, paidCount: 0 })),
    meta: { totalCount: targets.length, itemsCount: targets.length },
    costUsd: 0.01,
    source: "live",
    fetchedAt: new Date(fetchedAt),
    expiresAt: new Date("2026-11-23T00:00:00.000Z"),
  });
}

describe("traffic lineage", () => {
  const scope = { primaryDomain: primary, competitorDomains: saved, locationCode: 2840, languageCode: "en" };

  it("drops an unsaved compare domain and keeps a saved competitor set as current", () => {
    const foreign = trafficLineage({ targets: [primary, "homeschoolhive.com"], location_code: 2840, language_code: "en" }, scope);
    expect(foreign.lineage).toBe("unreadable");
    expect(foreign.note).toBeNull();
    expect(trafficLineage({ targets: [primary, "riverbendranch.com"], location_code: 2840, language_code: "en" }, scope).lineage).toBe("current");
  });

  it("treats a market change and missing market fields as not current", () => {
    expect(trafficLineage({ targets: [primary], location_code: 2826, language_code: "en" }, scope).lineage).toBe("legacy");
    expect(trafficLineage({ targets: [primary] }, scope).lineage).toBe("legacy");
  });

  it("does not open a newer unsaved compare as the current result", async () => {
    const stores = createMemoryStores();
    const row = await project(stores);
    await trafficRow(stores, row.id, [primary, "riverbendranch.com"], "2026-11-01T00:00:00.000Z");
    await trafficRow(stores, row.id, [primary, "homeschoolhive.com"], "2026-11-04T17:05:00.000Z");
    const other = await stores.projects.create({ name: "Other", primaryDomain: "other.example", competitorDomains: [], monthlyApiBudgetUsd: 10 });
    await trafficRow(stores, other.id, [primary, "homeschoolhive.com"], "2026-11-08T00:00:00.000Z");

    const lookup = await loadTrafficLookup(stores, row.id, scope, now);
    expect(lookup.current?.rows.map((item) => item.target)).toEqual([primary, "riverbendranch.com"]);
    expect(lookup.legacy).toBeNull();
    expect(lookup.legacyNote).toBeNull();
    expect(JSON.stringify(lookup)).not.toContain("homeschoolhive.com");

    const report = await loadProjectReport(stores, row, now, "live");
    const traffic = report.cards.find((card) => card.label === "Traffic");
    expect(traffic?.alignment).toBe("current");
    expect((traffic?.outcome?.rows as Array<{ target: string }>).map((item) => item.target)).toEqual([primary, "riverbendranch.com"]);
    expect(JSON.stringify(traffic)).not.toContain("homeschoolhive.com");
  });

  it("drops a saved estimate that only compared another domain", async () => {
    const stores = createMemoryStores();
    const row = await project(stores);
    await trafficRow(stores, row.id, [primary, "homeschoolhive.com"], "2026-11-04T17:05:00.000Z");
    const lookup = await loadTrafficLookup(stores, row.id, scope, now);
    expect(lookup.current).toBeNull();
    expect(lookup.legacy).toBeNull();
    const report = await loadProjectReport(stores, row, now, "live");
    const traffic = report.cards.find((card) => card.label === "Traffic");
    expect(traffic?.alignment).toBeNull();
    expect(traffic?.outcome).toBeNull();
    expect(JSON.stringify(traffic)).not.toContain("homeschoolhive.com");
  });
});

describe("gap run lineage", () => {
  it("keeps a homeschoolhive run off the current competitor selection", () => {
    const legacy = gapRunLineage(
      {
        competitors: ["homeschoolhive.com"],
        locationCode: 2840,
        languageCode: "en",
        items: [{ bestCompetitor: "homeschoolhive.com", competitors: [{ domain: "homeschoolhive.com" }] }],
      },
      { competitorDomains: saved, locationCode: 2840, languageCode: "en" },
    );
    expect(legacy.lineage).toBe("none");
    expect(legacy.note).toBeNull();
    const current = gapRunLineage(
      {
        competitors: ["riverbendranch.com"],
        locationCode: 2840,
        languageCode: "en",
        items: [{ bestCompetitor: "riverbendranch.com", competitors: [{ domain: "riverbendranch.com" }] }],
      },
      { competitorDomains: saved, locationCode: 2840, languageCode: "en" },
    );
    expect(current.lineage).toBe("current");
  });

  it("rejects a market change and a competitor name that is not on the run", () => {
    expect(
      gapRunLineage(
        { competitors: ["riverbendranch.com"], locationCode: 2826, languageCode: "en", items: [] },
        { competitorDomains: saved, locationCode: 2840, languageCode: "en" },
      ).lineage,
    ).toBe("legacy");
    expect(
      gapRunLineage(
        {
          competitors: ["riverbendranch.com"],
          locationCode: 2840,
          languageCode: "en",
          items: [{ bestCompetitor: "homeschoolhive.com", competitors: [{ domain: "homeschoolhive.com" }] }],
        },
        { competitorDomains: saved, locationCode: 2840, languageCode: "en" },
      ).lineage,
    ).toBe("none");
  });
});

describe("saved gap selection", () => {
  const scope = { competitorDomains: saved, locationCode: 2840, languageCode: "en" };
  const item = (domain: string, keyword: string) => ({
    list: "missing" as const,
    keyword,
    searchVolume: 100,
    keywordDifficulty: 10,
    intent: null,
    ourPosition: null,
    bestCompetitor: domain,
    bestCompetitorPosition: 3,
    competitors: [{ domain, position: 3, url: null }],
    score: 10,
  });

  it("opens the newest compatible saved gap when a newer foreign run exists, and does not borrow a cache mode", () => {
    const older = {
      id: "ranch",
      competitors: ["riverbendranch.com"],
      locationCode: 2840,
      languageCode: "en",
      createdAt: new Date("2026-11-01T00:00:00.000Z"),
      items: [item("riverbendranch.com", "grass fed beef")],
    };
    const newer = {
      id: "hive",
      competitors: ["homeschoolhive.com"],
      locationCode: 2840,
      languageCode: "en",
      createdAt: new Date("2026-11-04T00:00:00.000Z"),
      items: [item("homeschoolhive.com", "apple pie")],
    };
    const view = buildCompetitorGapView([newer, older], scope);
    expect(view.runId).toBe("ranch");
    expect(view.checkedCompetitors).toEqual(["riverbendranch.com"]);
    expect(view.missing?.rows.map((row) => row.keyword)).toEqual(["grass fed beef"]);
    expect(view.missing?.dataSource).toBeNull();
    expect(view.scopeNote).toMatch(/riverbendranch.com/);
    expect(view.scopeNote).toMatch(/riverbendmeats.com/);
    expect(view.scopeNote).toMatch(/not stored/i);
    expect(view.legacy).toBeNull();
    expect(JSON.stringify(view)).not.toContain("homeschoolhive.com");
    expect(JSON.stringify(view)).not.toContain("apple pie");
  });

  it("checks the saved competitor on the form and does not show the foreign run", () => {
    const view = buildCompetitorGapView(
      [
        {
          id: "hive",
          competitors: ["homeschoolhive.com"],
          locationCode: 2840,
          languageCode: "en",
          createdAt: new Date("2026-11-04T00:00:00.000Z"),
          items: [item("homeschoolhive.com", "apple pie")],
        },
        {
          id: "ranch",
          competitors: ["riverbendranch.com"],
          locationCode: 2840,
          languageCode: "en",
          createdAt: new Date("2026-11-01T00:00:00.000Z"),
          items: [item("riverbendranch.com", "grass fed beef")],
        },
      ],
      scope,
    );
    const html = renderToStaticMarkup(
      createElement(CompetitorResearch, {
        projectId: "00000000-0000-4000-8000-000000000001",
        primary,
        competitors: saved,
        overlap: null,
        traffic: null,
        gap: { error: null, missing: view.missing, weak: view.weak, runId: view.runId },
        checkedCompetitors: view.checkedCompetitors,
        gapScopeNote: view.scopeNote,
        legacyGap: view.legacy,
        seedKeywords: niche.seedKeywords,
        businessSummary: niche.businessSummary,
      }),
    );
    expect(html).toContain('checked="" value="riverbendranch.com"');
    expect(html).not.toContain('checked="" value="riverbendmeats.com"');
    expect(html).toContain("Provider mode was not stored");
    expect(html).not.toContain("homeschoolhive.com");
    expect(html).not.toContain(">Live<");
    expect(html).not.toContain("Simulated");
  });
});

describe("traffic query scope", () => {
  const scope = { primaryDomain: primary, competitorDomains: saved, locationCode: 2840, languageCode: "en" };

  it("does not check every saved competitor when the cached estimate compared one of them", () => {
    const params = { targets: [primary, "riverbendranch.com"], location_code: 2840, language_code: "en" };
    expect(trafficFormDefaults({ mode: "project", primaryDomain: primary, competitorDomains: saved, params }).includeCompetitors).toBe(false);
    expect(trafficScopeNote(params, scope)).toMatch(/did not include riverbendmeats.com, rb-ranch.com/);
  });

  it("keeps a partial current estimate and drops a foreign comparison", async () => {
    const stores = createMemoryStores();
    const row = await project(stores);
    await trafficRow(stores, row.id, [primary, "riverbendranch.com"], "2026-11-08T00:00:00.000Z");
    await trafficRow(stores, row.id, [primary, "homeschoolhive.com"], "2026-11-04T00:00:00.000Z");
    const report = await loadProjectReport(stores, row, now, "live");
    const traffic = report.cards.find((card) => card.label === "Traffic");
    expect(traffic?.alignment).toBe("current");
    expect(traffic?.note).toMatch(/did not include/);
    expect(traffic?.note).not.toMatch(/homeschoolhive/);
    const html = renderToStaticMarkup(
      createElement(TrafficResearch, {
        projectId: row.id,
        mode: "project",
        primary,
        competitors: saved,
        marketKey: "2840:en",
        includeCompetitors: false,
        extraDomain: "",
        prospectDomain: "",
        compareDomain: "",
        outcome: (await loadTrafficLookup(stores, row.id, scope, now)).current,
        legacy: (await loadTrafficLookup(stores, row.id, scope, now)).legacy,
        legacyNote: (await loadTrafficLookup(stores, row.id, scope, now)).legacyNote,
        scopeNote: traffic?.note,
      }),
    );
    expect(html).not.toContain("homeschoolhive.com");
    expect(html).toContain("did not include");
    expect(html).toContain('name="includeCompetitors"');
    expect(html.split('name="includeCompetitors"')[1]?.slice(0, 40)).not.toContain("checked");
  });

  it("says a traffic estimate never ran when the only saved comparison is out of scope", () => {
    const html = renderToStaticMarkup(
      createElement(TrafficResearch, {
        projectId: "00000000-0000-4000-8000-000000000001",
        mode: "project",
        primary,
        competitors: saved,
        marketKey: "2840:en",
        includeCompetitors: false,
        extraDomain: "",
        prospectDomain: "",
        compareDomain: "",
        outcome: null,
        legacy: null,
        legacyNote: null,
      }),
    );
    const body = html.replace(/<[^>]+>/g, " ");
    expect(body).toContain("No traffic estimate yet");
    expect(body).not.toContain("homeschoolhive.com");
  });
});

describe("legacy briefs", () => {
  const briefs = [
    { id: "pie", keyword: "apple pie" },
    { id: "beef", keyword: "grass fed beef" },
  ];

  it("does not open an off-niche brief as the current one, and still returns it when asked", () => {
    expect(selectWorkingBrief(briefs, undefined, niche)).toEqual({ brief: briefs[1], explicitOffNiche: false });
    expect(selectWorkingBrief(briefs, "pie", niche)).toEqual({ brief: briefs[0], explicitOffNiche: true });
    expect(selectWorkingBrief([{ id: "pie", keyword: "apple pie" }], undefined, niche).brief).toBeNull();
  });

  it("renders the on-niche brief as current and keeps the off-niche brief in the list", () => {
    const briefs = [
      { id: "pie", keyword: "apple pie", locationCode: 2840, languageCode: "en", status: "complete" as const, createdAt: "2026-11-01T00:00:00.000Z" },
      { id: "beef", keyword: "grass fed beef", locationCode: 2840, languageCode: "en", status: "complete" as const, createdAt: "2026-11-02T00:00:00.000Z" },
    ];
    const open = {
      wordCountTarget: 800,
      fleschTarget: 60,
      relatedKeywords: [],
      outline: [],
      paa: [],
      entities: [],
      faq: [],
      schemaSuggestion: "none" as const,
      rivals: [],
      titleTip: "",
      metaTip: "",
    };
    const current = renderToStaticMarkup(
      createElement(ContentBriefWorkspace, {
        projectId: "00000000-0000-4000-8000-000000000001",
        marketKey: "2840:en",
        briefs,
        selected: { ...briefs[1], ...open },
        scores: [],
        seedKeywords: niche.seedKeywords,
        businessSummary: niche.businessSummary,
      }),
    );
    expect(current).toContain('href="/projects/00000000-0000-4000-8000-000000000001/content?brief=pie"');
    expect(current).toContain("Off-niche, kept");
    expect(current).toContain('aria-current="page"');
    expect(current).toContain("grass fed beef");
    const explicit = renderToStaticMarkup(
      createElement(ContentBriefWorkspace, {
        projectId: "00000000-0000-4000-8000-000000000001",
        marketKey: "2840:en",
        briefs,
        selected: { ...briefs[0], ...open },
        scores: [],
        seedKeywords: niche.seedKeywords,
        businessSummary: niche.businessSummary,
        explicitOffNiche: true,
      }),
    );
    expect(explicit).toContain("does not match the current seeds or summary");
    expect(explicit).toContain("apple pie");
    expect(explicit).toContain("grass fed beef");
  });
});
