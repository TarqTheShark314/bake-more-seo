import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { DataForSeoClient } from "@/lib/dataforseo/client";
import { aggregateRanks, positionWeight } from "@/lib/ranks/aggregate";
import { hash32, mockOrganicRank, mockSerpFeatures, weekStamp } from "@/lib/ranks/mock-serp";
import { buildMockSerp } from "@/lib/ranks/mock-serp";
import { normalizeSerp } from "@/lib/ranks/normalize-serp";
import { MAX_TRACKED_KEYWORDS } from "@/lib/ranks/defaults";
import { RANK_SCHEDULE_BUDGET_MS, rankWeeklyCapacity, runProjectRankCheck, runScheduledRankBatch } from "@/lib/ranks/run";
import { MAX_ATTEMPTS } from "@/lib/schedule/attempts";
import { parseRankTargets } from "@/lib/ranks/targets";
import { DomainError } from "@/lib/domains";
import type { RankResultLike, SerpOrganicTask } from "@/lib/ranks/types";
import { handleRankSchedule } from "@/lib/schedule/http";
import { createMemoryStores } from "@/lib/store/memory";
import type { Stores } from "@/lib/store/types";

const week = "2026-10-26";
const prior = "2026-10-19";

function row(partial: Partial<RankResultLike> & Pick<RankResultLike, "keyword" | "device" | "domain" | "role" | "rank">): RankResultLike {
  return {
    locationCode: 2840,
    url: partial.rank ? `https://${partial.domain}/x` : null,
    features: { aio: false, snippet: false, localPack: false, paa: false, aioCitedUrl: null },
    organicCount: partial.rank === null ? null : 10,
    ...partial,
  };
}

