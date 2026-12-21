import http from "node:http";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { cmsApplyResultMessage } from "@/lib/audits/workflow";
import { AuditWorkspace } from "@/components/audit-workspace";
import { KeywordResearch } from "@/components/keyword-research";
import { RankWorkspace } from "@/components/rank-workspace";
import { createHttpFetcher } from "@/lib/audits/fetch";
import { crawlSite } from "@/lib/audits/crawl";
import { evaluateAudit } from "@/lib/audits/rules";
import { normalizeBacklinkSummary } from "@/lib/dataforseo/normalize";
import { cacheKey } from "@/lib/cache/key";
import { selectDomainEntry } from "@/lib/research/domain";
import { loadBacklinkTarget } from "@/lib/research/backlinks";
import { loadPortfolio } from "@/lib/reports/load";
import { ensureProspectsProject } from "@/lib/projects/system";
import { createMemoryStores } from "@/lib/store/memory";
import type { CacheEntry } from "@/lib/store/types";

vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: () => undefined, refresh: () => undefined }) }));

const features = { aio: false, snippet: false, localPack: false, paa: false, aioCitedUrl: null };

function listen(server: http.Server): Promise<number> {
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      resolve(typeof address === "object" && address ? address.port : 0);
    });
  });
}

describe("rank count tiles", () => {
  it("renders top counts as counts and unknown coverage as a dash", () => {
    const shared = {
      projectId: "00000000-0000-4000-8000-000000000001",
      locationCode: 2840,
      languageCode: "en",
      devices: ["desktop"] as const,
      rankCompetitorDomains: [],
      keywords: ["grass fed beef"],
      checkedAt: "2026-11-09T19:13:00.000Z",
      mode: "live",
      depth: 100,
      providerNote: null,
      rows: [],
      shareOfVoice: [],
    };
    const counted = renderToStaticMarkup(
      createElement(RankWorkspace, {
        ...shared,
        devices: ["desktop"],
        snapshot: { ...shared, visibilityPct: 12, top3: 2, top10: 0, top20: 4, tracked: 4, measured: 4, unknown: 0, coverage: "measured" },
      }),
    );
    const top3 = counted.split(">Top 3<")[1]?.split(">Top 10<")[0] ?? "";
    const top10 = counted.split(">Top 10<")[1]?.split(">Top 20<")[0] ?? "";
    expect(top3).toContain(">2<");
    expect(top3).not.toContain("%");
    expect(top10).toContain(">0<");
    expect(top10).not.toContain("%");
    const unknown = renderToStaticMarkup(
      createElement(RankWorkspace, {
        ...shared,
        devices: ["desktop"],
        snapshot: { ...shared, visibilityPct: null, top3: null, top10: null, top20: null, tracked: 3, measured: 0, unknown: 3, coverage: "unknown" },
      }),
    );
    expect(unknown).toContain(">—<");
    expect(unknown).toContain("not a measured zero");
    const legacy = renderToStaticMarkup(
      createElement(RankWorkspace, {
        ...shared,
        devices: ["desktop"],
        snapshot: {
          ...shared,
          visibilityPct: 20,
          top3: 0,
          top10: 1,
          top20: 1,
          tracked: 2,
          measured: 1,
          unknown: 1,
          coverage: "partial",
          rows: [
            { keyword: "legacy", device: "desktop", rank: 4, previousRank: null, delta: null, url: null, organicCount: null, features },
            { keyword: "blank", device: "desktop", rank: null, previousRank: null, delta: null, url: null, organicCount: null, features },
          ],
        },
      }),
    );
    expect(legacy).toContain(">4<");
    expect(legacy).toContain("Rank saved. Organic count was not stored.");
    expect(legacy).toContain("Coverage was not stored");
  });
});

