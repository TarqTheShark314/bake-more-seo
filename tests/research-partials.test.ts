import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { cacheKey } from "@/lib/cache/key";
import { DataForSeoClient } from "@/lib/dataforseo/client";
import { buildMockPayload } from "@/lib/dataforseo/mock";
import { normalizeRankedKeywords } from "@/lib/dataforseo/normalize";
import { domainIntersectionTask, rankedKeywordsTask } from "@/lib/dataforseo/tasks";
import type { IntersectionRow } from "@/lib/dataforseo/types";
import { ensureDemoGsc, RIVERBEND_GSC_ROWS, seedDemoGscProjects } from "@/lib/gsc/demo";
import { DEFAULT_MARKET } from "@/lib/markets";
import { SystemProjectConflict, clientProjects, ensureProspectsProject } from "@/lib/projects/system";
import { loadPortfolio } from "@/lib/reports/load";
import { intersectionTargets } from "@/lib/research/intersection";
import { gscQuickWins } from "@/lib/gsc/quick-wins";
import { handleGscSchedule, handleResearchSchedule } from "@/lib/schedule/http";
import { createMemoryStores } from "@/lib/store/memory";
import type { KeywordGapItemRow } from "@/lib/store/types";
import { runDomainOverview } from "@/lib/research/domain";
import { runRankedKeywords } from "@/lib/research/service";
import { historyBarPct, top3Count } from "@/lib/research/domain-display";
import { describeParams } from "@/lib/research/describe";
import { keywordGapCsv, readKeywordGapCsv, runKeywordGap, saveKeywordGap } from "@/lib/research/keyword-gap";
import { gapScore, isWeakOverlap, mergeGapList } from "@/lib/research/gap";
import {
  hasRankGroupFilter,
  parsePositionWindow,
  positionWindowLabel,
  rankGroupFilters,
} from "@/lib/research/position";

function row(partial: Partial<IntersectionRow> & Pick<IntersectionRow, "keyword">): IntersectionRow {
  return {
    searchVolume: null,
    keywordDifficulty: null,
    cpc: null,
    competitionLevel: null,
    intent: null,
    target1Position: null,
    target1Url: null,
    target1Etv: null,
    target2Position: null,
    target2Url: null,
    target2Etv: null,
    ...partial,
  };
}

describe("gap score and weak filter", () => {
  it("divides volume by keyword difficulty and uses 1 when difficulty is missing or below 1", () => {
    expect(gapScore(1000, 20)).toBe(50);
    expect(gapScore(1000, 0)).toBe(1000);
    expect(gapScore(1000, null)).toBe(1000);
    expect(gapScore(null, 20)).toBeNull();
    expect(gapScore(1, 3)).toBe(0.3333);
  });

  it("keeps a row only when our position is a number greater than their position", () => {
    expect(isWeakOverlap({ target1Position: 14, target2Position: 4 })).toBe(true);
    expect(isWeakOverlap({ target1Position: 4, target2Position: 14 })).toBe(false);
    expect(isWeakOverlap({ target1Position: 8, target2Position: 8 })).toBe(false);
    expect(isWeakOverlap({ target1Position: null, target2Position: 4 })).toBe(false);
    expect(isWeakOverlap({ target1Position: 14, target2Position: null })).toBe(false);
  });

  it("merges pecan pie from the earlier competitor and keeps a keyword on both lists", () => {
    const groups = [
      {
        domain: "a.example",
        rows: [row({ keyword: "Pecan Pie", searchVolume: 1000, keywordDifficulty: 20, intent: "commercial", target1Position: 3, target1Url: "https://a.example/pecan" })],
      },
      {
        domain: "b.example",
        rows: [row({ keyword: "pecan pie", searchVolume: 1000, keywordDifficulty: 25, intent: "informational", target1Position: 8, target1Url: "https://b.example/pecan" })],
      },
    ];
    const missing = mergeGapList("missing", groups);
    expect(missing).toHaveLength(1);
    expect(missing[0]).toMatchObject({
      list: "missing",
      keyword: "Pecan Pie",
      searchVolume: 1000,
      keywordDifficulty: 20,
      intent: "commercial",
      ourPosition: null,
      bestCompetitor: "a.example",
      bestCompetitorPosition: 3,
      score: 50,
      competitors: [
        { domain: "a.example", position: 3, url: "https://a.example/pecan" },
        { domain: "b.example", position: 8, url: "https://b.example/pecan" },
      ],
    });

    const weak = mergeGapList("weak", [
      {
        domain: "a.example",
        rows: [row({ keyword: "pecan pie", searchVolume: 1000, keywordDifficulty: 20, target1Position: 9, target2Position: 3, target2Url: "https://a.example/pecan" })],
      },
    ]);
    expect(weak[0]).toMatchObject({ list: "weak", ourPosition: 9, bestCompetitor: "a.example", bestCompetitorPosition: 3 });
    expect(missing.map((item) => item.keyword.toLowerCase())).toEqual(["pecan pie"]);
    expect(weak.map((item) => item.keyword)).toEqual(["pecan pie"]);
  });

  it("sorts null scores last and breaks a volume tie with saved competitor order", () => {
    const merged = mergeGapList("missing", [
      { domain: "a.example", rows: [row({ keyword: "zeta", searchVolume: null, keywordDifficulty: 10, target1Position: 4 })] },
      { domain: "b.example", rows: [row({ keyword: "alpha", searchVolume: 10, keywordDifficulty: 10, target1Position: 2 })] },
    ]);
    expect(merged.map((item) => item.keyword)).toEqual(["alpha", "zeta"]);
    expect(merged[1]?.score).toBeNull();
  });
});