describe("mock SERP ranks", () => {
  it("pins organic ranks and feature flags for a known week", () => {
    expect(weekStamp(new Date("2026-10-28T12:00:00.000Z"))).toBe(week);
    expect(weekStamp(new Date("2026-10-19T00:00:00.000Z"))).toBe(prior);
    expect(mockOrganicRank({ domain: "riverbend.example", keyword: "apple pie", device: "desktop", weekStamp: prior })).toBe(58);
    expect(mockOrganicRank({ domain: "riverbend.example", keyword: "apple pie", device: "desktop", weekStamp: week })).toBe(36);
    expect(mockOrganicRank({ domain: "homeschoolhive.example", keyword: "apple pie", device: "desktop", weekStamp: week })).toBe(50);
    expect(mockSerpFeatures({ keyword: "apple pie", device: "desktop", weekStamp: week })).toEqual({
      aio: true,
      snippet: true,
      localPack: false,
      paa: false,
    });
    const again = mockOrganicRank({ domain: "riverbend.example", keyword: "apple pie", device: "desktop", weekStamp: week });
    expect(again).toBe(36);
    expect(hash32("apple pie|desktop|2026-10-26") % 5).toBe(0);
  });

  it("normalizes AI Overview, snippet, local pack, and people also ask from one SERP", () => {
    const raw = buildMockSerp(
      { keyword: "apple pie", location_code: 2840, language_code: "en", device: "desktop", depth: 100 },
      { domains: ["riverbend.example", "homeschoolhive.example"], weekStamp: week },
    );
    const normalized = normalizeSerp(raw, [
      { domain: "riverbend.example", role: "primary" },
      { domain: "homeschoolhive.example", role: "competitor" },
    ]);
    expect(normalized.costUsd).toBe(0);
    expect(normalized.features).toMatchObject({ aio: true, snippet: true, localPack: false, paa: false });
    expect(normalized.features.aioCitedUrl).toBeTruthy();
    const primary = normalized.placements.find((item) => item.domain === "riverbend.example");
    expect(primary).toMatchObject({ role: "primary", rank: 36 });
    expect(primary?.url).toBe("https://riverbend.example/apple-pie");
  });

  it("reads a live-shaped envelope that is not the mock builder", () => {
    const normalized = normalizeSerp(
      {
        status_code: 20000,
        status_message: "Ok.",
        cost: 0.002,
        tasks: [
          {
            status_code: 20000,
            cost: 0.002,
            result: [
              {
                items: [
                  {
                    type: "ai_overview",
                    references: [{ url: "https://riverbend.example/cited" }],
                  },
                  { type: "featured_snippet", rank_group: 1 },
                  { type: "local_pack" },
                  { type: "people_also_ask" },
                  {
                    type: "organic",
                    rank_group: 4,
                    domain: "www.riverbend.example",
                    url: "https://www.riverbend.example/pie",
                  },
                ],
              },
            ],
          },
        ],
      },
      [{ domain: "riverbend.example", role: "primary" }],
    );
    expect(normalized.costUsd).toBe(0.002);
    expect(normalized.features).toMatchObject({
      aio: true,
      snippet: true,
      localPack: true,
      paa: true,
      aioCitedUrl: "https://riverbend.example/cited",
    });
    expect(normalized.placements[0]).toMatchObject({ rank: 4, url: "https://www.riverbend.example/pie" });
  });

  it("keeps an organic row DataForSEO restored from Web mode", () => {
    const normalized = normalizeSerp(
      {
        status_code: 20000,
        cost: 0.022,
        tasks: [
          {
            status_code: 20000,
            cost: 0.022,
            result: [
              {
                items: [
                  {
                    type: "organic",
                    rank_group: 2,
                    rank_absolute: 3,
                    domain: "bakemorepies.com",
                    title: "Bake More Pies",
                    url: "https://bakemorepies.com/agency",
                    checks: ["from_web"],
                  },
                ],
              },
            ],
          },
        ],
      },
      [{ domain: "bakemorepies.com", role: "primary" }],
    );
    expect(normalized.organicCount).toBe(1);
    expect(normalized.top[0]).toMatchObject({
      rank: 2,
      domain: "bakemorepies.com",
      url: "https://bakemorepies.com/agency",
      fromWeb: true,
    });
    expect(normalized.placements[0]).toMatchObject({ rank: 2, domain: "bakemorepies.com" });
  });

  it("does not invent a position for a restored organic row with no rank", () => {
    const normalized = normalizeSerp(
      {
        status_code: 20000,
        cost: 0.022,
        tasks: [
          {
            status_code: 20000,
            cost: 0.022,
            result: [
              {
                items: [
                  {
                    type: "organic",
                    domain: "bakemorepies.com",
                    url: "https://bakemorepies.com/agency",
                    checks: ["from_web"],
                  },
                  {
                    type: "organic",
                    rank_group: 0,
                    rank_absolute: 250,
                    domain: "bakemorepies.com",
                    url: "https://bakemorepies.com/other",
                    checks: ["from_web"],
                  },
                  {
                    type: "organic",
                    rank_absolute: 4,
                    domain: "other.example",
                    url: "https://other.example/",
                  },
                ],
              },
            ],
          },
        ],
      },
      [
        { domain: "bakemorepies.com", role: "primary" },
        { domain: "other.example", role: "competitor" },
      ],
    );
    expect(normalized.top[0]).toMatchObject({ rank: null, domain: "bakemorepies.com", fromWeb: true });
    expect(normalized.top[1]).toMatchObject({ rank: null, fromWeb: true });
    expect(normalized.top.map((hit) => hit.rank)).not.toContain(1);
    expect(normalized.top.map((hit) => hit.rank)).not.toContain(2);
    expect(normalized.placements.find((row) => row.domain === "bakemorepies.com")).toMatchObject({ rank: null, url: null });
    expect(normalized.placements.find((row) => row.domain === "other.example")).toMatchObject({ rank: 4 });
    expect(normalized.organicCount).toBe(1);
  });

  it("matches a domain hidden behind a Google redirect URL", () => {
    const normalized = normalizeSerp(
      {
        status_code: 20000,
        status_message: "Ok.",
        cost: 0.02,
        tasks: [
          {
            id: "task-1",
            status_code: 20000,
            cost: 0.02,
            result: [
              {
                items: [
                  { type: "people_also_ask" },
                  {
                    type: "organic",
                    rank_group: 1,
                    domain: "www.google.com",
                    url: "https://www.google.com/goto?url=https%3A%2F%2Friverbendcattlecompany.com%2F",
                  },
                ],
              },
            ],
          },
        ],
      },
      [{ domain: "riverbendcattlecompany.com", role: "primary" }],
    );
    expect(normalized.taskId).toBe("task-1");
    expect(normalized.organicCount).toBe(1);
    expect(normalized.placements[0]).toMatchObject({
      rank: 1,
      url: "https://riverbendcattlecompany.com/",
    });
  });
});

