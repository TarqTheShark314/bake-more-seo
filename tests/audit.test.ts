import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { createAsanaClient } from "@/lib/audits/asana";
import {
  AUDIT_CRAWL_STOP_BUFFER_SECONDS,
  AUDIT_FUNCTION_MAX_DURATION_SECONDS,
  AUDIT_RESPONSE_RESERVE_SECONDS,
  AUDIT_STALE_RUN_GRACE_SECONDS,
  auditFindingsDeadlineMs,
  clampPageCap,
  DEFAULT_CRAWL_PAGE_CAP,
  estimateLiveCrawlMs,
  LIVE_CRAWL_DELAY_MS,
  LIVE_CRAWL_FETCH_RESERVE_MS,
  liveCrawlBudgetError,
  liveCrawlPlanningBudgetMs,
  MAX_CRAWL_PAGE_CAP,
  maxPageCapForBudget,
} from "@/lib/audits/constants";
import type { CrawlCheckpoint } from "@/lib/audits/checkpoint";
import { crawlSite } from "@/lib/audits/crawl";
import { createWordPressConnector, resolveCmsConnector } from "@/lib/audits/cms";
import type { PageFetcher, RawResponse } from "@/lib/audits/fetch";
import { createFixtureFetcher } from "@/lib/audits/fixtures";
import { pageNeedsJsRender } from "@/lib/audits/playwright";
import { parseRobots } from "@/lib/audits/robots";
import { evaluateAudit } from "@/lib/audits/rules";
import { runSiteAudit } from "@/lib/audits/run";
import { runScheduledAudit } from "@/lib/schedule/audits";
import { handleAuditSchedule } from "@/lib/schedule/http";
import { fixableField } from "@/lib/audits/types";
import { readinessFromIssues } from "@/lib/aeo/aggregate";
import { applyCmsFix, approveCmsFix, createCmsDraft, exportIssuesToAsana, publishCmsFix } from "@/lib/audits/workflow";
import { parseCrawlPageCap, validateProjectInput } from "@/lib/projects/validation";
import { createMemoryStores } from "@/lib/store/memory";

const root = path.resolve(__dirname, "../src/lib/audits");

function codesFor(issues: Array<{ url: string; code: string }>, pathname: string) {
  return issues
    .filter((issue) => {
      try {
        return new URL(issue.url).pathname === pathname;
      } catch {
        return false;
      }
    })
    .map((issue) => issue.code)
    .sort();
}

function htmlResponse(url: string, body: string, status = 200, headers: Record<string, string> = {}): RawResponse {
  return { url, status, headers: { "content-type": "text/html; charset=utf-8", ...headers }, body };
}

describe("audit rules on the Riverbend fixture", () => {
  it("flags technical, on-page, and AEO issues without leaving the fixture", async () => {
    const domain = "riverbend.example";
    const fetcher = createFixtureFetcher(domain);
    const calls: string[] = [];
    const wrapped: PageFetcher = {
      async fetch(url: string) {
        calls.push(url);
        return fetcher.fetch(url);
      },
    };
    const crawled = await crawlSite({ domain, pageCap: 50, fetcher: wrapped, renderer: async () => null, delayMs: 0 });
    const issues = evaluateAudit({
      domain,
      pages: crawled.pages,
      blocked: crawled.blocked,
      sitemapFound: crawled.sitemapFound,
      robots: crawled.robots,
      llmsTxt: crawled.llmsTxt,
    }).map((issue) => ({ ...issue, status: "open" as const }));

    expect(calls.filter((url) => url === "https://riverbend.example/llms.txt")).toHaveLength(1);
    expect(crawled.pages.some((page) => /\/(?:llms|robots)\.txt$/.test(new URL(page.requestedUrl).pathname) || /\/(?:llms|robots)\.txt$/.test(new URL(page.finalUrl).pathname))).toBe(false);
    expect(calls.some((url) => url.includes("/private"))).toBe(false);
    expect(crawled.pages.length).toBeLessThanOrEqual(50);
    expect(codesFor(issues, "/")).toEqual([
      "ai_last_modified_missing",
      "ai_page_short",
      "ai_semantic_html",
      "answer_first_heading",
      "broken_internal_link",
      "entity_inconsistency",
      "http_link",
      "image_missing_alt",
      "missing_hsts",
      "schema_faq",
      "schema_localbusiness",
      "schema_product",
    ]);
    expect(codesFor(issues, "/about")).toEqual([
      "ai_last_modified_missing",
      "ai_page_short",
      "ai_semantic_html",
      "low_word_count",
      "missing_h1",
      "missing_meta_description",
      "single_internal_link",
      "thin_content",
      "title_too_short",
    ]);
    expect(codesFor(issues, "/faq")).toEqual(expect.arrayContaining(["faq_without_schema", "missing_jsonld"]));
    expect(codesFor(issues, "/how-to-start")).toEqual(["ai_last_modified_missing", "ai_page_short", "ai_semantic_html", "howto_without_schema", "low_word_count", "single_internal_link"]);
    expect(codesFor(issues, "/blog/river-notes")).toEqual(["ai_last_modified_missing", "ai_page_short", "ai_semantic_html", "duplicate_title", "low_word_count", "single_internal_link"]);
    expect(codesFor(issues, "/blog/notes-archive")).toEqual([
      "ai_last_modified_missing",
      "ai_page_short",
      "ai_semantic_html",
      "answer_first_heading",
      "duplicate_title",
      "low_word_count",
      "missing_jsonld",
      "single_internal_link",
      "unclear_answer_block",
    ]);
    expect(codesFor(issues, "/contact")).toEqual([
      "ai_last_modified_missing",
      "ai_page_short",
      "ai_semantic_html",
      "dead_end_page",
      "image_missing_alt",
      "low_word_count",
      "multiple_h1",
      "single_internal_link",
    ]);
    expect(codesFor(issues, "/legacy")).toEqual(["not_https"]);
    expect(codesFor(issues, "/gone")).toEqual(["http_status", "sitemap_incorrect"]);
    expect(codesFor(issues, "/canonical-off")).toEqual([
      "ai_last_modified_missing",
      "ai_page_short",
      "ai_semantic_html",
      "canonical_mismatch",
      "low_word_count",
      "single_internal_link",
      "sitemap_incorrect",
    ]);
    expect(codesFor(issues, "/noindex")).toEqual(["meta_noindex", "sitemap_incorrect"]);
    expect(codesFor(issues, "/chain")).toEqual(["redirect_chain"]);
    expect(codesFor(issues, "/redirect-me")).toEqual(["redirect_permanent"]);
    expect(codesFor(issues, "/app")).toEqual(["js_render_required"]);
    expect(codesFor(issues, "/policy")).toEqual(["ai_last_modified_missing", "ai_page_short", "ai_semantic_html", "invalid_jsonld", "low_word_count", "orphan_page"]);
    expect(codesFor(issues, "/services")).toEqual(["ai_last_modified_missing", "ai_page_short", "ai_semantic_html", "low_word_count", "meta_description_length", "single_internal_link", "title_too_long"]);
    expect(codesFor(issues, "/private")).toEqual(["robots_disallowed"]);
    expect(issues.some((issue) => issue.code === "missing_sitemap")).toBe(false);
    expect(issues.some((issue) => issue.code === "schema_org")).toBe(false);
    expect(issues.every((issue) => issue.evidence.length > 0)).toBe(true);
    expect(issues.find((issue) => issue.code === "robots_ai_bots")).toMatchObject({
      url: "https://riverbend.example/robots.txt",
      severity: "high",
      evidence: "GPTBot is disallowed for /",
    });
    expect(issues.find((issue) => issue.code === "llms_txt_missing")?.url).toBe("https://riverbend.example/llms.txt");
    expect(readinessFromIssues(issues).score).toBe(12.5);
    expect(readinessFromIssues(issues.map((issue) => (issue.code === "schema_faq" ? { ...issue, status: "ignored" as const } : issue))).score).toBe(12.5);
    expect(
      readinessFromIssues(
        issues.map((issue) => (issue.code === "schema_faq" || issue.code === "faq_without_schema" ? { ...issue, status: "ignored" as const } : issue)),
      ).score,
    ).toBe(25);
    let ignoredAnswer = false;
    const oneAnswerIgnored = issues.map((issue) => {
      if (!ignoredAnswer && issue.code === "answer_first_heading") {
        ignoredAnswer = true;
        return { ...issue, status: "ignored" as const };
      }
      return issue;
    });
    expect(oneAnswerIgnored.filter((issue) => issue.code === "answer_first_heading" && issue.status === "open")).toHaveLength(1);
    expect(readinessFromIssues(oneAnswerIgnored).score).toBe(12.5);
    expect(fixableField("schema_org")).toBeNull();
    expect(fixableField("answer_first_heading")).toBeNull();
    expect(fixableField("robots_ai_bots")).toBeNull();
  });
});