describe("position window", () => {
  it("omits Any, pins 4–20, and rejects an inverted custom window", () => {
    expect(parsePositionWindow("any", "", "")).toEqual({ ok: true });
    expect(parsePositionWindow("4-20", "", "")).toEqual({ ok: true, position: { min: 4, max: 20 } });
    expect(parsePositionWindow("custom", "8", "12")).toEqual({ ok: true, position: { min: 8, max: 12 } });
    expect(parsePositionWindow("custom", "12", "8").ok).toBe(false);
    expect(parsePositionWindow("custom", "0", "10").ok).toBe(false);
    expect(parsePositionWindow("custom", "1.5", "10").ok).toBe(false);
    expect(parsePositionWindow("custom", "1", "101").ok).toBe(false);
  });

  it("builds the rank_group filter pair and reads it back", () => {
    const filters = rankGroupFilters({ min: 4, max: 20 });
    expect(filters).toEqual([
      "ranked_serp_element.serp_item.rank_group",
      ">=",
      4,
      "and",
      "ranked_serp_element.serp_item.rank_group",
      "<=",
      20,
    ]);
    expect(hasRankGroupFilter({ filters })).toBe(true);
    expect(hasRankGroupFilter({ target: "riverbend.example" })).toBe(false);
    expect(positionWindowLabel({ filters })).toBe("positions 4–20");
  });
});