describe("rank KPIs", () => {
  it("computes visibility, top counts, prior-week delta, and share of voice", () => {
    expect(positionWeight(1)).toBe(0.301);
    expect(positionWeight(11)).toBe(0.01);
    expect(positionWeight(null)).toBe(0);

    const current: RankResultLike[] = [
      row({ keyword: "apple pie", device: "desktop", domain: "riverbend.example", role: "primary", rank: 1 }),
      row({ keyword: "pecan pie", device: "desktop", domain: "riverbend.example", role: "primary", rank: 11 }),
      row({ keyword: "apple pie", device: "desktop", domain: "rival.example", role: "competitor", rank: 2 }),
      row({ keyword: "pecan pie", device: "desktop", domain: "rival.example", role: "competitor", rank: null, organicCount: 8 }),
    ];
    const previous: RankResultLike[] = [
      row({ keyword: "apple pie", device: "desktop", domain: "riverbend.example", role: "primary", rank: 5 }),
      row({ keyword: "pecan pie", device: "desktop", domain: "riverbend.example", role: "primary", rank: null, organicCount: 8 }),
    ];
    const snapshot = aggregateRanks({
      primaryDomain: "riverbend.example",
      competitors: ["rival.example"],
      current,
      previous,
    });

    expect(snapshot.kpis.tracked).toBe(2);
    expect(snapshot.kpis.top3).toBe(1);
    expect(snapshot.kpis.top10).toBe(1);
    expect(snapshot.kpis.top20).toBe(2);
    expect(snapshot.kpis.visibilityPct).toBeCloseTo((100 * (0.301 + 0.01)) / (2 * 0.301), 6);
    const apple = snapshot.rows.find((item) => item.keyword === "apple pie");
    const pecan = snapshot.rows.find((item) => item.keyword === "pecan pie");
    expect(apple?.delta).toBe(4);
    expect(pecan?.delta).toBe(101 - 11);
    expect(snapshot.shareOfVoice.map((item) => item.domain)).toEqual(["riverbend.example", "rival.example"]);
    const total = 0.301 + 0.01 + 0.146;
    expect(snapshot.shareOfVoice[0]?.visibilityPct).toBeCloseTo((100 * (0.301 + 0.01)) / total, 6);
    expect(snapshot.shareOfVoice[1]?.visibilityPct).toBeCloseTo((100 * 0.146) / total, 6);
    expect(snapshot.shareOfVoice[0]?.top10).toBe(1);
    expect(snapshot.shareOfVoice[1]?.top10).toBe(1);
  });

  it("does not treat unknown coverage as a measured zero", () => {
    const unknown = aggregateRanks({
      primaryDomain: "riverbend.example",
      competitors: [],
      current: [row({ keyword: "grass fed beef", device: "desktop", domain: "riverbend.example", role: "primary", rank: null, organicCount: null })],
      previous: [],
    });
    expect(unknown.kpis.coverage).toBe("unknown");
    expect(unknown.kpis.visibilityPct).toBeNull();
    expect(unknown.kpis.top3).toBeNull();
    expect(unknown.shareOfVoice[0]?.visibilityPct).toBeNull();

    const mixed = aggregateRanks({
      primaryDomain: "riverbend.example",
      competitors: [],
      current: [
        row({ keyword: "grass fed beef", device: "desktop", domain: "riverbend.example", role: "primary", rank: 1, organicCount: 10 }),
        row({ keyword: "dry aged beef", device: "desktop", domain: "riverbend.example", role: "primary", rank: null, organicCount: null }),
      ],
      previous: [],
    });
    expect(mixed.kpis.coverage).toBe("partial");
    expect(mixed.kpis.measured).toBe(1);
    expect(mixed.kpis.top3).toBe(1);
    expect(mixed.kpis.visibilityPct).toBeCloseTo(100, 6);

    const absent = aggregateRanks({
      primaryDomain: "riverbend.example",
      competitors: [],
      current: [row({ keyword: "aged beef", device: "desktop", domain: "riverbend.example", role: "primary", rank: null, organicCount: 8 })],
      previous: [],
    });
    expect(absent.kpis.coverage).toBe("measured");
    expect(absent.kpis.visibilityPct).toBe(0);
    expect(absent.kpis.top20).toBe(0);

    const partialVoice = aggregateRanks({
      primaryDomain: "riverbend.example",
      competitors: ["rival.example"],
      current: [
        row({ keyword: "shared", device: "desktop", domain: "riverbend.example", role: "primary", rank: 1, organicCount: 10 }),
        row({ keyword: "shared", device: "desktop", domain: "rival.example", role: "competitor", rank: 2, organicCount: 10 }),
        row({ keyword: "only-known-here", device: "desktop", domain: "riverbend.example", role: "primary", rank: null, organicCount: null }),
        row({ keyword: "only-known-here", device: "desktop", domain: "rival.example", role: "competitor", rank: 1, organicCount: 10 }),
      ],
      previous: [
        row({ keyword: "only-known-here", device: "desktop", domain: "riverbend.example", role: "primary", rank: 4, organicCount: 10 }),
      ],
    });
    expect(partialVoice.shareOfVoice[0]?.visibilityPct).toBeCloseTo((100 * 0.301) / (0.301 + 0.146), 6);
    expect(partialVoice.shareOfVoice[1]?.visibilityPct).toBeCloseTo((100 * 0.146) / (0.301 + 0.146), 6);
    const unknownDelta = partialVoice.rows.find((item) => item.keyword === "only-known-here");
    expect(unknownDelta?.delta).toBeNull();

    const legacy = aggregateRanks({
      primaryDomain: "riverbend.example",
      competitors: ["rival.example"],
      current: [
        row({ keyword: "legacy-rank", device: "desktop", domain: "riverbend.example", role: "primary", rank: 4, organicCount: null }),
        row({ keyword: "legacy-rank", device: "desktop", domain: "rival.example", role: "competitor", rank: 2, organicCount: null }),
        row({ keyword: "lost", device: "desktop", domain: "riverbend.example", role: "primary", rank: null, organicCount: 8 }),
        row({ keyword: "lost", device: "desktop", domain: "rival.example", role: "competitor", rank: null, organicCount: null }),
        row({ keyword: "invalid", device: "desktop", domain: "riverbend.example", role: "primary", rank: 0, organicCount: null }),
      ],
      previous: [
        row({ keyword: "lost", device: "desktop", domain: "riverbend.example", role: "primary", rank: 3, organicCount: null }),
        row({ keyword: "legacy-rank", device: "desktop", domain: "riverbend.example", role: "primary", rank: null, organicCount: null }),
      ],
    });
    expect(legacy.kpis.coverage).toBe("partial");
    expect(legacy.kpis.top10).toBe(1);
    expect(legacy.kpis.visibilityPct).toBeCloseTo((100 * positionWeight(4)) / (2 * 0.301), 6);
    expect(legacy.rows.find((item) => item.keyword === "lost")?.delta).toBe(3 - 101);
    expect(legacy.rows.find((item) => item.keyword === "legacy-rank")?.delta).toBeNull();
    expect(legacy.rows.find((item) => item.keyword === "invalid")?.organicCount).toBeNull();
    expect(legacy.shareOfVoice.every((voice) => voice.visibilityPct === null || voice.domain === "riverbend.example" || voice.domain === "rival.example")).toBe(true);
    const sharedOnly = legacy.shareOfVoice;
    expect(sharedOnly[0]?.visibilityPct).toBeCloseTo((100 * positionWeight(4)) / (positionWeight(4) + positionWeight(2)), 6);
    expect(sharedOnly[1]?.visibilityPct).toBeCloseTo((100 * positionWeight(2)) / (positionWeight(4) + positionWeight(2)), 6);
  });

  it("leaves visibility empty when nothing is tracked", () => {
    const snapshot = aggregateRanks({ primaryDomain: "riverbend.example", competitors: [], current: [], previous: [] });
    expect(snapshot.kpis.visibilityPct).toBeNull();
    expect(snapshot.kpis.top3).toBe(0);
  });
});

