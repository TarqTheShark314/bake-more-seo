import { describe, expect, it, vi } from "vitest";
import { resolveDataForSeoConfig } from "@/lib/dataforseo/config";
import { createDataForSeoClient, DataForSeoClient } from "@/lib/dataforseo/client";
import { buildMockPayload } from "@/lib/dataforseo/mock";
import { normalizeDomainHistory, normalizeDomainOverview, normalizeEndpoint, normalizeIntersection, normalizeRelevantPages } from "@/lib/dataforseo/normalize";
import { VendorError } from "@/lib/dataforseo/types";
import { domainRankOverviewTask, historicalRankOverviewTask, keywordOverviewTask, rankedKeywordsTask, relevantPagesTask } from "@/lib/dataforseo/tasks";
import { isWeakOverlap } from "@/lib/research/gap";
import { DEFAULT_MARKET } from "@/lib/markets";

const rankedFixture = {
  status_code: 20000,
  status_message: "Ok.",
  cost: 0.011,
  tasks: [
    {
      status_code: 20000,
      status_message: "Ok.",
      cost: 0.011,
      result: [
        {
          total_count: 3696,
          items_count: 1,
          metrics: { organic: { etv: 16248.6, count: 3689 } },
          items: [
            {
              keyword_data: {
                keyword: "1000 keywords",
                keyword_info: { search_volume: 140, cpc: null, competition_level: "LOW" },
                keyword_properties: { keyword_difficulty: 7 },
                search_intent_info: { main_intent: "commercial" },
              },
              ranked_serp_element: {
                serp_item: {
                  type: "organic",
                  rank_group: 1,
                  url: "https://dataforseo.com/free-seo-stats/top-1000-keywords",
                  etv: 42.56,
                },
              },
            },
          ],
        },
      ],
    },
  ],
};

describe("DataForSEO config", () => {
  it("stays in mock mode without credentials outside production", () => {
    expect(resolveDataForSeoConfig({})).toMatchObject({ mode: "mock", reason: "missing-credentials" });
    expect(resolveDataForSeoConfig({ NODE_ENV: "development", VERCEL_ENV: "preview" })).toMatchObject({
      mode: "mock",
      reason: "missing-credentials",
    });
  });

  it("fails closed in production when live mode has no credentials", () => {
    const config = resolveDataForSeoConfig({ DATAFORSEO_MODE: "live" });
    expect(config.mode).toBe("misconfigured");
    expect(resolveDataForSeoConfig({ NODE_ENV: "production" }).mode).toBe("misconfigured");
    expect(resolveDataForSeoConfig({ VERCEL_ENV: "production" }).mode).toBe("misconfigured");
    expect(resolveDataForSeoConfig({ NODE_ENV: "production", VERCEL_ENV: "preview" })).toMatchObject({
      mode: "mock",
      reason: "missing-credentials",
    });
  });

  it("keeps an explicit mock even in production", () => {
    expect(resolveDataForSeoConfig({ NODE_ENV: "production", DATAFORSEO_MODE: "mock" })).toMatchObject({
      mode: "mock",
      reason: "explicit",
    });
    expect(resolveDataForSeoConfig({ VERCEL_ENV: "production", DATAFORSEO_MODE: "mock" })).toMatchObject({
      mode: "mock",
      reason: "explicit",
    });
  });

  it("uses live mode when credentials exist and mode is unset", () => {
    expect(resolveDataForSeoConfig({ DATAFORSEO_LOGIN: "a", DATAFORSEO_PASSWORD: "b" }).mode).toBe("live");
    expect(resolveDataForSeoConfig({ NODE_ENV: "production", DATAFORSEO_LOGIN: "a", DATAFORSEO_PASSWORD: "b" }).mode).toBe("live");
  });

  it("does not call the network when production has no credentials", async () => {
    const fetchImpl = vi.fn();
    const client = createDataForSeoClient({ NODE_ENV: "production" }, fetchImpl);
    await expect(client.post("labs.keyword_overview", { keywords: ["seo"] })).rejects.toThrow(/DATAFORSEO_LOGIN/);
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

describe("response normalization", () => {
  it("reads ranked keyword rows and cost from a Labs payload", () => {
    const normalized = normalizeEndpoint("labs.ranked_keywords", rankedFixture);
    expect(normalized.costUsd).toBe(0.011);
    expect(normalized.meta.totalCount).toBe(3696);
    expect(normalized.rows[0]).toMatchObject({
      keyword: "1000 keywords",
      searchVolume: 140,
      keywordDifficulty: 7,
      position: 1,
      url: "https://dataforseo.com/free-seo-stats/top-1000-keywords",
      intent: "commercial",
    });
  });

  it("throws on a vendor error and does not invent a zero cost", () => {
    expect(() => normalizeEndpoint("labs.keyword_overview", { status_code: 40000, status_message: "Payment required." })).toThrow(VendorError);
  });

  it("normalizes mock fixtures for every research endpoint", () => {
    const overview = buildMockPayload("labs.keyword_overview", keywordOverviewTask({ keywords: ["cabin rentals"], market: DEFAULT_MARKET }));
    const ranked = buildMockPayload("labs.ranked_keywords", rankedKeywordsTask({ target: "riverbend.example", market: DEFAULT_MARKET, limit: 50 }));
    expect(normalizeEndpoint("labs.keyword_overview", overview).rows[0]).toMatchObject({ keyword: "cabin rentals" });
    expect(normalizeEndpoint("labs.ranked_keywords", ranked).rows.length).toBeGreaterThan(0);
    expect(normalizeEndpoint("labs.keyword_ideas", buildMockPayload("labs.keyword_ideas", { keywords: ["maps"], limit: 10 })).rows.length).toBeGreaterThan(0);
    expect(
      normalizeEndpoint(
        "labs.domain_intersection",
        buildMockPayload("labs.domain_intersection", { target1: "a.example", target2: "b.example", intersections: false, limit: 10 }),
      ).rows[0],
    ).toMatchObject({ target2Position: null });
    expect(
      normalizeEndpoint("labs.bulk_traffic_estimation", buildMockPayload("labs.bulk_traffic_estimation", { targets: ["a.example", "b.example"] })).rows,
    ).toHaveLength(2);
  });
});

describe("DataForSEO client", () => {
  it("does not call the network in mock mode", async () => {
    const fetchImpl = vi.fn();
    const client = new DataForSeoClient({ config: { mode: "mock", reason: "explicit" }, fetchImpl });
    const raw = await client.post("labs.keyword_overview", keywordOverviewTask({ keywords: ["cabin"], market: DEFAULT_MARKET }));
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(normalizeEndpoint("labs.keyword_overview", raw).costUsd).toBeGreaterThan(0);
  });

  it("sends basic auth once and keeps the password out of the URL and errors", async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ status_code: 50000, status_message: "Internal" }), { status: 200 }));
    const client = new DataForSeoClient({
      config: { mode: "live" },
      login: "agency-login",
      password: "super-secret-password",
      fetchImpl,
    });
    await expect(client.post("labs.ranked_keywords", { target: "riverbend.example" })).rejects.toThrow(/Internal/);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.dataforseo.com/v3/dataforseo_labs/google/ranked_keywords/live");
    expect(String(url)).not.toContain("super-secret-password");
    const headers = new Headers(init.headers);
    expect(headers.get("Authorization")).toBe(`Basic ${Buffer.from("agency-login:super-secret-password").toString("base64")}`);
    expect(JSON.parse(String(init.body))).toEqual([{ target: "riverbend.example" }]);
  });
});