describe("research partials stores", () => {
  it("stores a system project, collapses null GSC pages, and keeps two gap keywords that differ only by case", async () => {
    const stores = createMemoryStores();
    const client = await stores.projects.create({
      name: "Riverbend",
      primaryDomain: "riverbend.example",
      competitorDomains: ["homeschoolhive.example"],
      monthlyApiBudgetUsd: 40,
    });
    expect(client.systemKey).toBeNull();
    expect(client.gscProperty).toBeNull();

    const prospects = await stores.projects.insertSystemProject({
      systemKey: "prospects",
      name: "Prospects",
      primaryDomain: "prospects.example",
      competitorDomains: [],
      monthlyApiBudgetUsd: 20,
      crawlPageCap: 1,
      gscProperty: null,
    });
    await expect(stores.projects.insertSystemProject({
      systemKey: "prospects",
      name: "Other",
      primaryDomain: "other.example",
      competitorDomains: [],
      monthlyApiBudgetUsd: 20,
      crawlPageCap: 1,
      gscProperty: null,
    })).rejects.toBeInstanceOf(SystemProjectConflict);
    expect(await stores.projects.getBySystemKey("prospects")).toMatchObject({ id: prospects.id, name: "Prospects" });
    const refused = await stores.projects.update(prospects.id, {
      name: "Renamed",
      primaryDomain: prospects.primaryDomain,
      competitorDomains: [],
      monthlyApiBudgetUsd: 20,
      crawlPageCap: 1,
    });
    expect(refused).toBeNull();
    expect((await stores.projects.get(prospects.id))?.name).toBe("Prospects");
    expect(await stores.projects.delete(prospects.id)).toBe(false);

    await stores.projects.update(client.id, {
      name: client.name,
      primaryDomain: client.primaryDomain,
      competitorDomains: client.competitorDomains,
      monthlyApiBudgetUsd: 40,
      gscProperty: "sc-domain:riverbend.example",
    });
    expect(await stores.projects.getByGscProperty("sc-domain:riverbend.example")).toMatchObject({ id: client.id });

    expect(await stores.gsc.upsertRows(client.id, "2026-10", [
      { query: "apple pie near me", page: null, clicks: 40, impressions: 900, ctr: 40 / 900, position: 6.2 },
    ])).toBe(1);
    expect(await stores.gsc.upsertRows(client.id, "2026-10", [
      { query: "apple pie near me", page: null, clicks: 41, impressions: 900, ctr: 41 / 900, position: 6.2 },
    ])).toBe(1);
    const rows = await stores.gsc.listPeriod(client.id, "2026-10");
    expect(rows).toHaveLength(1);
    expect(rows[0]?.clicks).toBe(41);
    expect(await stores.gsc.latestPeriod(client.id)).toBe("2026-10");

    const run = await stores.keywordGaps.insertRun({
      projectId: client.id,
      competitors: ["homeschoolhive.example"],
      locationCode: 2840,
      languageCode: "en",
      limit: 50,
      createdAt: new Date("2026-10-02T00:00:00.000Z"),
      items: [
        {
          list: "missing",
          keyword: "Pie",
          searchVolume: 10,
          keywordDifficulty: 2,
          intent: null,
          ourPosition: null,
          bestCompetitor: "homeschoolhive.example",
          bestCompetitorPosition: 3,
          competitors: [{ domain: "homeschoolhive.example", position: 3, url: null }],
          score: 5,
        },
      ],
    });
    await expect(stores.keywordGaps.insertRun({
      projectId: client.id,
      competitors: ["homeschoolhive.example"],
      locationCode: 2840,
      languageCode: "en",
      limit: 50,
      createdAt: new Date("2026-10-03T00:00:00.000Z"),
      items: [
        {
          list: "missing",
          keyword: "Pie",
          searchVolume: 10,
          keywordDifficulty: 2,
          intent: null,
          ourPosition: null,
          bestCompetitor: "homeschoolhive.example",
          bestCompetitorPosition: 3,
          competitors: [{ domain: "homeschoolhive.example", position: 3, url: null }],
          score: 5,
        },
        {
          list: "missing",
          keyword: "pie",
          searchVolume: 11,
          keywordDifficulty: 2,
          intent: null,
          ourPosition: null,
          bestCompetitor: "homeschoolhive.example",
          bestCompetitorPosition: 4,
          competitors: [{ domain: "homeschoolhive.example", position: 4, url: null }],
          score: 5.5,
        },
      ],
    })).rejects.toThrow(/keyword/i);
    expect((await stores.keywordGaps.latestRun(client.id))?.id).toBe(run.id);
    expect(await stores.projects.delete(client.id)).toBe(true);
    expect(await stores.keywordGaps.getRun(client.id, run.id)).toBeNull();
    expect(await stores.gsc.countRows(client.id)).toBe(0);
  });
});

describe("ranked keywords window", () => {
  it("leaves the unfiltered Riverbend list on rank 1 and returns ranks 4 through 8 for window 4–20", () => {
    const open = rankedKeywordsTask({ target: "riverbend.example", market: DEFAULT_MARKET, limit: 50 });
    expect(open).not.toHaveProperty("filters");
    const openRows = normalizeRankedKeywords(buildMockPayload("labs.ranked_keywords", open)).rows;
    expect(openRows.length).toBeGreaterThan(0);
    expect(openRows[0]?.position).toBe(1);

    const windowed = rankedKeywordsTask({ target: "riverbend.example", market: DEFAULT_MARKET, limit: 50, position: { min: 4, max: 20 } });
    const rows = normalizeRankedKeywords(buildMockPayload("labs.ranked_keywords", windowed)).rows;
    expect(rows.map((row) => row.position)).toEqual([4, 5, 6, 7, 8]);
    expect(describeParams(windowed)).toContain("positions 4–20");
  });
});

function mockClient() {
  return new DataForSeoClient({ config: { mode: "mock", reason: "explicit" }, fetchImpl: async () => { throw new Error("mock mode must not fetch"); } });
}