describe("weekly rank run", () => {
  const now = new Date("2026-10-26T12:00:00.000Z");

  async function projectWithKeywords(stores: Stores, competitors: string[] = ["homeschoolhive.example"]) {
    const project = await stores.projects.create({
      name: "Riverbend",
      primaryDomain: "riverbend.example",
      competitorDomains: [],
      monthlyApiBudgetUsd: 25,
      locationCode: 2840,
      languageCode: "en",
      devices: ["desktop", "mobile"],
      rankCompetitorDomains: competitors,
    });
    await stores.ranks.replaceKeywords(project.id, [
      { projectId: project.id, keyword: "apple pie", locationCode: 2840, device: "desktop" },
      { projectId: project.id, keyword: "apple pie", locationCode: 2840, device: "mobile" },
    ]);
    return project;
  }

  it("writes deterministic mock results, logs $0, and skips inside seven days", async () => {
    const stores = createMemoryStores();
    const project = await projectWithKeywords(stores);
    const fetchImpl = vi.fn();
    const client = new DataForSeoClient({ config: { mode: "mock", reason: "explicit" }, fetchImpl });
    const first = await runProjectRankCheck({ project, stores, client, env: { DATAFORSEO_MODE: "mock" }, now, force: false });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(first.status).toBe("ran");
    expect(first.mode).toBe("mock");
    const check = await stores.ranks.latestCompleted(project.id);
    expect(check?.keywordCount).toBe(2);
    const results = await stores.ranks.listResults(project.id, check!.id);
    const primaryDesktop = results.find((item) => item.role === "primary" && item.device === "desktop");
    expect(primaryDesktop).toMatchObject({ keyword: "apple pie", rank: 36, domain: "riverbend.example" });
    expect(primaryDesktop?.features.aio).toBe(true);
    expect(results.filter((item) => item.role === "competitor")).toHaveLength(2);
    const spend = await stores.spend.list(project.id, 10);
    expect(spend).toHaveLength(1);
    expect(spend[0]).toMatchObject({ endpoint: "serp.google_organic", source: "mock", costUsd: 0, cacheHit: false });
    expect(await stores.spend.monthSpend(project.id, new Date("2026-10-01T00:00:00.000Z"), "mock")).toBe(0);

    const skipped = await runProjectRankCheck({
      project,
      stores,
      client,
      env: { DATAFORSEO_MODE: "mock" },
      now: new Date("2026-10-27T12:00:00.000Z"),
      force: false,
    });
    expect(skipped.status).toBe("skipped");
    expect(await stores.spend.list(project.id, 10)).toHaveLength(1);

    const nextWeek = await runProjectRankCheck({
      project,
      stores,
      client,
      env: { DATAFORSEO_MODE: "mock" },
      now: new Date("2026-11-02T12:00:00.000Z"),
      force: false,
    });
    expect(nextWeek.status).toBe("ran");
    const latest = await stores.ranks.latestCompleted(project.id);
    const previous = await stores.ranks.previousCompleted(project.id, latest!.startedAt);
    expect(previous?.id).toBe(check?.id);
    const moved = (await stores.ranks.listResults(project.id, latest!.id)).find((item) => item.role === "primary" && item.device === "desktop");
    expect(moved?.rank).toBe(mockOrganicRank({ domain: "riverbend.example", keyword: "apple pie", device: "desktop", weekStamp: "2026-11-02" }));
  });

  it("skips a project with no tracked keywords and does not open a check", async () => {
    const stores = createMemoryStores();
    const project = await stores.projects.create({
      name: "Empty",
      primaryDomain: "empty.example",
      competitorDomains: [],
      monthlyApiBudgetUsd: 25,
    });
    const client = new DataForSeoClient({ config: { mode: "mock", reason: "explicit" } });
    const result = await runProjectRankCheck({ project, stores, client, env: { DATAFORSEO_MODE: "mock" }, now, force: false });
    expect(result.status).toBe("skipped");
    expect(await stores.ranks.latestCompleted(project.id)).toBeNull();
    expect(await stores.spend.list(project.id, 10)).toEqual([]);
  });

  it("calls the live SERP endpoint once per keyword and records vendor cost", async () => {
    const stores = createMemoryStores();
    const project = await projectWithKeywords(stores, []);
    const payload = buildMockSerp(
      { keyword: "apple pie", location_code: 2840, language_code: "en", device: "desktop", depth: 100 },
      { domains: ["riverbend.example"], weekStamp: week },
    );
    (payload as { cost: number }).cost = 0.002;
    const fetchImpl = vi.fn(async (input: string, init?: RequestInit) => {
      expect(String(input)).toBe("https://api.dataforseo.com/v3/serp/google/organic/live/advanced");
      return new Response(JSON.stringify(payload), { status: 200 });
    });
    const client = new DataForSeoClient({ config: { mode: "live" }, login: "login", password: "secret", fetchImpl });
    const result = await runProjectRankCheck({
      project,
      stores,
      client,
      env: { DATAFORSEO_MODE: "live", DATAFORSEO_LOGIN: "login", DATAFORSEO_PASSWORD: "secret" },
      now,
      force: false,
    });
    expect(result.status).toBe("ran");
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    const bodies = fetchImpl.mock.calls.map((call) => JSON.parse(String(call[1]?.body)) as Array<Record<string, unknown>>);
    expect(bodies[0]?.[0]).not.toHaveProperty("domains");
    expect(bodies.map((body) => body[0]?.device).sort()).toEqual(["desktop", "mobile"]);
    const spend = await stores.spend.list(project.id, 5);
    const buys = spend.filter((row) => row.status === "ok" && row.paramsHash);
    expect(buys).toHaveLength(2);
    expect(buys.reduce((sum, row) => sum + (row.costUsd ?? 0), 0)).toBeCloseTo(0.004, 5);
    expect(buys.every((row) => row.source === "live" && row.endpoint === "serp.google_organic" && row.status === "ok")).toBe(true);
  });

  it("does not call the vendor when the live budget cannot cover the estimate", async () => {
    const stores = createMemoryStores();
    const project = await stores.projects.create({
      name: "Tight",
      primaryDomain: "tight.example",
      competitorDomains: [],
      monthlyApiBudgetUsd: 0,
      rankCompetitorDomains: [],
    });
    await stores.ranks.replaceKeywords(project.id, [
      { projectId: project.id, keyword: "apple pie", locationCode: 2840, device: "desktop" },
    ]);
    const fetchImpl = vi.fn();
    const client = new DataForSeoClient({ config: { mode: "live" }, login: "login", password: "secret", fetchImpl });
    const result = await runProjectRankCheck({
      project,
      stores,
      client,
      env: { DATAFORSEO_MODE: "live", DATAFORSEO_LOGIN: "login", DATAFORSEO_PASSWORD: "secret" },
      now,
      force: false,
    });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(result.status).toBe("failed");
    const spend = await stores.spend.list(project.id, 5);
    expect(spend[0]?.budgetBlocked).toBe(true);
    expect(spend[0]?.costUsd).toBe(0);
    expect(await stores.ranks.latestCompleted(project.id)).toBeNull();
  });

  it("drops rank rows when the project is deleted", async () => {
    const stores = createMemoryStores();
    const project = await projectWithKeywords(stores);
    const client = new DataForSeoClient({ config: { mode: "mock", reason: "explicit" } });
    await runProjectRankCheck({ project, stores, client, env: { DATAFORSEO_MODE: "mock" }, now, force: false });
    expect(await stores.projects.delete(project.id)).toBe(true);
    expect(await stores.ranks.listKeywords(project.id)).toEqual([]);
    expect(await stores.ranks.latestCompleted(project.id)).toBeNull();
  });
});

