import { describe, expect, it } from "vitest";
import { crawlSite } from "@/lib/audits/crawl";
import type { PageFetcher } from "@/lib/audits/fetch";
import { completeRuns, isPassingCheck, latestReadableRun, siteHealthScore, type ScoredIssue } from "@/lib/audits/health";
import { evaluateAudit } from "@/lib/audits/rules";
import { cacheKey } from "@/lib/cache/key";
import { loadPortfolio } from "@/lib/portfolio/load";
import { createMemoryStores } from "@/lib/store/memory";
import type { Stores } from "@/lib/store/types";

const SIDE_FILES = new Set(["/robots.txt", "/sitemap.xml", "/llms.txt"]);

/** `limited` answers 429 that many times before the page loads. */
function site(links: Record<string, string[]>, limited: Record<string, number> = {}) {
  const hits = new Map<string, number>();
  const fetcher: PageFetcher = {
    async fetch(url: string) {
      const { pathname } = new URL(url);
      if (SIDE_FILES.has(pathname)) return { url, status: 404, headers: { "content-type": "text/plain" }, body: "" };
      hits.set(pathname, (hits.get(pathname) ?? 0) + 1);
      if ((hits.get(pathname) ?? 0) <= (limited[pathname] ?? 0)) {
        return { url, status: 429, headers: { "content-type": "text/plain" }, body: "" };
      }
      const anchors = (links[pathname] ?? []).map((href) => `<a href="${href}">page</a>`).join("");
      return {
        url,
        status: 200,
        headers: { "content-type": "text/html" },
        body: `<!doctype html><html lang="en"><head><title>Page title for ${pathname}</title></head><body><main><h1>Page</h1>${anchors}</main></body></html>`,
      };
    },
  };
  return { fetcher, hits };
}

function crawl(fetcher: PageFetcher, pageCap = 50) {
  return crawlSite({ domain: "shop.example", pageCap, fetcher, renderer: async () => null, delayMs: 0, wait: async () => undefined });
}

function evaluate(crawled: Awaited<ReturnType<typeof crawl>>) {
  return evaluateAudit({
    domain: "shop.example",
    pages: crawled.pages,
    blocked: crawled.blocked,
    sitemapFound: crawled.sitemapFound,
    robots: crawled.robots,
    llmsTxt: crawled.llmsTxt,
  });
}

function repeat(code: string, severity: ScoredIssue["severity"], count: number): ScoredIssue[] {
  return Array.from({ length: count }, () => ({ code, severity, status: "open" }));
}

describe("site health matches the size of the problem", () => {
  it("does not sink a site over one small note on every page", () => {
    expect(siteHealthScore(repeat("title_long", "low", 400), 400)).toBe(99);
    expect(siteHealthScore(repeat("missing_h1", "medium", 400), 400)).toBe(94);
  });

  it("drops as a high issue reaches more pages, and keeps a dead site near zero", () => {
    const few = siteHealthScore(repeat("missing_title", "high", 4), 400);
    const all = siteHealthScore(repeat("missing_title", "high", 400), 400);
    expect(few).toBeGreaterThan(all);
    expect(all).toBe(60);
    expect(siteHealthScore(repeat("http_status", "high", 400), 400)).toBe(1);
  });

  it("does not charge for a passing check or a page the crawler could not read", () => {
    const passing: ScoredIssue = { code: "ai_crawler_blocked", severity: "low", status: "open" };
    expect(isPassingCheck(passing)).toBe(true);
    expect(isPassingCheck({ code: "ai_crawler_blocked", severity: "medium" })).toBe(false);
    expect(siteHealthScore([passing, ...repeat("fetch_rate_limited", "low", 50)], 100)).toBe(100);
  });
});

describe("a crawl in progress", () => {
  const run = (id: string, status: string, coverage: string) => ({ id, status, coverage });
  const runs = [run("running", "running", "partial"), run("pass-2", "completed", "partial"), run("pass-1", "completed", "partial"), run("full", "completed", "complete")];

  it("keeps showing the last complete crawl", () => {
    expect(latestReadableRun(runs)?.id).toBe("full");
    expect(completeRuns(runs).map((item) => item.id)).toEqual(["full"]);
  });

  it("shows a partial crawl only when nothing else exists", () => {
    expect(latestReadableRun(runs.slice(0, 3))?.id).toBe("pass-2");
    expect(latestReadableRun([run("running", "running", "partial")])).toBeNull();
  });
});