describe("keyword gap run and csv", () => {
  it("saves from cache without a vendor call and quotes a formula keyword on the 101st row", async () => {
    const stores = createMemoryStores();
    const project = await stores.projects.create({
      name: "Riverbend",
      primaryDomain: "riverbend.example",
      competitorDomains: ["homeschoolhive.example"],
      monthlyApiBudgetUsd: 40,
    });
    const client = mockClient();
    const spy = vi.spyOn(client, "post");
    const ctx = { stores, client, budgetSource: "mock" as const, now: new Date("2026-10-02T00:00:00.000Z") };
    const input = {
      projectId: project.id,
      primaryDomain: project.primaryDomain,
      competitors: ["homeschoolhive.example"],
      market: DEFAULT_MARKET,
      limit: 50,
      refresh: false,
    };
    const first = await runKeywordGap(ctx, input);
    expect(spy).toHaveBeenCalledTimes(2);
    expect(first.error).toBeNull();
    expect(first.weak.rows.some((row) => row.keyword === "riverbend weak spot")).toBe(true);
    const spendAfterRun = (await stores.spend.list(project.id, 20)).length;
    spy.mockClear();
    const saved = await saveKeywordGap(stores, { ...input, now: ctx.now });
    expect(saved.ok).toBe(true);
    expect(spy).not.toHaveBeenCalled();
    expect((await stores.spend.list(project.id, 20)).length).toBe(spendAfterRun);
    if (!saved.ok) return;
    const csv = await readKeywordGapCsv(stores, project.id, saved.runId);
    expect(csv.status).toBe(200);
    if (csv.status !== 200) return;
    expect(csv.filename).toBe("keyword-gap-riverbend.example-20261002.csv");

    const missing = await saveKeywordGap(stores, {
      ...input,
      competitors: ["not-saved.example"],
      now: ctx.now,
    });
    expect(missing).toEqual({ ok: false, error: "Run the gap again before saving." });
    expect(await stores.keywordGaps.latestRun(project.id)).toMatchObject({ id: saved.runId });

    const items: KeywordGapItemRow[] = Array.from({ length: 101 }, (_, index) => ({
      id: `item-${index}`,
      runId: "run",
      projectId: project.id,
      list: "missing" as const,
      keyword: index === 100 ? "=cmd" : `keyword ${String(index).padStart(3, "0")}`,
      searchVolume: 101 - index,
      keywordDifficulty: 1,
      intent: null,
      ourPosition: null,
      bestCompetitor: "homeschoolhive.example",
      bestCompetitorPosition: 3,
      competitors: [{ domain: "homeschoolhive.example", position: 3, url: null }],
      score: 101 - index,
    }));
    const body = keywordGapCsv(items);
    const lines = body.trim().split("\n");
    expect(lines).toHaveLength(102);
    expect(lines[101]).toContain("'=cmd");
    expect(lines[0]).toBe("list,keyword,search_volume,keyword_difficulty,intent,our_position,best_competitor,best_competitor_position,score,competitor_positions");
  });

  it("does not merge when one call has an error and no rows", async () => {
    const stores = createMemoryStores();
    const project = await stores.projects.create({
      name: "Broke",
      primaryDomain: "riverbend.example",
      competitorDomains: ["homeschoolhive.example"],
      monthlyApiBudgetUsd: 0,
    });
    const client = mockClient();
    const spy = vi.spyOn(client, "post");
    const result = await runKeywordGap(
      { stores, client, budgetSource: "mock", now: new Date("2026-10-02T00:00:00.000Z") },
      {
        projectId: project.id,
        primaryDomain: project.primaryDomain,
        competitors: ["homeschoolhive.example"],
        market: DEFAULT_MARKET,
        limit: 50,
        refresh: false,
      },
    );
    expect(spy).not.toHaveBeenCalled();
    expect(result.error).toMatch(/Monthly API budget/);
    expect(result.missing.rows).toEqual([]);
    expect(result.weak.rows).toEqual([]);
  });
});