describe("rank target parsing", () => {
  it("dedupes keywords, caps competitors at three, and rejects the primary domain", () => {
    const parsed = parseRankTargets({
      keywordsRaw: "Apple Pie\napple pie\npie crust",
      locationCodeRaw: "2840",
      languageCodeRaw: "en",
      devicesRaw: ["desktop"],
      rankCompetitorsRaw: "www.piedough.example",
      primaryDomain: "riverbend.example",
    });
    expect(parsed.keywords).toEqual(["apple pie", "pie crust"]);
    expect(parsed.devices).toEqual(["desktop"]);
    expect(parsed.rankCompetitorDomains).toEqual(["piedough.example"]);
    expect(() =>
      parseRankTargets({
        keywordsRaw: "pie",
        locationCodeRaw: "2840",
        languageCodeRaw: "en",
        devicesRaw: ["desktop"],
        rankCompetitorsRaw: "riverbend.example",
        primaryDomain: "riverbend.example",
      }),
    ).toThrow(DomainError);
    expect(() =>
      parseRankTargets({
        keywordsRaw: "pie",
        locationCodeRaw: "nope",
        languageCodeRaw: "en",
        devicesRaw: ["desktop"],
        rankCompetitorsRaw: "",
        primaryDomain: "riverbend.example",
      }),
    ).toThrow(/Location code/);
  });
});