describe("crawler politeness", () => {
  it("stops at the page cap and records a missing sitemap", async () => {
    const crawled = await crawlSite({
      domain: "riverbend.example",
      pageCap: 2,
      fetcher: createFixtureFetcher("riverbend.example"),
      renderer: async () => null,
      delayMs: 0,
    });
    expect(crawled.pages).toHaveLength(2);
    const fetched = crawled.pages.map((page) => new URL(page.requestedUrl).pathname);
    expect(fetched[0]).toBe("/");
  });

  it("respects robots.txt, does not follow off-site redirects, and caps crawl-delay", async () => {
    const calls: string[] = [];
    const waits: number[] = [];
    const fetcher: PageFetcher = {
      async fetch(url: string) {
        calls.push(url);
        const parsed = new URL(url);
        if (parsed.pathname === "/robots.txt") {
          return {
            url,
            status: 200,
            headers: { "content-type": "text/plain" },
            body: "User-agent: *\nDisallow: /secret\nCrawl-delay: 10\n",
          };
        }
        if (parsed.pathname === "/sitemap.xml") {
          return { url, status: 404, headers: { "content-type": "text/plain" }, body: "" };
        }
        if (parsed.pathname === "/jump") {
          return { url, status: 301, headers: { location: "https://evil.example/phish", "content-type": "text/plain" }, body: "" };
        }
        const next = parsed.pathname === "/" ? '<a href="/secret">Secret</a><a href="/jump">Jump</a><a href="/ok">Ok</a>' : "";
        return htmlResponse(url, `<!doctype html><html><head><title>Page ${parsed.pathname}</title></head><body><h1>Hi</h1>${next}</body></html>`);
      },
    };
    const crawled = await crawlSite({
      domain: "riverbend.example",
      pageCap: 10,
      fetcher,
      renderer: async () => null,
      delayMs: 0,
      wait: async (ms) => {
        waits.push(ms);
      },
    });
    expect(calls.some((url) => url.includes("evil.example"))).toBe(false);
    expect(calls.some((url) => url.includes("/secret"))).toBe(false);
    expect(crawled.blocked.some((item) => item.url.includes("/secret"))).toBe(true);
    expect(crawled.sitemapFound).toBe(false);
    expect(waits.some((ms) => ms === 5_000)).toBe(true);
    expect(waits.every((ms) => ms <= 5_000)).toBe(true);
    const issues = evaluateAudit({
      domain: "riverbend.example",
      pages: crawled.pages,
      blocked: crawled.blocked,
      sitemapFound: crawled.sitemapFound,
      robots: crawled.robots,
      llmsTxt: crawled.llmsTxt,
    });
    expect(issues.some((issue) => issue.code === "redirect_off_host")).toBe(true);
    expect(issues.some((issue) => issue.code === "missing_sitemap")).toBe(true);
    expect(issues.some((issue) => issue.code === "robots_disallowed")).toBe(true);
  });

  it("renders a JavaScript shell only through the injected renderer", async () => {
    expect(pageNeedsJsRender('<html><body><div id="__next"></div><noscript>Enable JavaScript</noscript></body></html>')).toBe(true);
    expect(pageNeedsJsRender(`<html><body><h1>Ready</h1><p>${"word ".repeat(80)}</p></body></html>`)).toBe(false);
    const fetcher = createFixtureFetcher("riverbend.example");
    const rendered = await crawlSite({
      domain: "riverbend.example",
      pageCap: 50,
      fetcher,
      delayMs: 0,
      renderer: async () =>
        `<!doctype html><html><head><title>Rendered Riverbend app view</title><link rel="canonical" href="https://riverbend.example/app"><meta name="description" content="A rendered app shell with enough copy to stand on its own for the audit."></head><body><h1>Rendered Riverbend app view</h1><h2>Loaded</h2><p>${"word ".repeat(120)}</p><a href="/">Home</a><script type="application/ld+json">{"@context":"https://schema.org","@type":"WebPage","name":"Rendered"}</script></body></html>`,
    });
    const issues = evaluateAudit({
      domain: "riverbend.example",
      pages: rendered.pages,
      blocked: rendered.blocked,
      sitemapFound: rendered.sitemapFound,
      robots: rendered.robots,
      llmsTxt: rendered.llmsTxt,
    });
    expect(codesFor(issues, "/app")).not.toContain("js_render_required");
    expect(rendered.pages.find((page) => new URL(page.finalUrl).pathname === "/app")?.jsRendered).toBe(true);
  });
});