describe("prospects project", () => {
  it("is idempotent and drops out of the directory, reports, and schedule selection", async () => {
    const stores = createMemoryStores();
    const first = await ensureProspectsProject(stores);
    const second = await ensureProspectsProject(stores);
    expect(second.id).toBe(first.id);
    expect(first).toMatchObject({
      systemKey: "prospects",
      name: "Prospects",
      primaryDomain: "prospects.example",
      competitorDomains: [],
      monthlyApiBudgetUsd: 20,
      crawlPageCap: 1,
      gscProperty: null,
    });
    const client = await stores.projects.create({
      name: "Riverbend",
      primaryDomain: "riverbend.example",
      competitorDomains: [],
      monthlyApiBudgetUsd: 40,
    });
    expect(clientProjects(await stores.projects.list()).map((project) => project.id)).toEqual([client.id]);
    const now = new Date("2026-10-02T00:00:00.000Z");
    await stores.spend.record({
      projectId: first.id,
      endpoint: "labs.ranked_keywords",
      cacheHit: false,
      stale: false,
      budgetBlocked: true,
      costUsd: 0,
      estimatedCostUsd: 4,
      source: "mock",
      error: "budget",
      createdAt: now,
    });
    await stores.spend.record({
      projectId: first.id,
      endpoint: "labs.keyword_ideas",
      cacheHit: false,
      stale: false,
      budgetBlocked: false,
      costUsd: 9,
      estimatedCostUsd: 9,
      source: "mock",
      error: null,
      createdAt: now,
    });
    await stores.spend.record({
      projectId: client.id,
      endpoint: "labs.ranked_keywords",
      cacheHit: false,
      stale: false,
      budgetBlocked: false,
      costUsd: 1.25,
      estimatedCostUsd: 1.25,
      source: "live",
      error: null,
      createdAt: now,
    });
    const portfolio = await loadPortfolio(stores, now, "live");
    expect(portfolio.rows.map((row) => row.project.id)).toEqual([client.id]);
    expect(portfolio.budgetStops).toBe(0);
    expect(portfolio.account.liveSpendUsd).toBe(1.25);
    expect(portfolio.account.mockSpendUsd).toBe(0);
    expect(portfolio.account.projects).toBe(1);

    const denied = await handleResearchSchedule({
      env: { SCHEDULE_SECRET: "secret", DATAFORSEO_MODE: "mock" },
      authorization: "Bearer secret",
      body: { projectId: first.id },
      stores,
      client: mockClient(),
      budgetSource: "mock",
      now: new Date("2026-10-02T00:00:00.000Z"),
    });
    expect(denied).toMatchObject({ status: 404, body: { error: "Project not found." } });
  });
});

describe("gsc ingest and quick wins", () => {
  it("keeps positions 4 through 20, keeps each query and page, and ignores DataForSEO mode", async () => {
    const stores = createMemoryStores();
    const project = await stores.projects.create({
      name: "Riverbend",
      primaryDomain: "riverbend.example",
      competitorDomains: [],
      monthlyApiBudgetUsd: 40,
      gscProperty: "sc-domain:riverbend.example",
    });
    const seeded = await ensureDemoGsc(stores, project);
    expect(seeded).toBe(true);
    const again = await ensureDemoGsc(stores, (await stores.projects.get(project.id))!);
    expect(again).toBe(false);
    expect(await stores.gsc.countRows(project.id)).toBe(RIVERBEND_GSC_ROWS.length);
    const wins = gscQuickWins(await stores.gsc.listPeriod(project.id, "2026-10"));
    expect(wins.map((row) => row.query)).toEqual(["apple pie near me", "pecan pie", "order pumpkin pie", "pie shop"]);
    expect(wins.some((row) => row.query === "bakery")).toBe(false);

    const secret = { SCHEDULE_SECRET: "secret", DATAFORSEO_MODE: "live" };
    const row = { query: "apple pie near me", page: "https://riverbend.example/order", clicks: 40, impressions: 900, ctr: 40 / 900, position: 6.2 };
    expect((await handleGscSchedule({ env: {}, authorization: "Bearer secret", body: { projectId: project.id, period: "2026-10", rows: [row] }, stores })).status).toBe(503);
    expect((await handleGscSchedule({ env: secret, authorization: "Bearer wrong", body: { projectId: project.id, period: "2026-10", rows: [row] }, stores })).status).toBe(401);
    const updated = await handleGscSchedule({
      env: secret,
      authorization: "Bearer secret",
      body: { projectId: project.id, period: "2026-10", rows: [{ ...row, clicks: 55 }] },
      stores,
    });
    expect(updated).toMatchObject({ status: 200, body: { ok: true, projectId: project.id, period: "2026-10", upserted: 1 } });
    expect((await stores.gsc.listPeriod(project.id, "2026-10")).find((item) => item.query === "apple pie near me" && item.page === row.page)?.clicks).toBe(55);
    expect(await stores.spend.list(project.id, 10)).toEqual([]);

    const before = await stores.gsc.countRows(project.id);
    const invalid = await handleGscSchedule({
      env: secret,
      authorization: "Bearer secret",
      body: { projectId: project.id, period: "2026-10", rows: [{ ...row, clicks: -1 }] },
      stores,
    });
    expect(invalid.status).toBe(400);
    expect(await stores.gsc.countRows(project.id)).toBe(before);

    expect((await handleGscSchedule({ env: secret, authorization: "Bearer secret", body: { projectId: crypto.randomUUID(), period: "2026-10", rows: [row] }, stores })).status).toBe(404);
    const prospects = await ensureProspectsProject(stores);
    const refused = await handleGscSchedule({
      env: secret,
      authorization: "Bearer secret",
      body: { projectId: prospects.id, period: "2026-10", rows: [row] },
      stores,
    });
    expect(refused).toMatchObject({ status: 400, body: { error: "The Prospects project does not accept Search Console rows." } });
    expect(await stores.gsc.countRows(prospects.id)).toBe(0);
    const both = await handleGscSchedule({
      env: secret,
      authorization: "Bearer secret",
      body: { projectId: project.id, gscProperty: "sc-domain:riverbend.example", period: "2026-10", rows: [row] },
      stores,
    });
    expect(both).toMatchObject({ status: 400, body: { error: "Send projectId or gscProperty, not both." } });

    const bothPages = gscQuickWins([
      { id: "a", projectId: project.id, period: "2026-10", query: "pecan pie", page: "https://riverbend.example/a", clicks: 4, impressions: 40, ctr: 0.1, position: 8, source: "manual" },
      { id: "b", projectId: project.id, period: "2026-10", query: "pecan pie", page: "https://riverbend.example/b", clicks: 2, impressions: 50, ctr: 0.04, position: 9, source: "manual" },
    ]);
    expect(bothPages.map((row) => row.page)).toEqual(["https://riverbend.example/b", "https://riverbend.example/a"]);
  });
});