describe("rank schedule route", () => {
  it("does not touch stores when the bearer token is wrong", async () => {
    const stores = {
      projects: { list: async () => { throw new Error("should not list"); } },
    } as unknown as Stores;
    const result = await handleRankSchedule({
      env: { SCHEDULE_SECRET: "secret", DATAFORSEO_MODE: "mock" },
      authorization: "Bearer wrong",
      body: {},
      stores,
      client: new DataForSeoClient({ config: { mode: "mock", reason: "explicit" } }),
      budgetSource: "mock",
      now: new Date("2026-10-26T12:00:00.000Z"),
    });
    expect(result.status).toBe(401);
    expect(result.body.ok).toBe(false);
  });

  it("returns 202 and the same offset until an incomplete check finishes", async () => {
    expect(RANK_SCHEDULE_BUDGET_MS).toBe(200_000);
    expect(300_000 - RANK_SCHEDULE_BUDGET_MS).toBeGreaterThanOrEqual(60_000);
    const capacity = rankWeeklyCapacity();
    expect(capacity.attempts).toBe(MAX_ATTEMPTS);
    expect(capacity.singleWaveCapacity).toBeGreaterThanOrEqual(MAX_TRACKED_KEYWORDS);
    expect(Math.ceil(25 / capacity.concurrency)).toBeLessThanOrEqual(MAX_ATTEMPTS);
    expect(capacity.plannedCapacity).toBeGreaterThanOrEqual(MAX_TRACKED_KEYWORDS);
    const route = readFileSync("src/app/api/schedule/ranks/route.ts", "utf8");
    expect(route).toContain("export const maxDuration = 300");
    const workflow = JSON.parse(readFileSync("n8n/weekly-ranks.workflow.json", "utf8")) as {
      nodes: Array<{ name: string; parameters?: { mode?: string; jsCode?: string; options?: { timeout?: number } } }>;
      connections: Record<string, { main: Array<Array<{ node: string }>> }>;
    };
    expect(workflow.connections["Keywords left"]?.main[0]?.[0]?.node).toBe("Run rank checks");
    const http = workflow.nodes.find((node) => node.name === "Run rank checks");
    expect(http?.parameters?.options?.timeout).toBe(300000);
    const sameOffset = workflow.nodes.find((node) => node.name === "Same offset if keywords remain");
    expect(sameOffset?.parameters?.mode).toBe("runOnceForAllItems");
    expect(sameOffset?.parameters?.jsCode).toContain("$input.all()");
    expect(sameOffset?.parameters?.jsCode).not.toContain("$input.first()");
    expect(sameOffset?.parameters?.jsCode).toContain("item.done === false");

    const stores = createMemoryStores();
    const project = await stores.projects.create({
      name: "Riverbend",
      primaryDomain: "riverbendcattlecompany.com",
      competitorDomains: [],
      monthlyApiBudgetUsd: 40,
      seedKeywords: ["grass fed beef"],
      businessSummary: "Cattle farm selling grass-fed beef.",
    });
    await stores.ranks.replaceKeywords(project.id, [
      { projectId: project.id, keyword: "grass fed beef", locationCode: 2840, device: "desktop" },
      { projectId: project.id, keyword: "riverbend cattle company", locationCode: 2840, device: "desktop" },
    ]);
    const client = new DataForSeoClient({ config: { mode: "mock", reason: "explicit" } });
    const input = {
      env: { SCHEDULE_SECRET: "secret", DATAFORSEO_MODE: "mock" },
      authorization: "Bearer secret",
      stores,
      client,
      budgetSource: "mock" as const,
      now: new Date("2026-11-09T11:00:00.000Z"),
    };
    const first = await handleRankSchedule({ ...input, body: { offset: 0, limit: 1, attempt: 1 }, budgetMs: 0 });
    expect(first.status).toBe(202);
    expect(first.body.done).toBe(false);
    expect(first.body.attempt).toBe(1);
    expect(first.body.batch).toMatchObject({ offset: 0, nextOffset: 0, done: false });
    expect(JSON.stringify(first.body)).not.toContain("this week");

    const second = await handleRankSchedule({
      ...input,
      body: { offset: 0, limit: 1, attempt: 2 },
      now: new Date("2026-11-09T11:05:00.000Z"),
    });
    expect(second.status).toBe(200);
    expect(second.body.done).toBe(true);
    expect(second.body.attempt).toBe(2);
    const checks = await stores.ranks.listChecks(project.id, 5);
    expect(checks).toHaveLength(1);
    expect(checks[0]?.status).toBe("completed");
  });

  it("shares one request budget across projects", async () => {
    const stores = createMemoryStores();
    const first = await stores.projects.create({
      name: "Riverbend",
      primaryDomain: "riverbendcattlecompany.com",
      competitorDomains: [],
      monthlyApiBudgetUsd: 40,
      seedKeywords: ["grass fed beef"],
      businessSummary: "Cattle farm selling grass-fed beef.",
    });
    const second = await stores.projects.create({
      name: "Bake More Pies",
      primaryDomain: "bakemorepies.com",
      competitorDomains: [],
      monthlyApiBudgetUsd: 40,
      seedKeywords: ["seo agency"],
      businessSummary: "Search agency.",
    });
    await stores.ranks.replaceKeywords(first.id, [{ projectId: first.id, keyword: "grass fed beef", locationCode: 2840, device: "desktop" }]);
    await stores.ranks.replaceKeywords(second.id, [{ projectId: second.id, keyword: "seo agency", locationCode: 2840, device: "desktop" }]);
    let now = 1_000_000;
    const inner = new DataForSeoClient({ config: { mode: "mock", reason: "explicit" } });
    const calls: string[] = [];
    const client = {
      serpOrganic: async (task: SerpOrganicTask, options?: { domains: string[]; weekStamp: string }) => {
        calls.push(task.keyword);
        now += 150_000;
        return inner.serpOrganic(task, options);
      },
    } as unknown as DataForSeoClient;
    const batch = await runScheduledRankBatch({
      projects: [first, second],
      stores,
      client,
      env: { DATAFORSEO_MODE: "mock" },
      now: new Date("2026-11-09T11:00:00.000Z"),
      budgetMs: 200_000,
      clock: () => now,
    });
    expect(calls).toEqual(["grass fed beef"]);
    expect(batch.projects[0]?.incomplete).toBe(false);
    expect(batch.projects[1]?.incomplete).toBe(true);
    expect(batch.projects[1]?.error).toMatch(/Stopped before the platform timeout/);
  });
});