describe("robots parser", () => {
  it("lets the longest rule win and prefers the audit agent", () => {
    const robots = parseRobots(
      ["User-agent: *", "Disallow: /", "User-agent: SEOPlatformAudit", "Allow: /", "Disallow: /private", "Crawl-delay: 1", "Sitemap: https://riverbend.example/sitemap.xml"].join("\n"),
    );
    expect(robots.isAllowed("https://riverbend.example/about")).toBe(true);
    expect(robots.isAllowed("https://riverbend.example/private")).toBe(false);
    expect(robots.crawlDelaySec).toBe(1);
    expect(robots.sitemaps).toEqual(["https://riverbend.example/sitemap.xml"]);
  });
});

describe("audit persistence, Asana, and CMS", () => {
  it("stores issues per project, carries ignored status, and never calls DataForSEO or fetch", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("network should not be used"));
    const stores = createMemoryStores();
    const project = await stores.projects.create(
      validateProjectInput({
        name: "Riverbend",
        primaryDomain: "riverbend.example",
        competitorDomainsRaw: "tracked-rival.com",
        monthlyApiBudgetRaw: "40",
      }),
    );
    const other = await stores.projects.create(
      validateProjectInput({
        name: "Other",
        primaryDomain: "other.example",
        competitorDomainsRaw: "tracked-rival.com",
        monthlyApiBudgetRaw: "",
      }),
    );
    const spendBefore = await stores.spend.list(project.id, 10);
    const first = await runSiteAudit({ project, stores, env: { AUDIT_MODE: "mock" } });
    const secondProject = await runSiteAudit({ project: other, stores, env: { AUDIT_MODE: "mock" } });
    expect(first.mode).toBe("mock");
    expect(first.issues.length).toBeGreaterThan(0);
    expect(first.issues.every((issue) => issue.projectId === project.id)).toBe(true);
    expect(secondProject.issues.every((issue) => issue.projectId === other.id)).toBe(true);
    expect((await stores.audits.listIssues(project.id, first.run.id)).some((issue) => issue.projectId === other.id)).toBe(false);
    expect(await stores.spend.list(project.id, 10)).toEqual(spendBefore);

    const image = first.issues.find((issue) => issue.code === "image_missing_alt" && new URL(issue.url).pathname === "/");
    const heading = first.issues.find((issue) => issue.code === "missing_h1");
    expect(image && heading).toBeTruthy();
    await stores.audits.setIssueStatus(project.id, image!.id, "ignored", new Date());
    await stores.audits.setIssueStatus(project.id, heading!.id, "resolved", new Date());
    const rerun = await runSiteAudit({ project, stores, env: { AUDIT_MODE: "mock" } });
    const ignored = rerun.issues.find((issue) => issue.code === "image_missing_alt" && new URL(issue.url).pathname === "/");
    const reopened = rerun.issues.find((issue) => issue.code === "missing_h1");
    expect(ignored?.status).toBe("ignored");
    expect(reopened?.status).toBe("open");
    expect(await stores.audits.setIssueStatus(other.id, image!.id, "ignored", new Date())).toBeNull();

    const open = rerun.issues.find((issue) => issue.status === "open" && issue.code === "not_https");
    expect(open).toBeTruthy();
    await expect(exportIssuesToAsana({ stores, projectId: project.id, issueIds: [open!.id], env: {} })).rejects.toThrow(/not configured/);
    expect(await stores.audits.listExports(project.id)).toEqual([]);
    await expect(exportIssuesToAsana({ stores, projectId: project.id, issueIds: [ignored!.id], env: {} })).rejects.toThrow(/open issues/);
    await expect(exportIssuesToAsana({ stores, projectId: other.id, issueIds: [open!.id], env: {} })).rejects.toThrow(/not on this project/);
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });

  it("requires approval before a mock CMS apply and does not publish", async () => {
    const fetchSpy = vi.fn();
    const stores = createMemoryStores();
    const project = await stores.projects.create(
      validateProjectInput({
        name: "Riverbend",
        primaryDomain: "riverbend.example",
        competitorDomainsRaw: "tracked-rival.com",
        monthlyApiBudgetRaw: "",
        cmsProviderRaw: "wordpress",
      }),
    );
    const result = await runSiteAudit({ project, stores, env: { AUDIT_MODE: "mock" } });
    const issue = result.issues.find((item) => item.code === "title_too_short");
    expect(issue).toBeTruthy();
    const draft = await createCmsDraft({
      stores,
      projectId: project.id,
      issueId: issue!.id,
      provider: "wordpress",
      proposedValue: "About the Riverbend garden",
      env: {},
    });
    expect(draft.status).toBe("draft");
    expect(draft.published).toBe(false);
    await expect(applyCmsFix({ stores, projectId: project.id, fixId: draft.id, env: {}, fetchImpl: fetchSpy as typeof fetch })).rejects.toThrow(/Approve/);
    await approveCmsFix({ stores, projectId: project.id, fixId: draft.id });
    const applied = await applyCmsFix({ stores, projectId: project.id, fixId: draft.id, env: {}, fetchImpl: fetchSpy as typeof fetch });
    expect(applied.status).toBe("applied");
    expect(applied.published).toBe(false);
    expect(applied.wrote).toBe(false);
    expect(applied.preview).toContain("About the Riverbend garden");
    expect(fetchSpy).not.toHaveBeenCalled();
    await expect(publishCmsFix({ stores, projectId: project.id, fixId: draft.id, env: { CMS_ALLOW_PUBLISH: "1" } })).rejects.toThrow(/cannot publish/);
    expect(resolveCmsConnector("wordpress", {}).mode).toBe("mock");
  });

  it("sends a WordPress draft and an Asana task only through the injected client", async () => {
    const calls: Array<{ url: string; body: string }> = [];
    const fetchImpl = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(url), body: String(init?.body ?? "") });
      if (String(url).includes("asana.com")) {
        return new Response(JSON.stringify({ data: { gid: "123", permalink_url: "https://app.asana.com/0/1/123" } }), { status: 200 });
      }
      return new Response(JSON.stringify({ id: 44 }), { status: 201 });
    }) as typeof fetch;
    const asana = createAsanaClient({ ASANA_ACCESS_TOKEN: "token", ASANA_PROJECT_GID: "999" }, fetchImpl);
    const task = await asana.createTask({ name: "Title", notes: "Evidence" });
    expect(asana.mode).toBe("live");
    expect(task).toEqual({ gid: "123", url: "https://app.asana.com/0/1/123" });
    const wordpress = createWordPressConnector(
      { WP_BASE_URL: "https://wp.example", WP_USERNAME: "editor", WP_APP_PASSWORD: "secret" },
      fetchImpl,
    );
    const draft = await wordpress.apply({
      provider: "wordpress",
      url: "https://riverbend.example/about",
      field: "title",
      value: "About the Riverbend garden",
      mode: "draft",
    });
    expect(draft.published).toBe(false);
    expect(draft.wrote).toBe(true);
    expect(draft.externalId).toBe("44");
    const post = calls.find((call) => call.url.endsWith("/wp-json/wp/v2/posts"));
    expect(post?.body).toContain('"status":"draft"');
    expect(calls.some((call) => call.url.includes("dataforseo"))).toBe(false);
  });
});