describe("domain overview run", () => {
  it("writes the four panels on the Prospects id and stops before any call when the sum does not fit", async () => {
    const stores = createMemoryStores();
    const prospects = await ensureProspectsProject(stores);
    const client = mockClient();
    const spy = vi.spyOn(client, "post");
    const ran = await runDomainOverview(
      { stores, client, budgetSource: "mock", now: new Date("2026-10-02T00:00:00.000Z") },
      { projectId: prospects.id, target: "bakery.example", market: DEFAULT_MARKET, refresh: false },
    );
    expect(spy).toHaveBeenCalledTimes(4);
    expect(ran.overview.rows[0]).toMatchObject({ organicCount: 100 + "bakery".length, target: "bakery.example" });
    expect((await stores.cache.latest(prospects.id, "labs.domain_rank_overview"))?.projectId).toBe(prospects.id);
    expect(top3Count(ran.overview.rows[0])).toBe(3);
    expect(historyBarPct(0, 0)).toBe(0);
    expect(historyBarPct(100, null)).toBe(0);
    expect(historyBarPct(50, 100)).toBe(50);

    const tight = await stores.projects.create({
      name: "Tight",
      primaryDomain: "tight.example",
      competitorDomains: [],
      monthlyApiBudgetUsd: 0.01,
    });
    spy.mockClear();
    const stopped = await runDomainOverview(
      { stores, client, budgetSource: "mock", now: new Date("2026-10-02T00:00:00.000Z") },
      { projectId: tight.id, target: "tight.example", market: DEFAULT_MARKET, refresh: false },
    );
    expect(spy).not.toHaveBeenCalled();
    expect(stopped.overview.budgetBlocked).toBe(true);
    expect(stopped.history.budgetBlocked).toBe(true);
    expect(stopped.pages.budgetBlocked).toBe(true);
    expect(stopped.keywords.budgetBlocked).toBe(true);
  });
});