describe("rate-limited pages", () => {
  it("tries a limited page again at the end, so pages it links to are not called orphans", async () => {
    // The listing is the only page that links to the post. It is limited for the whole first visit.
    const { fetcher, hits } = site({ "/": ["/listing", "/about"], "/listing": ["/post"], "/about": ["/"], "/post": ["/"] }, { "/listing": 3 });
    const crawled = await crawl(fetcher);
    expect(hits.get("/listing")).toBe(4);
    expect(crawled.pages.some((page) => page.requestedUrl.endsWith("/post"))).toBe(true);
    const codes = evaluate(crawled).map((issue) => issue.code);
    expect(codes).not.toContain("fetch_rate_limited");
    expect(codes).not.toContain("orphan_page");
  });

  it("reports a page it never read and makes no orphan claim from missing links", async () => {
    const { fetcher } = site({ "/": ["/listing", "/about"], "/about": ["/"] }, { "/listing": 99 });
    const findings = evaluate(await crawl(fetcher));
    expect(findings.filter((issue) => issue.code === "fetch_rate_limited")).toHaveLength(1);
    const inlinkCodes = ["orphan_page", "single_internal_link", "crawl_depth"];
    expect(findings.filter((issue) => inlinkCodes.includes(issue.code))).toEqual([]);
  });

  it("still saves pages when the site limits everything", async () => {
    const paths = Array.from({ length: 20 }, (_, index) => `/p${index}`);
    const { fetcher } = site({ "/": paths }, Object.fromEntries(paths.map((path) => [path, 99])));
    const crawled = await crawlSite({
      domain: "shop.example",
      pageCap: 50,
      fetcher,
      renderer: async () => null,
      delayMs: 0,
      wait: async () => undefined,
    });
    expect(crawled.pages).toHaveLength(21);
  });
});

describe("home table", () => {
  async function project(stores: Stores, name: string) {
    return stores.projects.create({
      name,
      primaryDomain: "riverbend.example",
      competitorDomains: ["rival.example"],
      monthlyApiBudgetUsd: 6,
      seedKeywords: ["grass fed beef"],
      businessSummary: "Sells grass-fed beef boxes to households.",
    });
  }

  async function saveHistory(stores: Stores, projectId: string, traffic: number, fetchedAt: string) {
    const { hash, canonical } = cacheKey("labs.historical_rank_overview", { target: "riverbend.example", location_code: 2840, language_code: "en" });
    await stores.cache.upsert({
      projectId,
      endpoint: "labs.historical_rank_overview",
      paramsHash: hash,
      params: canonical,
      rawPayload: {},
      rows: [{ year: 2026, month: 10, organicEtv: traffic, organicCount: 25 }],
      meta: { totalCount: 1, itemsCount: 1 },
      costUsd: 0,
      source: "mock",
      fetchedAt: new Date(fetchedAt),
      expiresAt: new Date("2027-01-01T00:00:00.000Z"),
    });
  }

  it("uses the newest snapshot of the domain, the one the Domain page shows", async () => {
    const stores = createMemoryStores();
    const client = await project(stores, "Riverbend");
    const other = await project(stores, "Riverbend pitch");
    await saveHistory(stores, client.id, 3799, "2026-10-01T00:00:00.000Z");
    await saveHistory(stores, other.id, 7049, "2026-11-20T00:00:00.000Z");
    const rows = await loadPortfolio(stores, [client]);
    expect(rows[0]?.traffic.value).toBe(7049);
  });

  it("ignores partial passes in the health score and its change", async () => {
    const stores = createMemoryStores();
    const client = await project(stores, "Riverbend");
    const save = async (startedAt: string, coverage: "partial" | "complete") => {
      const run = await stores.audits.createRun({ projectId: client.id, mode: "mock", pageCap: 10, startedAt: new Date(startedAt) });
      await stores.audits.finishRun(client.id, run.id, { status: "completed", pagesCrawled: 2, issueCount: 1, error: null, finishedAt: new Date(startedAt), coverage });
      return run;
    };
    const full = await save("2026-11-01T00:00:00.000Z", "complete");
    await save("2026-11-02T00:00:00.000Z", "partial");
    await stores.audits.insertIssues(client.id, [
      { projectId: client.id, runId: full.id, url: "https://riverbend.example/", category: "on_page", severity: "high", code: "missing_title", message: "Missing title", evidence: "", priority: 80, status: "open" },
    ]);
    const rows = await loadPortfolio(stores, [client]);
    expect(rows[0]?.siteHealth).toEqual({ value: 72, delta: null });
  });
});