describe("crawl page cap", () => {
  it("allows 1500 pages and keeps the default at 50", () => {
    expect(MAX_CRAWL_PAGE_CAP).toBe(1500);
    expect(DEFAULT_CRAWL_PAGE_CAP).toBe(50);
    expect(parseCrawlPageCap("1500")).toBe(1500);
    expect(parseCrawlPageCap("200")).toBe(200);
    expect(parseCrawlPageCap(undefined)).toBe(50);
    expect(parseCrawlPageCap("")).toBe(50);
    expect(clampPageCap(1500)).toBe(1500);
    expect(clampPageCap(1501)).toBe(1500);
    expect(clampPageCap(undefined)).toBe(50);
    expect(() => parseCrawlPageCap("1501")).toThrow(/1 to 1500/);
    expect(() => parseCrawlPageCap("0")).toThrow(/1 to 1500/);
  });

  it("plans a live crawl for the 300s Hobby limit at about 1.1s per page", () => {
    expect(AUDIT_FUNCTION_MAX_DURATION_SECONDS).toBe(300);
    expect(AUDIT_CRAWL_STOP_BUFFER_SECONDS).toBe(90);
    expect(AUDIT_RESPONSE_RESERVE_SECONDS).toBe(20);
    expect(AUDIT_CRAWL_STOP_BUFFER_SECONDS).toBeGreaterThan(AUDIT_RESPONSE_RESERVE_SECONDS);
    expect(LIVE_CRAWL_DELAY_MS).toBe(250);
    expect(LIVE_CRAWL_DELAY_MS + LIVE_CRAWL_FETCH_RESERVE_MS).toBe(1_100);
    const budgetMs = AUDIT_FUNCTION_MAX_DURATION_SECONDS * 1000;
    const planningMs = liveCrawlPlanningBudgetMs(budgetMs);
    expect(planningMs).toBe(210_000);
    expect(auditFindingsDeadlineMs(0, budgetMs)).toBe(280_000);
    const riverbend = estimateLiveCrawlMs(500, LIVE_CRAWL_DELAY_MS);
    expect(riverbend).toBeGreaterThan(budgetMs);
    const perPass = maxPageCapForBudget(LIVE_CRAWL_DELAY_MS, planningMs);
    expect(perPass).toBeGreaterThan(180);
    expect(perPass).toBeLessThan(250);
    expect(Math.ceil(420 / perPass)).toBeLessThanOrEqual(3);
    expect(Math.ceil(500 / perPass)).toBeLessThanOrEqual(4);
    expect(liveCrawlBudgetError(500, LIVE_CRAWL_DELAY_MS, budgetMs)).toMatch(/stops at 300s/);
    expect(liveCrawlBudgetError(500, LIVE_CRAWL_DELAY_MS, budgetMs)).toMatch(/continue until the page cap/);
    expect(liveCrawlBudgetError(1500, LIVE_CRAWL_DELAY_MS, budgetMs)).toMatch(/stops at 300s/);
  });

  it("keeps a 500-page cap and completes when the site is smaller than one pass", async () => {
    const fetch = vi.fn(async (url: string) => {
      const parsed = new URL(url);
      if (parsed.pathname === "/robots.txt" || parsed.pathname === "/sitemap.xml" || parsed.pathname === "/llms.txt") {
        return { url, status: 404, headers: { "content-type": "text/plain" }, body: "" };
      }
      return htmlResponse(url, "<!doctype html><html><head><title>Shop</title></head><body><h1>Shop</h1></body></html>");
    });
    const stores = createMemoryStores();
    const project = await stores.projects.create({
      name: "Riverbend",
      primaryDomain: "shop.example.com",
      competitorDomains: [],
      monthlyApiBudgetUsd: null,
      crawlPageCap: 500,
    });
    const result = await runSiteAudit({
      project,
      stores,
      env: { AUDIT_MODE: "live", AUDIT_PLAYWRIGHT: "0" },
      pageCap: 500,
      fetcher: { fetch },
      renderer: async () => null,
    });
    expect(fetch).toHaveBeenCalled();
    expect(result.run.status).toBe("completed");
    expect(result.run.pageCap).toBe(500);
    expect(result.run.pagesCrawled).toBe(1);
    expect(result.run.coverage).toBe("complete");
    expect(result.run.passIndex).toBe(1);
    expect(result.run.error).toBeNull();
    expect(await stores.audits.getCheckpoint(project.id, result.run.id)).toBeNull();
  });

  it("refuses a live crawl when even one page cannot finish before the save buffer", async () => {
    const fetch = vi.fn();
    const stores = createMemoryStores();
    const project = await stores.projects.create({
      name: "Live shop",
      primaryDomain: "shop.example.com",
      competitorDomains: [],
      monthlyApiBudgetUsd: null,
      crawlPageCap: 1500,
    });
    await expect(
      runSiteAudit({
        project,
        stores,
        env: { AUDIT_MODE: "live" },
        pageCap: 1500,
        budgetMs: 1_000,
        fetcher: { fetch },
      }),
    ).rejects.toThrow(/function limit|stops at 1s/);
    expect(fetch).not.toHaveBeenCalled();
    expect(await stores.audits.listRuns(project.id, 5)).toEqual([]);
  });

  it("crawls a live cap when the function budget can hold the delay", async () => {
    const fetcher: PageFetcher = {
      async fetch(url: string) {
        const parsed = new URL(url);
        if (parsed.pathname === "/robots.txt" || parsed.pathname === "/sitemap.xml" || parsed.pathname === "/llms.txt") {
          return { url, status: 404, headers: { "content-type": "text/plain" }, body: "" };
        }
        return htmlResponse(url, "<!doctype html><html><head><title>Shop</title></head><body><h1>Shop</h1></body></html>");
      },
    };
    const stores = createMemoryStores();
    const project = await stores.projects.create({
      name: "Live shop",
      primaryDomain: "shop.example.com",
      competitorDomains: [],
      monthlyApiBudgetUsd: null,
      crawlPageCap: 1500,
    });
    const result = await runSiteAudit({
      project,
      stores,
      env: { AUDIT_MODE: "live", AUDIT_PLAYWRIGHT: "0" },
      pageCap: 1500,
      fetcher,
      renderer: async () => null,
    });
    expect(result.mode).toBe("live");
    expect(result.run.pageCap).toBe(1500);
    expect(result.run.pagesCrawled).toBe(1);
    expect(result.run.coverage).toBe("complete");
    expect(result.run.status).toBe("completed");
    expect(result.run.error).toBeNull();
  });

  it("stops before the page loop when robots Crawl-delay cannot finish inside the budget", async () => {
    const calls: string[] = [];
    const fetcher: PageFetcher = {
      async fetch(url: string) {
        calls.push(url);
        return {
          url,
          status: 200,
          headers: { "content-type": "text/plain" },
          body: "User-agent: *\nCrawl-delay: 10\n",
        };
      },
    };
    await expect(
      crawlSite({
        domain: "shop.example.com",
        pageCap: 1500,
        fetcher,
        renderer: async () => null,
        delayMs: LIVE_CRAWL_DELAY_MS,
        maxDurationMs: 20_000,
        wait: async () => {},
      }),
    ).rejects.toThrow(/Crawl-delay/);
    expect(calls).toEqual(["https://shop.example.com/robots.txt"]);
  });

  it("fails a scheduled live audit when the remaining function budget is too small", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("network should not be used"));
    const stores = createMemoryStores();
    const project = await stores.projects.create({
      name: "Live shop",
      primaryDomain: "shop.example.com",
      competitorDomains: [],
      monthlyApiBudgetUsd: null,
      crawlPageCap: 1500,
    });
    const result = await runScheduledAudit({
      project,
      stores,
      env: { AUDIT_MODE: "live" },
      force: true,
      budgetMs: 1_000,
    });
    expect(result.status).toBe("failed");
    expect(result.error).toMatch(/function limit|stops at 1s/);
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });

  it("stops the crawl for the time budget, saves the pages already fetched, and finishes the run", async () => {
    const clock = { now: 1_000_000 };
    const started = clock.now;
    let contentPages = 0;
    const fetcher: PageFetcher = {
      async fetch(url: string) {
        const parsed = new URL(url);
        if (parsed.pathname === "/robots.txt" || parsed.pathname === "/sitemap.xml" || parsed.pathname === "/llms.txt") {
          return { url, status: 404, headers: { "content-type": "text/plain" }, body: "" };
        }
        contentPages += 1;
        if (contentPages >= 2) {
          clock.now = started + (AUDIT_FUNCTION_MAX_DURATION_SECONDS - AUDIT_CRAWL_STOP_BUFFER_SECONDS) * 1000;
        }
        const next = `/p/${contentPages + 1}`;
        return htmlResponse(
          url,
          `<!doctype html><html><head><title>Page ${contentPages}</title></head><body><h1>Page ${contentPages}</h1><a href="${next}">Next</a></body></html>`,
        );
      },
    };
    const stores = createMemoryStores();
    const project = await stores.projects.create({
      name: "Live shop",
      primaryDomain: "shop.example.com",
      competitorDomains: [],
      monthlyApiBudgetUsd: null,
      crawlPageCap: 500,
    });
    const result = await runSiteAudit({
      project,
      stores,
      env: { AUDIT_MODE: "live", AUDIT_PLAYWRIGHT: "0" },
      pageCap: 500,
      fetcher,
      renderer: async () => null,
      clock: () => clock.now,
    });
    expect(contentPages).toBe(2);
    expect(result.run.status).toBe("completed");
    expect(result.run.pagesCrawled).toBe(2);
    expect(result.run.pageCap).toBe(500);
    expect(result.run.coverage).toBe("partial");
    expect(result.run.passIndex).toBe(1);
    expect(result.run.pagesCrawled).toBeLessThan(result.run.pageCap);
    expect(result.issues).toEqual([]);
    expect(result.run.error).toMatch(/chunk budget/i);
    expect(result.run.error).toMatch(/200s/);
    expect(result.run.error).toMatch(/120 pages/);
    expect(result.run.error).not.toMatch(/90s/);
    expect(result.run.error).toMatch(/another pass will continue/i);
    expect(result.run.error).toMatch(/interim findings were deferred/i);
    expect(result.run.error).toMatch(/scoring runs once/i);
    expect(result.run.error).not.toMatch(/lowered from/);
    expect(result.run.finishedAt).not.toBeNull();
    const checkpoint = await stores.audits.getCheckpoint(project.id, result.run.id);
    expect(checkpoint?.pages).toHaveLength(2);
    expect((checkpoint?.frontier.primary.length ?? 0) + (checkpoint?.frontier.deferred.length ?? 0)).toBeGreaterThan(0);
    const runs = await stores.audits.listRuns(project.id, 5);
    expect(runs.every((run) => run.status !== "running")).toBe(true);
  });

  it("returns needsAnotherPass when the clock is already inside the response reserve", async () => {
    const clock = { now: 1_000_000 };
    const started = clock.now;
    const fetcher: PageFetcher = {
      async fetch(url: string) {
        const parsed = new URL(url);
        if (parsed.pathname === "/robots.txt" || parsed.pathname === "/sitemap.xml" || parsed.pathname === "/llms.txt") {
          return { url, status: 404, headers: { "content-type": "text/plain" }, body: "" };
        }
        clock.now = started + AUDIT_FUNCTION_MAX_DURATION_SECONDS * 1000;
        return htmlResponse(
          url,
          "<!doctype html><html><head><title>Home</title></head><body><h1>Home</h1><a href=\"/guide\">Guide</a></body></html>",
        );
      },
    };
    const stores = createMemoryStores();
    const project = await stores.projects.create({
      name: "Riverbend",
      primaryDomain: "shop.example.com",
      competitorDomains: [],
      monthlyApiBudgetUsd: null,
      crawlPageCap: 500,
    });
    const scheduled = await runScheduledAudit({
      project,
      stores,
      env: { AUDIT_MODE: "live", AUDIT_PLAYWRIGHT: "0" },
      force: true,
      fetcher,
      renderer: async () => null,
      clock: () => clock.now,
    });
    expect(scheduled.status).toBe("ran");
    expect(scheduled.coverage).toBe("partial");
    expect(scheduled.needsAnotherPass).toBe(true);
    expect(scheduled.issueCount).toBe(0);
    expect(scheduled.passIndex).toBe(1);
    expect(scheduled.error).toMatch(/interim findings were deferred/i);
    expect(scheduled.error).toMatch(/another pass will continue/i);
    const run = (await stores.audits.listRuns(project.id, 5))[0];
    expect(run?.status).toBe("completed");
    expect(await stores.audits.getCheckpoint(project.id, run!.id)).not.toBeNull();
    expect(await stores.audits.listIssues(project.id, run!.id)).toEqual([]);
  });

  it("saves the partial before scoring and skips findings once the save lands in the response reserve", async () => {
    const clock = { now: 1_000_000 };
    const started = clock.now;
    let contentPages = 0;
    const fetcher: PageFetcher = {
      async fetch(url: string) {
        const parsed = new URL(url);
        if (parsed.pathname === "/robots.txt" || parsed.pathname === "/sitemap.xml" || parsed.pathname === "/llms.txt") {
          return { url, status: 404, headers: { "content-type": "text/plain" }, body: "" };
        }
        contentPages += 1;
        if (contentPages >= 2) {
          clock.now = started + (AUDIT_FUNCTION_MAX_DURATION_SECONDS - AUDIT_CRAWL_STOP_BUFFER_SECONDS) * 1000;
        }
        const next = `/p/${contentPages + 1}`;
        return htmlResponse(
          url,
          `<!doctype html><html><head><title>Page ${contentPages}</title></head><body><h1>Page ${contentPages}</h1><a href="${next}">Next</a></body></html>`,
        );
      },
    };
    const stores = createMemoryStores();
    const project = await stores.projects.create({
      name: "Riverbend",
      primaryDomain: "shop.example.com",
      competitorDomains: [],
      monthlyApiBudgetUsd: null,
      crawlPageCap: 500,
    });
    let issuesAtSave = -1;
    const saveCheckpoint = stores.audits.saveCheckpoint.bind(stores.audits);
    stores.audits.saveCheckpoint = async (projectId, runId, checkpoint) => {
      issuesAtSave = (await stores.audits.listIssues(projectId, runId)).length;
      await saveCheckpoint(projectId, runId, checkpoint);
      clock.now = auditFindingsDeadlineMs(started, AUDIT_FUNCTION_MAX_DURATION_SECONDS * 1000);
    };
    const result = await runSiteAudit({
      project,
      stores,
      env: { AUDIT_MODE: "live", AUDIT_PLAYWRIGHT: "0" },
      pageCap: 500,
      fetcher,
      renderer: async () => null,
      clock: () => clock.now,
    });
    expect(issuesAtSave).toBe(0);
    expect(result.issues).toEqual([]);
    expect(result.run.issueCount).toBe(0);
    expect(result.run.coverage).toBe("partial");
    expect(result.run.status).toBe("completed");
    expect(result.run.error).toMatch(/interim findings were deferred/i);
    expect((await stores.audits.getCheckpoint(project.id, result.run.id))?.pages).toHaveLength(2);
  });

  it("continues a partial crawl on the next run and rescores inlinks on the merged pages", async () => {
    const clock = { now: 1_000_000 };
    const fetched = new Map<string, number>();
    const fetcher: PageFetcher = {
      async fetch(url: string) {
        const parsed = new URL(url);
        fetched.set(parsed.pathname, (fetched.get(parsed.pathname) ?? 0) + 1);
        if (parsed.pathname === "/robots.txt" || parsed.pathname === "/sitemap.xml" || parsed.pathname === "/llms.txt") {
          return { url, status: 404, headers: { "content-type": "text/plain" }, body: "" };
        }
        if (parsed.pathname === "/") {
          clock.now += AUDIT_FUNCTION_MAX_DURATION_SECONDS * 1000;
          return htmlResponse(
            url,
            "<!doctype html><html><head><title>Home</title></head><body><h1>Home</h1><a href=\"/guide\">Guide</a></body></html>",
          );
        }
        return htmlResponse(
          url,
          "<!doctype html><html><head><title>Guide</title></head><body><h1>Guide</h1><a href=\"/\">Home</a></body></html>",
        );
      },
    };
    const stores = createMemoryStores();
    const project = await stores.projects.create({
      name: "Riverbend",
      primaryDomain: "shop.example.com",
      competitorDomains: [],
      monthlyApiBudgetUsd: null,
      crawlPageCap: 20,
    });
    const env = { AUDIT_MODE: "live", AUDIT_PLAYWRIGHT: "0" };
    const first = await runScheduledAudit({
      project,
      stores,
      env,
      force: true,
      fetcher,
      renderer: async () => null,
      clock: () => clock.now,
    });
    expect(first.status).toBe("ran");
    expect(first.coverage).toBe("partial");
    expect(first.pagesCrawled).toBe(1);
    expect(first.passIndex).toBe(1);
    expect(first.pageCap).toBe(20);
    expect(first.needsAnotherPass).toBe(true);
    expect(fetched.get("/")).toBe(1);

    const failed = await stores.audits.createRun({
      projectId: project.id,
      mode: "live",
      pageCap: 20,
      startedAt: new Date(Date.now() + 60_000),
    });
    await stores.audits.finishRun(project.id, failed.id, {
      status: "failed",
      pagesCrawled: 0,
      issueCount: 0,
      error: "killed",
      finishedAt: new Date(),
    });

    const second = await runScheduledAudit({
      project,
      stores,
      env,
      force: false,
      fetcher,
      renderer: async () => null,
      clock: () => clock.now,
    });
    expect(second.status).toBe("ran");
    expect(second.coverage).toBe("complete");
    expect(second.pagesCrawled).toBe(2);
    expect(second.passIndex).toBe(2);
    expect(second.needsAnotherPass).toBe(false);
    expect(second.error).toMatch(/complete across 2 passes/i);
    expect(fetched.get("/")).toBe(1);
    expect(fetched.get("/guide")).toBe(1);
    expect(fetched.get("/sitemap.xml")).toBe(1);

    const runs = await stores.audits.listRuns(project.id, 5);
    const continued = runs.find((run) => run.passIndex === 2);
    expect(continued?.continuesFrom).toBeTruthy();
    expect(continued?.continuesFrom).not.toBe(failed.id);
    const issues = continued ? await stores.audits.listIssues(project.id, continued.id) : [];
    const guideIssues = issues.filter((issue) => issue.url.includes("/guide"));
    expect(guideIssues.map((issue) => issue.code)).toContain("single_internal_link");
    expect(guideIssues.map((issue) => issue.code)).not.toContain("orphan_page");

    const third = await runScheduledAudit({
      project,
      stores,
      env,
      force: false,
      fetcher,
      renderer: async () => null,
      clock: () => clock.now,
    });
    expect(third.status).toBe("skipped");
    expect(third.coverage).toBe("complete");
    expect(fetched.get("/guide")).toBe(1);
    const finished = await stores.audits.listRuns(project.id, 10);
    for (const run of finished) {
      expect(await stores.audits.getCheckpoint(project.id, run.id)).toBeNull();
    }
  });

  it("drops a superseded partial checkpoint and keeps only the latest partial queue", async () => {
    const clock = { now: 1_000_000 };
    const fetcher: PageFetcher = {
      async fetch(url: string) {
        const parsed = new URL(url);
        if (parsed.pathname === "/robots.txt" || parsed.pathname === "/sitemap.xml" || parsed.pathname === "/llms.txt") {
          return { url, status: 404, headers: { "content-type": "text/plain" }, body: "" };
        }
        clock.now += AUDIT_FUNCTION_MAX_DURATION_SECONDS * 1000;
        const next = parsed.pathname === "/" ? "/guide" : parsed.pathname === "/guide" ? "/about" : "";
        const link = next ? `<a href="${next}">Next</a>` : "";
        return htmlResponse(url, `<!doctype html><html><head><title>${parsed.pathname}</title></head><body><h1>Page</h1>${link}</body></html>`);
      },
    };
    const stores = createMemoryStores();
    const project = await stores.projects.create({
      name: "Riverbend",
      primaryDomain: "shop.example.com",
      competitorDomains: [],
      monthlyApiBudgetUsd: null,
      crawlPageCap: 10,
    });
    const env = { AUDIT_MODE: "live", AUDIT_PLAYWRIGHT: "0" };
    const first = await runSiteAudit({
      project,
      stores,
      env,
      fetcher,
      renderer: async () => null,
      clock: () => clock.now,
    });
    expect(first.run.coverage).toBe("partial");
    expect(await stores.audits.getCheckpoint(project.id, first.run.id)).not.toBeNull();

    const second = await runSiteAudit({
      project,
      stores,
      env,
      fetcher,
      renderer: async () => null,
      clock: () => clock.now,
    });
    expect(second.run.coverage).toBe("partial");
    expect(second.run.continuesFrom).toBe(first.run.id);
    expect(await stores.audits.getCheckpoint(project.id, first.run.id)).toBeNull();
    expect((await stores.audits.getCheckpoint(project.id, second.run.id))?.pages.length).toBe(2);

    const third = await runSiteAudit({
      project,
      stores,
      env,
      fetcher,
      renderer: async () => null,
      clock: () => clock.now,
    });
    expect(third.run.coverage).toBe("complete");
    const runs = await stores.audits.listRuns(project.id, 10);
    for (const run of runs) {
      expect(await stores.audits.getCheckpoint(project.id, run.id)).toBeNull();
    }
  });

  it("starts a fresh crawl when the page cap no longer matches the partial", async () => {
    const clock = { now: 1_000_000 };
    let homeFetches = 0;
    const fetcher: PageFetcher = {
      async fetch(url: string) {
        const parsed = new URL(url);
        if (parsed.pathname === "/robots.txt" || parsed.pathname === "/sitemap.xml" || parsed.pathname === "/llms.txt") {
          return { url, status: 404, headers: { "content-type": "text/plain" }, body: "" };
        }
        homeFetches += 1;
        if (homeFetches === 1) clock.now += AUDIT_FUNCTION_MAX_DURATION_SECONDS * 1000;
        return htmlResponse(url, "<!doctype html><html><head><title>Home</title></head><body><h1>Home</h1><a href=\"/guide\">Guide</a></body></html>");
      },
    };
    const stores = createMemoryStores();
    const project = await stores.projects.create({
      name: "Riverbend",
      primaryDomain: "shop.example.com",
      competitorDomains: [],
      monthlyApiBudgetUsd: null,
      crawlPageCap: 20,
    });
    const first = await runSiteAudit({
      project,
      stores,
      env: { AUDIT_MODE: "live", AUDIT_PLAYWRIGHT: "0" },
      pageCap: 20,
      fetcher,
      renderer: async () => null,
      clock: () => clock.now,
    });
    expect(first.run.coverage).toBe("partial");
    const second = await runSiteAudit({
      project,
      stores,
      env: { AUDIT_MODE: "live", AUDIT_PLAYWRIGHT: "0" },
      pageCap: 21,
      fetcher,
      renderer: async () => null,
      clock: () => clock.now,
    });
    expect(second.run.continuesFrom).toBeNull();
    expect(second.run.passIndex).toBe(1);
    expect(homeFetches).toBeGreaterThan(1);
  });

  it("closes a run that is still running past the function limit and grace, then starts a new audit", async () => {
    const stores = createMemoryStores();
    const project = await stores.projects.create({
      name: "Client",
      primaryDomain: "client.example",
      competitorDomains: [],
      monthlyApiBudgetUsd: null,
      crawlPageCap: 25,
    });
    const now = new Date("2026-11-02T12:00:00.000Z");
    const limitMs = (AUDIT_FUNCTION_MAX_DURATION_SECONDS + AUDIT_STALE_RUN_GRACE_SECONDS) * 1000;
    const stale = await stores.audits.createRun({
      projectId: project.id,
      mode: "live",
      pageCap: 500,
      startedAt: new Date(now.getTime() - limitMs),
    });
    const result = await runSiteAudit({
      project,
      stores,
      env: { AUDIT_MODE: "mock", AUDIT_PLAYWRIGHT: "0" },
      now,
    });
    const closed = await stores.audits.getRun(project.id, stale.id);
    expect(closed?.status).toBe("failed");
    expect(closed?.error).toMatch(/still marked running/i);
    expect(closed?.finishedAt).toEqual(now);
    expect(result.run.status).toBe("completed");
    expect(result.run.id).not.toBe(stale.id);

    const later = new Date(now.getTime() + 60_000);
    const blocking = await stores.audits.createRun({
      projectId: project.id,
      mode: "live",
      pageCap: 25,
      startedAt: new Date(later.getTime() - 1_000),
    });
    await expect(
      runSiteAudit({
        project,
        stores,
        env: { AUDIT_MODE: "mock", AUDIT_PLAYWRIGHT: "0" },
        now: later,
      }),
    ).rejects.toThrow(/already running/);
    expect((await stores.audits.getRun(project.id, blocking.id))?.status).toBe("running");
  });

  it("closes a stale running audit when a schedule starts, including when the crawl is then skipped", async () => {
    const stores = createMemoryStores();
    const project = await stores.projects.create({
      name: "Client",
      primaryDomain: "client.example",
      competitorDomains: [],
      monthlyApiBudgetUsd: null,
      crawlPageCap: 25,
    });
    const now = new Date("2026-11-02T12:00:00.000Z");
    const fresh = await runScheduledAudit({
      project,
      stores,
      env: { AUDIT_MODE: "mock", AUDIT_PLAYWRIGHT: "0" },
      now: new Date(now.getTime() - 2 * 24 * 60 * 60 * 1000),
      force: true,
    });
    expect(fresh.status).toBe("ran");
    const limitMs = (AUDIT_FUNCTION_MAX_DURATION_SECONDS + AUDIT_STALE_RUN_GRACE_SECONDS) * 1000;
    const stale = await stores.audits.createRun({
      projectId: project.id,
      mode: "live",
      pageCap: 500,
      startedAt: new Date(now.getTime() - limitMs),
    });
    const skipped = await runScheduledAudit({
      project,
      stores,
      env: { AUDIT_MODE: "mock", AUDIT_PLAYWRIGHT: "0" },
      now,
      force: false,
    });
    expect(skipped.status).toBe("skipped");
    expect((await stores.audits.getRun(project.id, stale.id))?.status).toBe("failed");
  });

  it("publishes the 300s function limit on the audit page and the schedule route", () => {
    const page = readFileSync(path.resolve(__dirname, "../src/app/(workspace)/projects/[projectId]/audit/page.tsx"), "utf8");
    const route = readFileSync(path.resolve(__dirname, "../src/app/api/schedule/audits/route.ts"), "utf8");
    expect(page).toContain(`export const maxDuration = ${AUDIT_FUNCTION_MAX_DURATION_SECONDS}`);
    expect(route).toContain(`export const maxDuration = ${AUDIT_FUNCTION_MAX_DURATION_SECONDS}`);
    const form = readFileSync(path.resolve(__dirname, "../src/components/project-form.tsx"), "utf8");
    expect(form).toContain("about {AUDIT_CRAWL_STOP_BUFFER_SECONDS}s before the {AUDIT_FUNCTION_MAX_DURATION_SECONDS}s function limit");
    const workflow = readFileSync(path.resolve(__dirname, "../n8n/monthly-refresh.workflow.json"), "utf8");
    expect(workflow).toContain('"timeout": 360000');
    expect(workflow).toContain('"batchSize": 1');
    expect(workflow).toContain("must stay serial: limit 1 and batch size 1");
    expect(workflow).toContain("needsAnotherPass");
    expect(workflow).toContain("Audit needs another pass");
    expect(workflow).toContain("Probe partial audit");
    expect(workflow).toContain("Partial still needs a pass");
    expect(workflow).toContain("probe: true");
    expect(workflow).toContain('"onError": "continueErrorOutput"');
    expect(workflow).toContain("about 90 seconds before");
    expect(workflow).toContain("pass cap stays 20");
    expect(workflow).not.toContain("800 seconds");
    expect(workflow).toContain("DATAFORSEO_MODE=mock");
    expect(workflow).toContain("AUDIT_MODE=mock");
  });

  it("probes a saved partial without crawling, and does not continue a running row or a capped pass", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("probe must not crawl"));
    const stores = createMemoryStores();
    const project = await stores.projects.create({
      name: "Riverbend",
      primaryDomain: "shop.example.com",
      competitorDomains: [],
      monthlyApiBudgetUsd: null,
      crawlPageCap: 500,
    });
    const partial = await stores.audits.createRun({
      projectId: project.id,
      mode: "live",
      pageCap: 500,
      startedAt: new Date("2026-11-02T14:00:00.000Z"),
      passIndex: 1,
    });
    await stores.audits.finishRun(project.id, partial.id, {
      status: "completed",
      pagesCrawled: 390,
      issueCount: 0,
      error: "partial",
      finishedAt: new Date("2026-11-02T14:04:00.000Z"),
      coverage: "partial",
    });
    const checkpoint: CrawlCheckpoint = {
      version: 1,
      domain: project.primaryDomain,
      targetCap: 500,
      pass: 1,
      sitemapFound: false,
      robots: { status: null, body: null, fetchFailed: true },
      llmsTxt: { status: null, body: null, fetchFailed: true },
      blocked: [],
      frontier: {
        primary: [{ url: "https://shop.example.com/guide", key: "https://shop.example.com/guide", fromSitemap: false, seed: false }],
        deferred: [],
        queued: [],
        completed: [],
      },
      pages: [],
    };
    await stores.audits.saveCheckpoint(project.id, partial.id, checkpoint);
    const env = { SCHEDULE_SECRET: "secret", AUDIT_MODE: "live" };
    const probed = await handleAuditSchedule({
      env,
      authorization: "Bearer secret",
      body: { projectId: project.id, probe: true },
      stores,
    });
    expect(probed.status).toBe(200);
    expect(probed.body.probe).toBe(true);
    expect(probed.body.needsAnotherPass).toBe(true);
    expect(probed.body.projects).toMatchObject([
      { projectId: project.id, coverage: "partial", passIndex: 1, pagesCrawled: 390, needsAnotherPass: true },
    ]);
    expect(await stores.audits.listRuns(project.id, 5)).toHaveLength(1);
    expect(fetchSpy).not.toHaveBeenCalled();

    await stores.audits.deleteCheckpoint(project.id, partial.id);
    const missing = await handleAuditSchedule({
      env,
      authorization: "Bearer secret",
      body: { projectId: project.id, probe: true },
      stores,
    });
    expect(missing.body.needsAnotherPass).toBe(false);

    await stores.audits.saveCheckpoint(project.id, partial.id, checkpoint);
    const running = await stores.audits.createRun({
      projectId: project.id,
      mode: "live",
      pageCap: 500,
      startedAt: new Date("2026-11-02T14:10:00.000Z"),
    });
    const busy = await handleAuditSchedule({
      env,
      authorization: "Bearer secret",
      body: { projectId: project.id, probe: true },
      stores,
    });
    expect(busy.body.needsAnotherPass).toBe(false);
    expect((busy.body.projects as Array<{ error: string | null }>)[0]?.error).toMatch(/still marked running/i);
    expect((await stores.audits.getRun(project.id, running.id))?.status).toBe("running");

    await stores.audits.finishRun(project.id, running.id, {
      status: "failed",
      pagesCrawled: 0,
      issueCount: 0,
      error: "killed",
      finishedAt: new Date("2026-11-02T14:15:00.000Z"),
    });
    const capped = await stores.audits.createRun({
      projectId: project.id,
      mode: "live",
      pageCap: 500,
      startedAt: new Date("2026-11-02T14:20:00.000Z"),
      passIndex: 20,
    });
    await stores.audits.finishRun(project.id, capped.id, {
      status: "completed",
      pagesCrawled: 500,
      issueCount: 1,
      error: "cap",
      finishedAt: new Date("2026-11-02T14:21:00.000Z"),
      coverage: "partial",
    });
    await stores.audits.saveCheckpoint(project.id, capped.id, checkpoint);
    const atCap = await handleAuditSchedule({
      env,
      authorization: "Bearer secret",
      body: { projectId: project.id, probe: true },
      stores,
    });
    expect(atCap.body.needsAnotherPass).toBe(false);
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });
});

describe("audit module boundary", () => {
  it("does not reference DataForSEO", () => {
    const files = walk(root).filter((file) => file.endsWith(".ts"));
    expect(files.length).toBeGreaterThan(5);
    for (const file of files) {
      const source = readFileSync(file, "utf8").toLowerCase();
      expect(source.includes("dataforseo")).toBe(false);
    }
  });
});

function walk(dir: string): string[] {
  const entries = readdirSync(dir);
  const files: string[] = [];
  for (const entry of entries) {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) files.push(...walk(full));
    else files.push(full);
  }
  return files;
}