describe("labs quick wins", () => {
  it("asks for the primary domain at positions 4–20 and limit 50", async () => {
    const stores = createMemoryStores();
    const project = await stores.projects.create({
      name: "Riverbend",
      primaryDomain: "riverbend.example",
      competitorDomains: ["homeschoolhive.example"],
      monthlyApiBudgetUsd: 40,
    });
    const client = mockClient();
    const spy = vi.spyOn(client, "post");
    const outcome = await runRankedKeywords(
      { stores, client, budgetSource: "mock", now: new Date("2026-10-02T00:00:00.000Z") },
      { projectId: project.id, target: project.primaryDomain, market: DEFAULT_MARKET, limit: 50, position: { min: 4, max: 20 }, refresh: false },
    );
    expect(spy).toHaveBeenCalledTimes(1);
    const task = spy.mock.calls[0]?.[1] as { target?: string; limit?: number; filters?: unknown };
    expect(task.target).toBe("riverbend.example");
    expect(task.limit).toBe(50);
    expect(task.filters).toEqual(rankGroupFilters({ min: 4, max: 20 }));
    expect(outcome.rows.map((row) => row.position)).toEqual([4, 5, 6, 7, 8]);
  });
});

describe("saved gap reload", () => {
  it("returns the stored missing and weak rows from the latest run", async () => {
    const stores = createMemoryStores();
    const project = await stores.projects.create({
      name: "Riverbend",
      primaryDomain: "riverbend.example",
      competitorDomains: ["homeschoolhive.example"],
      monthlyApiBudgetUsd: 40,
    });
    const client = mockClient();
    const ctx = { stores, client, budgetSource: "mock" as const, now: new Date("2026-10-02T00:00:00.000Z") };
    const input = { projectId: project.id, primaryDomain: project.primaryDomain, competitors: ["homeschoolhive.example"], market: DEFAULT_MARKET, limit: 50, refresh: false };
    await runKeywordGap(ctx, input);
    const saved = await saveKeywordGap(stores, { ...input, now: ctx.now });
    expect(saved.ok).toBe(true);
    const latest = await stores.keywordGaps.latestRun(project.id);
    expect(latest?.items.some((item) => item.list === "weak" && item.keyword === "riverbend weak spot")).toBe(true);
    expect(latest?.items.some((item) => item.list === "missing")).toBe(true);
  });
});