describe("audit run scope and crawl bounds", () => {
  it("does not put an older completed run's rate limits on a newer failed run", () => {
    const issue = {
      id: "issue-1",
      url: "https://shop.example/limited",
      path: "/limited",
      category: "technical" as const,
      severity: "low" as const,
      code: "fetch_rate_limited",
      message: "rate limited",
      evidence: "HTTP 429 after retries.",
      priority: 1,
      status: "open" as const,
      fixableField: null,
    };
    const html = renderToStaticMarkup(
      createElement(AuditWorkspace, {
        projectId: "00000000-0000-4000-8000-000000000001",
        pageCap: 50,
        cmsProvider: null,
        runs: [
          { id: "failed", status: "failed", mode: "live", pageCap: 50, pagesCrawled: 0, coverage: "complete", passIndex: 1, issueCount: 0, error: "stopped", startedAt: "2026-11-09T20:00:00.000Z", finishedAt: null },
          { id: "done", status: "completed", mode: "live", pageCap: 50, pagesCrawled: 10, coverage: "complete", passIndex: 1, issueCount: 1, error: null, startedAt: "2026-11-09T18:00:00.000Z", finishedAt: "2026-11-09T18:10:00.000Z" },
        ],
        issues: [issue],
        fixes: [],
        exports: [],
        publishEnabled: false,
        auditMode: "live",
      }),
    );
    const latest = html.split("Latest run")[1]?.split("Saved completed crawl")[0] ?? "";
    expect(latest).toContain("failed");
    expect(latest).not.toContain("Finished with gaps");
    expect(html).toContain("Saved completed crawl");
    expect(html).toContain("Finished with gaps");
  });

  it("exhausts 429 retries, scores the linked 404 past the old link cap, and stays inside the page cap", async () => {
    const hits = new Map<string, number>();
    const server = http.createServer((request, response) => {
      const path = request.url ?? "/";
      hits.set(path, (hits.get(path) ?? 0) + 1);
      if (path === "/limited") {
        response.writeHead(429, { "content-type": "text/plain" });
        response.end("slow");
        return;
      }
      if (path === "/missing-product") {
        response.writeHead(404, { "content-type": "text/html" });
        response.end("missing");
        return;
      }
      if (path === "/robots.txt" || path === "/sitemap.xml" || path === "/llms.txt") {
        response.writeHead(404, { "content-type": "text/plain" });
        response.end("");
        return;
      }
      const links = [
        ...Array.from({ length: 30 }, () => `<a href="/dup">dup</a>`),
        ...Array.from({ length: 120 }, (_, index) => `<a href="/u/${index}">u</a>`),
        `<a href="/missing-product">missing</a>`,
        `<a href="/limited">limited</a>`,
      ].join("");
      response.writeHead(200, { "content-type": "text/html" });
      response.end(`<!doctype html><html><head><title>Home page title for the shop</title></head><body><main><h1>Home</h1><p>${"word ".repeat(40)}</p>${links}</main></body></html>`);
    });
    const port = await listen(server);
    try {
      const httpFetcher = createHttpFetcher();
      const crawled = await crawlSite({
        domain: "shop.example",
        pageCap: 130,
        fetcher: {
          async fetch(url: string) {
            const path = new URL(url).pathname;
            return httpFetcher.fetch(`http://127.0.0.1:${port}${path}`);
          },
        },
        renderer: async () => null,
        delayMs: 0,
        wait: async () => undefined,
      });
      expect(hits.get("/limited")).toBe(6);
      expect(crawled.pages.some((page) => page.requestedUrl.includes("/missing-product") && page.status === 404)).toBe(true);
      expect(crawled.pages.filter((page) => page.requestedUrl.includes("/dup"))).toHaveLength(1);
      expect(crawled.pages.length).toBeLessThanOrEqual(130);
      const issues = evaluateAudit({
        domain: "shop.example",
        pages: crawled.pages,
        blocked: crawled.blocked,
        sitemapFound: false,
        robots: { status: 404, body: null, fetchFailed: false },
        llmsTxt: { status: 404, body: null, fetchFailed: false },
      });
      expect(issues.some((issue) => issue.code === "fetch_rate_limited" && issue.url.includes("/limited"))).toBe(true);
      expect(issues.some((issue) => issue.code === "http_status" && issue.url.includes("/missing-product"))).toBe(true);
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });

  it("keeps at most 400 unique links and does not fetch past the page cap", async () => {
    const requested: string[] = [];
    const crawled = await crawlSite({
      domain: "shop.example",
      pageCap: 3,
      fetcher: {
        async fetch(url: string) {
          requested.push(url);
          const path = new URL(url).pathname;
          if (path === "/robots.txt" || path === "/sitemap.xml" || path === "/llms.txt") {
            return { url, status: 404, headers: { "content-type": "text/plain" }, body: "" };
          }
          const links = path === "/" ? Array.from({ length: 420 }, (_, index) => `<a href="/u/${index}">u</a>`).join("") : "";
          return {
            url,
            status: 200,
            headers: { "content-type": "text/html" },
            body: `<!doctype html><html><head><title>Home page title for the shop</title></head><body><main><h1>Home</h1>${links}</main></body></html>`,
          };
        },
      },
      renderer: async () => null,
      delayMs: 0,
      wait: async () => undefined,
    });
    const pages = requested.filter((url) => !/\/(robots\.txt|sitemap\.xml|llms\.txt)$/.test(url));
    expect(pages.length).toBeLessThanOrEqual(3);
    expect(crawled.pages.length).toBeLessThanOrEqual(3);
    const wide = await crawlSite({
      domain: "shop.example",
      pageCap: 402,
      fetcher: {
        async fetch(url: string) {
          const path = new URL(url).pathname;
          if (path === "/robots.txt" || path === "/sitemap.xml" || path === "/llms.txt") {
            return { url, status: 404, headers: { "content-type": "text/plain" }, body: "" };
          }
          const links = path === "/" ? Array.from({ length: 420 }, (_, index) => `<a href="/u/${index}">u</a>`).join("") : "";
          return {
            url,
            status: 200,
            headers: { "content-type": "text/html" },
            body: `<!doctype html><html><head><title>Home page title for the shop</title></head><body>${links}</body></html>`,
          };
        },
      },
      renderer: async () => null,
      delayMs: 0,
      wait: async () => undefined,
    });
    expect(wide.pages.some((page) => page.requestedUrl.endsWith("/u/100"))).toBe(true);
    expect(wide.pages.some((page) => page.requestedUrl.endsWith("/u/400"))).toBe(false);
    expect(wide.pages.length).toBeLessThanOrEqual(402);
  });
});

describe("stored field restoration", () => {
  it("parses referring IPs and nofollow from a stored summary payload", () => {
    const summary = normalizeBacklinkSummary({
      status_code: 20000,
      cost: 0.02,
      tasks: [{
        status_code: 20000,
        cost: 0.02,
        result: [{
          target: "riverbendcattlecompany.com",
          rank: 17,
          backlinks: 353,
          referring_domains: 313,
          referring_main_domains: 268,
          referring_ips: 240,
          referring_links_attributes: { nofollow: 40 },
        }],
      }],
    });
    expect(summary.rows[0]).toMatchObject({ referringIps: 240, nofollowBacklinks: 40, referringDomains: 313, referringMainDomains: 268 });
  });

  it("fills a legacy summary row from the same saved payload and ignores a filtered domain entry", async () => {
    const stores = createMemoryStores();
    const project = await stores.projects.create({
      name: "Riverbend",
      primaryDomain: "riverbendcattlecompany.com",
      competitorDomains: [],
      monthlyApiBudgetUsd: 10,
    });
    const params = { target: "riverbendcattlecompany.com" };
    const { hash, canonical } = cacheKey("backlinks.summary", params);
    const raw = {
      status_code: 20000,
      cost: 0.024,
      tasks: [{ status_code: 20000, cost: 0.024, result: [{ target: "riverbendcattlecompany.com", rank: 17, backlinks: 353, referring_domains: 313, referring_ips: 240, referring_links_attributes: { nofollow: 12 } }] }],
    };
    await stores.cache.upsert({
      projectId: project.id,
      endpoint: "backlinks.summary",
      paramsHash: hash,
      params: canonical,
      rawPayload: raw,
      rows: [{ target: "riverbendcattlecompany.com", rank: 17, backlinks: 353, referringDomains: 313, referringMainDomains: 268, referringPages: null, referringDomainsNofollow: null, brokenBacklinks: 1, backlinksSpamScore: 48, targetSpamScore: null, firstSeen: null }],
      meta: { totalCount: 1, itemsCount: 1 },
      costUsd: 0.024,
      source: "live",
      fetchedAt: new Date("2026-11-04T00:00:00.000Z"),
      expiresAt: new Date("2026-11-18T00:00:00.000Z"),
    });
    const loaded = await loadBacklinkTarget(stores, project.id, "riverbendcattlecompany.com");
    expect(loaded.summary?.rows[0]?.referringIps).toBe(240);
    expect(loaded.summary?.rows[0]?.nofollowBacklinks).toBe(12);

    const filtered: CacheEntry = {
      id: "new",
      projectId: project.id,
      endpoint: "labs.domain_rank_overview",
      paramsHash: "a",
      params: { target: "riverbendcattlecompany.com", filters: ["ranked_serp_element.serp_item.rank_group", ">=", 4, "ranked_serp_element.serp_item.rank_group", "<=", 20] },
      rawPayload: {},
      rows: [],
      meta: { totalCount: 0, itemsCount: 0 },
      costUsd: 0,
      source: "live",
      fetchedAt: new Date("2026-11-09T00:00:00.000Z"),
      expiresAt: new Date("2026-11-23T00:00:00.000Z"),
    };
    const plain: CacheEntry = { ...filtered, id: "old", paramsHash: "b", params: { target: "riverbendcattlecompany.com" }, fetchedAt: new Date("2026-11-01T00:00:00.000Z") };
    expect(selectDomainEntry([filtered, plain], "riverbendcattlecompany.com")?.id).toBe("old");
  });

  it("reopens the ranked market and shows the ideas provenance note", () => {
    const html = renderToStaticMarkup(
      createElement(KeywordResearch, {
        projectId: "00000000-0000-4000-8000-000000000001",
        domain: "riverbendcattlecompany.com",
        competitors: [],
        ranked: {
          endpoint: "labs.ranked_keywords",
          rows: [],
          meta: { totalCount: 0, itemsCount: 0 },
          params: { target: "riverbendcattlecompany.com", limit: 20, location_code: 2826, language_code: "en" },
          cacheHit: false,
          stale: false,
          budgetBlocked: false,
          recorded: false,
          dataSource: "live",
          servedFrom: "cache",
          fetchedAt: "2026-11-04T00:00:00.000Z",
          expiresAt: "2026-11-18T00:00:00.000Z",
          costUsd: 0,
          fetchedCostUsd: 0,
          estimatedCostUsd: 0,
          error: null,
        },
        overview: null,
        ideas: {
          endpoint: "labs.keyword_ideas",
          rows: [{ keyword: "deli meat", searchVolume: 1, keywordDifficulty: null, cpc: null, competitionLevel: null, intent: null }],
          meta: { totalCount: 1, itemsCount: 1 },
          params: { keywords: ["grass fed beef"], limit: 15, location_code: 2840, language_code: "en", order_by: ["keyword_info.search_volume,desc"] },
          cacheHit: false,
          stale: false,
          budgetBlocked: false,
          recorded: false,
          dataSource: "live",
          servedFrom: "cache",
          fetchedAt: "2026-11-04T00:00:00.000Z",
          expiresAt: "2026-12-04T00:00:00.000Z",
          costUsd: 0,
          fetchedCostUsd: 0,
          estimatedCostUsd: 0,
          error: null,
        },
        gscProperty: null,
        gscPeriod: null,
        gscRows: [],
        seedKeywords: ["grass fed beef"],
        businessSummary: "Cattle farm.",
        keywordPlanNote: null,
      }),
    );
    expect(html).toContain('value="2826:en" selected=""');
    expect(html).toContain("does not record phrase match and relevance sorting");
  });

  it("keeps Prospects spend out of the client total", async () => {
    const stores = createMemoryStores();
    const client = await stores.projects.create({ name: "Riverbend", primaryDomain: "riverbendcattlecompany.com", competitorDomains: [], monthlyApiBudgetUsd: 10 });
    const prospects = await ensureProspectsProject(stores);
    const now = new Date("2026-11-09T00:00:00.000Z");
    await stores.spend.record({ projectId: client.id, endpoint: "labs.keyword_overview", costUsd: 0.4, estimatedCostUsd: 0.4, source: "live", cacheHit: false, stale: false, budgetBlocked: false, error: null, createdAt: now });
    await stores.spend.record({ projectId: prospects.id, endpoint: "labs.domain_rank_overview", costUsd: 0.25, estimatedCostUsd: 0.25, source: "live", cacheHit: false, stale: false, budgetBlocked: false, error: null, createdAt: now });
    const portfolio = await loadPortfolio(stores, now, "live");
    expect(portfolio.account.liveSpendUsd).toBe(0.4);
    expect(portfolio.prospects?.liveSpendUsd).toBe(0.25);
  });

  it("describes a mock CMS apply as a preview that was not written", () => {
    expect(cmsApplyResultMessage("mock")).toMatch(/did not write/);
    expect(cmsApplyResultMessage("mock")).not.toMatch(/Exported/);
  });
});