describe("domain overview fixtures", () => {
  it("pins Riverbend overview, the October 2026 history pair, and etv page order", () => {
    const market = DEFAULT_MARKET;
    const overview = normalizeDomainOverview(buildMockPayload("labs.domain_rank_overview", domainRankOverviewTask({ target: "riverbend.example", market })));
    expect(overview.rows[0]).toMatchObject({
      target: "riverbend.example",
      organicCount: 244,
      organicEtv: 1275,
      organicPos1: 8,
      organicPos2_3: 16,
      organicPos4_10: 40,
      organicPos11_20: 30,
      paidEtv: 36,
      paidCount: 9,
    });
    expect(overview.meta).toMatchObject({ totalCount: 1, organicEtv: 1275, organicCount: 244 });
    expect(overview.costUsd).toBe(0.01212);

    const history = normalizeDomainHistory(buildMockPayload("labs.historical_rank_overview", historicalRankOverviewTask({ target: "riverbend.example", market })));
    expect(history.rows).toHaveLength(12);
    expect(history.rows[0]).toMatchObject({ year: 2025, month: 11, organicCount: 200, organicEtv: 1000 });
    expect(history.rows[11]).toMatchObject({ year: 2026, month: 10, organicCount: 244, organicEtv: 1275 });

    const pages = normalizeRelevantPages(buildMockPayload("labs.relevant_pages", relevantPagesTask({ target: "riverbend.example", market, limit: 20 })));
    expect(pages.rows.map((row) => row.url)).toEqual([
      "https://riverbend.example/",
      "https://riverbend.example/menu",
      "https://riverbend.example/order",
      "https://riverbend.example/about",
    ]);
    expect(pages.rows.map((row) => row.organicEtv)).toEqual([500, 220, 140, 60]);
  });

  it("keeps the weak-spot overlap row and drops the original four from the weak filter", () => {
    const raw = buildMockPayload("labs.domain_intersection", {
      target1: "riverbend.example",
      target2: "homeschoolhive.example",
      intersections: true,
      limit: 10,
      location_code: 2840,
      language_code: "en",
    });
    const rows = normalizeIntersection(raw).rows;
    expect(rows.filter((row) => isWeakOverlap(row)).map((row) => row.keyword)).toEqual(["riverbend weak spot"]);
    expect(rows.filter((row) => !isWeakOverlap(row))).toHaveLength(4);
  });
});