describe("mock research partials for Riverbend", () => {
  it("runs overview, gap, and GSC quick wins while the example env stays mock", async () => {
    const example = readFileSync(".env.example", "utf8");
    expect(example).toMatch(/^DATAFORSEO_MODE=mock$/m);
    expect(example).toMatch(/^AUDIT_MODE=mock$/m);

    const stores = createMemoryStores();
    const project = await stores.projects.create({
      name: "Riverbend (demo)",
      primaryDomain: "riverbend.example",
      competitorDomains: ["homeschoolhive.example"],
      monthlyApiBudgetUsd: 40,
    });
    await ensureDemoGsc(stores, project);
    const wins = gscQuickWins(await stores.gsc.listPeriod(project.id, "2026-10"));
    expect(wins.map((row) => row.query)).toEqual(["apple pie near me", "pecan pie", "order pumpkin pie", "pie shop"]);

    const client = mockClient();
    const overview = await runDomainOverview(
      { stores, client, budgetSource: "mock", now: new Date("2026-10-02T00:00:00.000Z") },
      { projectId: project.id, target: project.primaryDomain, market: DEFAULT_MARKET, refresh: false },
    );
    expect(overview.overview.rows[0]).toMatchObject({ organicCount: 244, organicEtv: 1275 });
    expect(overview.history.rows).toHaveLength(12);
    expect(overview.pages.rows.length).toBeGreaterThan(0);
    expect(overview.keywords.rows[0]?.position).toBe(1);

    const gap = await runKeywordGap(
      { stores, client, budgetSource: "mock", now: new Date("2026-10-02T00:00:00.000Z") },
      { projectId: project.id, primaryDomain: project.primaryDomain, competitors: ["homeschoolhive.example"], market: DEFAULT_MARKET, limit: 50, refresh: false },
    );
    expect(gap.missing.rows.length).toBeGreaterThan(0);
    expect(gap.weak.rows.some((row) => row.keyword === "riverbend weak spot")).toBe(true);
    const prospects = await ensureProspectsProject(stores);
    expect(clientProjects([project, prospects]).map((item) => item.name)).toEqual(["Riverbend (demo)"]);
  });

  it("seeds GSC quick wins on riverbendcattlecompany.com and leaves an existing snapshot alone", async () => {
    const stores = createMemoryStores();
    const project = await stores.projects.create({
      name: "Riverbend Cattle Company",
      primaryDomain: "riverbendcattlecompany.com",
      competitorDomains: ["homeschoolhive.com"],
      monthlyApiBudgetUsd: 10,
    });
    expect(project.gscProperty).toBeNull();
    const seeded = await seedDemoGscProjects(stores);
    expect(seeded).toEqual({ seeded: ["riverbendcattlecompany.com"], skipped: [], missing: ["riverbend.example"], blocked: false });
    const saved = await stores.projects.get(project.id);
    expect(saved?.gscProperty).toBe("sc-domain:riverbendcattlecompany.com");
    const wins = gscQuickWins(await stores.gsc.listPeriod(project.id, "2026-10"));
    expect(wins.map((row) => row.query)).toEqual(["apple pie near me", "pecan pie", "order pumpkin pie", "pie shop"]);
    expect(wins.some((row) => row.query === "bakery")).toBe(false);
    expect(wins.find((row) => row.query === "apple pie near me")?.page).toBe("https://riverbendcattlecompany.com/order");
    expect(await ensureDemoGsc(stores, saved!)).toBe(false);
    expect(await seedDemoGscProjects(stores)).toEqual({ seeded: [], skipped: ["riverbendcattlecompany.com"], missing: ["riverbend.example"], blocked: false });
    expect(await stores.projects.list()).toHaveLength(1);
  });

  it("reuses a stored overlap snapshot for the weak list instead of buying it again", async () => {
    const stores = createMemoryStores();
    const project = await stores.projects.create({
      name: "Riverbend Cattle Company",
      primaryDomain: "riverbendcattlecompany.com",
      competitorDomains: ["homeschoolhive.com"],
      monthlyApiBudgetUsd: 40,
    });
    const targets = intersectionTargets(project.primaryDomain, "homeschoolhive.com", true);
    const overlapTask = domainIntersectionTask({ ...targets, intersections: true, market: DEFAULT_MARKET, limit: 50 });
    const { hash, canonical } = cacheKey("labs.domain_intersection", overlapTask);
    const now = new Date("2026-11-02T20:00:00.000Z");
    await stores.cache.upsert({
      projectId: project.id,
      endpoint: "labs.domain_intersection",
      paramsHash: hash,
      params: canonical,
      rawPayload: { version: "pre-weak-spot" },
      rows: ["riverbendcattlecompany homeschoolhive", "compare riverbendcattlecompany and homeschoolhive", "riverbendcattlecompany alternative", "homeschoolhive alternative"].map((keyword, index) =>
        row({ keyword, searchVolume: 100, keywordDifficulty: 20, target1Position: index + 2, target2Position: index + 5 }),
      ),
      meta: { totalCount: 4, itemsCount: 4 },
      costUsd: 0.015,
      source: "mock",
      fetchedAt: now,
      expiresAt: new Date(now.getTime() + 14 * 24 * 60 * 60 * 1000),
    });
    const client = mockClient();
    const spy = vi.spyOn(client, "post");
    const input = {
      projectId: project.id,
      primaryDomain: project.primaryDomain,
      competitors: ["homeschoolhive.com"],
      market: DEFAULT_MARKET,
      limit: 50,
      refresh: false,
    };
    const gap = await runKeywordGap({ stores, client, budgetSource: "mock", now }, input);
    expect(spy).not.toHaveBeenCalledWith("labs.domain_intersection", expect.objectContaining({ intersections: true, target1: "riverbendcattlecompany.com", target2: "homeschoolhive.com" }));
    expect(gap.missing.rows.map((item) => item.keyword).sort()).toEqual([
      "homeschoolhive case study",
      "homeschoolhive exclusive guide",
      "homeschoolhive features",
      "switch from riverbendcattlecompany",
    ]);
    expect(gap.weak.rows.some((item) => item.keyword === "riverbendcattlecompany weak spot")).toBe(false);
    const saved = await saveKeywordGap(stores, { ...input, now });
    expect(saved.ok).toBe(true);
    if (!saved.ok) return;
    const csv = await readKeywordGapCsv(stores, project.id, saved.runId);
    expect(csv.status).toBe(200);
    if (csv.status !== 200) return;
    expect(csv.csv).not.toContain("weak,riverbendcattlecompany weak spot,");
    expect(csv.csv).toContain("missing,homeschoolhive case study,");
    expect(csv.filename).toBe("keyword-gap-riverbendcattlecompany.com-20261102.csv");
  });
});