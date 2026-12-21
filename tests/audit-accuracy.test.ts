import { readFileSync } from "node:fs";
import path from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: () => undefined }),
}));

import { AuditWorkspace, auditIntro } from "@/components/audit-workspace";
import { crawlSite } from "@/lib/audits/crawl";
import type { PageFetcher, RawResponse } from "@/lib/audits/fetch";
import { parseHit } from "@/lib/audits/parse";
import { evaluateAudit } from "@/lib/audits/rules";
import type { CrawlHit } from "@/lib/audits/types";
import { checkExternalLinks, isBrokenExternalStatus } from "@/lib/audits/external";
import { canonicalizeUrl, requestUrl } from "@/lib/audits/url";

const quietRobots = { status: 200, body: "User-agent: *\nAllow: /\n", fetchFailed: false };
const quietLlms = { status: 200, body: "# site\n", fetchFailed: false };

function htmlResponse(url: string, body: string, status = 200, headers: Record<string, string> = {}): RawResponse {
  return { url, status, headers: { "content-type": "text/html; charset=utf-8", ...headers }, body };
}

function hit(url: string, body: string, extra: Partial<CrawlHit> = {}): CrawlHit {
  return {
    requestedUrl: url,
    finalUrl: url,
    status: 200,
    redirectChain: [],
    redirectStatuses: [],
    headers: { "content-type": "text/html", "strict-transport-security": "max-age=300" },
    body,
    contentType: "text/html",
    offHost: false,
    jsRendered: false,
    jsRenderFailed: false,
    fromSitemap: false,
    fetchFailed: false,
    error: null,
    ...extra,
  };
}

function pageHtml(input: {
  title?: string;
  description?: string | null;
  canonical?: string;
  body?: string;
  links?: string[];
  robots?: string;
}): string {
  const title = input.title ?? "A perfectly ordinary page title";
  const description =
    input.description === null
      ? ""
      : `<meta name="description" content="${input.description ?? "A description of this page that is long enough for the audit rules to leave it alone today."}">`;
  const canonical = input.canonical ? `<link rel="canonical" href="${input.canonical}">` : "";
  const robots = input.robots ? `<meta name="robots" content="${input.robots}">` : "";
  const body = input.body ?? `<main><h1>${title}</h1><p>${"word ".repeat(80)}</p></main>`;
  const links = (input.links ?? []).map((href) => `<a href="${href}">Link</a>`).join("");
  return `<!doctype html><html><head><title>${title}</title>${description}${robots}${canonical}</head><body>${body}${links}</body></html>`;
}

function issuesFor(pages: CrawlHit[], domain: string) {
  return evaluateAudit({
    domain,
    pages,
    blocked: [],
    sitemapFound: true,
    robots: quietRobots,
    llmsTxt: quietLlms,
  });
}

function codes(issues: Array<{ url: string; code: string }>, pathname: string) {
  return issues
    .filter((issue) => {
      try {
        return new URL(issue.url).pathname === pathname;
      } catch {
        return false;
      }
    })
    .map((issue) => issue.code);
}

describe("URL normalization", () => {
  it("preserves trailing slashes on the request URL and strips them only for the dedupe key", () => {
    expect(requestUrl("https://storm.example/gallery/")).toBe("https://storm.example/gallery/");
    expect(canonicalizeUrl("https://storm.example/gallery/")).toBe("https://storm.example/gallery");
    expect(canonicalizeUrl("https://storm.example/gallery")).toBe("https://storm.example/gallery");
  });

  it("treats percent-encoding case as the same URL", () => {
    const lower = "https://storm.example/%e2%9d%a4-happy-valentines-day-2022";
    const upper = "https://storm.example/%E2%9D%A4-happy-valentines-day-2022";
    expect(canonicalizeUrl(lower)).toBe(canonicalizeUrl(upper));
  });
});

describe("trailing-slash redirects", () => {
  it("fetches WordPress URLs as written and follows a slash redirect once", async () => {
    const calls: string[] = [];
    const fetcher: PageFetcher = {
      async fetch(url: string) {
        calls.push(url);
        const parsed = new URL(url);
        const path = parsed.pathname;
        if (path === "/robots.txt" || path === "/llms.txt") {
          return { url, status: 404, headers: { "content-type": "text/plain" }, body: "" };
        }
        if (path === "/sitemap.xml") {
          return {
            url,
            status: 200,
            headers: { "content-type": "application/xml" },
            body: `<?xml version="1.0"?><urlset><url><loc>https://storm.example/guides</loc></url></urlset>`,
          };
        }
        if (path.length > 1 && !path.endsWith("/") && path !== "/sitemap.xml") {
          return { url, status: 301, headers: { location: `${path}/`, "content-type": "text/plain" }, body: "" };
        }
        const links = path === "/" ? `<a href="/gallery/">Gallery</a><a href="/about/">About</a>` : `<a href="/">Home</a>`;
        return htmlResponse(
          url,
          `<!doctype html><html><head><title>Page ${path}</title><link rel="canonical" href="https://storm.example${path}"></head><body><h1>Hi</h1><main><p>${"word ".repeat(40)}</p></main>${links}</body></html>`,
        );
      },
    };
    const crawled = await crawlSite({
      domain: "storm.example",
      pageCap: 10,
      fetcher,
      renderer: async () => null,
      delayMs: 0,
      wait: async () => {},
    });
    expect(crawled.pages.every((page) => page.fetchFailed === false)).toBe(true);
    expect(calls.filter((url) => url.includes("/gallery"))).toEqual(["https://storm.example/gallery/"]);
    expect(calls.filter((url) => url.includes("/about"))).toEqual(["https://storm.example/about/"]);
    expect(calls.filter((url) => url.includes("/guides"))).toEqual(["https://storm.example/guides", "https://storm.example/guides/"]);
    const guides = crawled.pages.find((page) => page.requestedUrl.includes("/guides"));
    expect(guides?.status).toBe(200);
    expect(guides?.fetchFailed).toBe(false);
    const evaluated = evaluateAudit({
      domain: "storm.example",
      pages: crawled.pages,
      blocked: crawled.blocked,
      sitemapFound: crawled.sitemapFound,
      robots: crawled.robots,
      llmsTxt: crawled.llmsTxt,
    });
    expect(evaluated.some((issue) => issue.code === "fetch_failed")).toBe(false);
    expect(evaluated.filter((issue) => issue.code === "redirect_permanent").map((issue) => new URL(issue.url).pathname)).toEqual(["/guides"]);
    expect(evaluated.some((issue) => issue.code === "sitemap_incorrect" && issue.url.includes("/guides"))).toBe(true);
    expect(evaluated.some((issue) => ["/gallery/", "/about/"].includes(new URL(issue.url).pathname) && issue.code.startsWith("redirect"))).toBe(false);
  });
});

describe("apex to www origin", () => {
  it("loads robots, sitemap, and llms.txt after the apex redirect and does not flag the seed", async () => {
    const domain = "pies.example";
    const www = "https://www.pies.example";
    const calls: string[] = [];
    const fetcher: PageFetcher = {
      async fetch(url: string) {
        calls.push(url);
        const parsed = new URL(url);
        if (parsed.hostname === domain) {
          return { url, status: 301, headers: { location: `${www}${parsed.pathname}`, "content-type": "text/plain" }, body: "" };
        }
        if (parsed.pathname === "/robots.txt") {
          return {
            url,
            status: 200,
            headers: { "content-type": "text/plain" },
            body: `User-agent: *\nDisallow: /cart\nSitemap: ${www}/sitemap.xml\n`,
          };
        }
        if (parsed.pathname === "/sitemap.xml") {
          return {
            url,
            status: 200,
            headers: { "content-type": "application/xml" },
            body: `<?xml version="1.0"?><urlset><url><loc>${www}/about</loc></url><url><loc>${www}/tag/news</loc></url></urlset>`,
          };
        }
        if (parsed.pathname === "/llms.txt") {
          return { url, status: 200, headers: { "content-type": "text/plain" }, body: "# Pies\n" };
        }
        const links = parsed.pathname === "/" ? `<a href="/about">About</a><a href="/cart/checkout">Cart</a>` : `<a href="/">Home</a>`;
        return htmlResponse(
          url,
          `<!doctype html><html><head><title>Page title for ${parsed.pathname}</title><link rel="canonical" href="${url}"><meta name="description" content="Enough description copy for the www host."></head><body><main><h1>Hello</h1><p>${"word ".repeat(80)}</p></main>${links}</body></html>`,
          200,
          { "strict-transport-security": "max-age=300" },
        );
      },
    };
    const crawled = await crawlSite({
      domain,
      pageCap: 10,
      fetcher,
      renderer: async () => null,
      delayMs: 0,
      wait: async () => {},
    });
    expect(crawled.sitemapFound).toBe(true);
    expect(crawled.robots.status).toBe(200);
    expect(crawled.robots.body).toContain("Disallow: /cart");
    expect(crawled.llmsTxt).toMatchObject({ status: 200, fetchFailed: false });
    expect(crawled.llmsTxt.body).toContain("# Pies");
    expect(calls.some((url) => url === `${www}/robots.txt`)).toBe(true);
    expect(calls.some((url) => url === `${www}/sitemap.xml`)).toBe(true);
    expect(calls.some((url) => url === `${www}/llms.txt`)).toBe(true);
    expect(crawled.pages.some((page) => page.requestedUrl.includes("/cart"))).toBe(false);
    expect(crawled.blocked.some((item) => item.url.includes("/cart"))).toBe(false);
    const home = crawled.pages.find((page) => new URL(page.finalUrl).pathname === "/");
    expect(home?.finalUrl.startsWith(www)).toBe(true);
    expect(home?.redirectChain).toEqual([]);
    const evaluated = evaluateAudit({
      domain,
      pages: crawled.pages,
      blocked: crawled.blocked,
      sitemapFound: crawled.sitemapFound,
      robots: crawled.robots,
      llmsTxt: crawled.llmsTxt,
    });
    expect(evaluated.some((issue) => issue.code === "missing_sitemap")).toBe(false);
    expect(evaluated.some((issue) => issue.code === "llms_txt_missing")).toBe(false);
    expect(evaluated.some((issue) => issue.code === "redirect_off_host")).toBe(false);
    expect(evaluated.some((issue) => issue.code.startsWith("redirect") && new URL(issue.url).pathname === "/")).toBe(false);
    expect(evaluated.some((issue) => issue.code === "robots_disallowed" && issue.url.includes("/cart"))).toBe(false);
    const paths = crawled.pages.map((page) => new URL(page.finalUrl).pathname);
    expect(paths.indexOf("/about")).toBeLessThan(paths.indexOf("/tag/news"));
  });
});

describe("sitemap indexes", () => {
  it("reads at most 25 sitemap documents, including children past the old cap of 3", async () => {
    const seen = new Set<string>();
    const fetcher: PageFetcher = {
      async fetch(url: string) {
        seen.add(new URL(url).pathname);
        const parsed = new URL(url);
        if (parsed.pathname === "/robots.txt" || parsed.pathname === "/llms.txt") {
          return { url, status: 404, headers: { "content-type": "text/plain" }, body: "" };
        }
        if (parsed.pathname === "/sitemap.xml") {
          const children = Array.from({ length: 30 }, (_, index) => `<sitemap><loc>https://shop.example/sitemaps/${index}.xml</loc></sitemap>`);
          return {
            url,
            status: 200,
            headers: { "content-type": "application/xml" },
            body: `<?xml version="1.0"?><sitemapindex>${children.join("")}</sitemapindex>`,
          };
        }
        const child = /^\/sitemaps\/(\d+)\.xml$/.exec(parsed.pathname);
        if (child) {
          return {
            url,
            status: 200,
            headers: { "content-type": "application/xml" },
            body: `<?xml version="1.0"?><urlset><url><loc>https://shop.example/p/${child[1]}</loc></url></urlset>`,
          };
        }
        return htmlResponse(url, `<!doctype html><html><head><title>${parsed.pathname}</title></head><body><h1>Hi</h1></body></html>`);
      },
    };
    await crawlSite({
      domain: "shop.example",
      pageCap: 40,
      fetcher,
      renderer: async () => null,
      delayMs: 0,
      wait: async () => {},
    });
    expect(seen.has("/sitemaps/0.xml")).toBe(true);
    expect(seen.has("/sitemaps/5.xml")).toBe(true);
    expect(seen.has("/sitemaps/23.xml")).toBe(true);
    expect(seen.has("/sitemaps/24.xml")).toBe(false);
    expect(seen.has("/sitemaps/29.xml")).toBe(false);
    expect(seen.has("/p/23")).toBe(true);
    expect(seen.has("/p/29")).toBe(false);
  });
});

describe("retrying rate limits", () => {
  it("honors Retry-After and does not record a 429 that later succeeds", async () => {
    const waits: number[] = [];
    let attempts = 0;
    const fetcher: PageFetcher = {
      async fetch(url: string) {
        const parsed = new URL(url);
        if (parsed.pathname === "/robots.txt" || parsed.pathname === "/sitemap.xml" || parsed.pathname === "/llms.txt") {
          return { url, status: 404, headers: { "content-type": "text/plain" }, body: "" };
        }
        if (parsed.pathname === "/limited") {
          attempts += 1;
          if (attempts === 1) return { url, status: 429, headers: { "Retry-After": "2", "content-type": "text/plain" }, body: "" };
          return htmlResponse(url, pageHtml({ title: "Limited page title here", canonical: url }));
        }
        return htmlResponse(url, pageHtml({ title: "Home page title here", canonical: url, links: ["/limited"] }));
      },
    };
    const crawled = await crawlSite({
      domain: "shop.example",
      pageCap: 5,
      fetcher,
      renderer: async () => null,
      delayMs: 0,
      wait: async (ms) => {
        waits.push(ms);
      },
    });
    expect(attempts).toBe(2);
    expect(waits).toEqual([2000]);
    const limited = crawled.pages.find((page) => page.requestedUrl.includes("/limited"));
    expect(limited?.status).toBe(200);
    const evaluated = evaluateAudit({
      domain: "shop.example",
      pages: crawled.pages,
      blocked: crawled.blocked,
      sitemapFound: crawled.sitemapFound,
      robots: crawled.robots,
      llmsTxt: crawled.llmsTxt,
    });
    expect(evaluated.some((issue) => issue.code === "http_status" || issue.code === "broken_internal_link")).toBe(false);
  });

  it("classifies a 503 that survives retries as rate limited, not as a broken page", async () => {
    const waits: number[] = [];
    const fetcher: PageFetcher = {
      async fetch(url: string) {
        const parsed = new URL(url);
        if (parsed.pathname === "/robots.txt" || parsed.pathname === "/sitemap.xml" || parsed.pathname === "/llms.txt") {
          return { url, status: 404, headers: { "content-type": "text/plain" }, body: "" };
        }
        if (parsed.pathname === "/down") return { url, status: 503, headers: { "content-type": "text/plain" }, body: "" };
        return htmlResponse(url, pageHtml({ title: "Home page title here", canonical: url, links: ["/down"] }));
      },
    };
    const crawled = await crawlSite({
      domain: "shop.example",
      pageCap: 5,
      fetcher,
      renderer: async () => null,
      delayMs: 0,
      wait: async (ms) => {
        waits.push(ms);
      },
    });
    // Two waits on the first visit, two more on the retry at the end of the crawl.
    expect(waits).toEqual([1000, 2000, 1000, 2000]);
    const down = crawled.pages.find((page) => page.requestedUrl.includes("/down"));
    expect(down).toMatchObject({ status: 503, rateLimited: true });
    const evaluated = evaluateAudit({
      domain: "shop.example",
      pages: crawled.pages,
      blocked: crawled.blocked,
      sitemapFound: crawled.sitemapFound,
      robots: crawled.robots,
      llmsTxt: crawled.llmsTxt,
    });
    expect(evaluated.some((issue) => issue.code === "fetch_rate_limited" && issue.severity === "low")).toBe(true);
    expect(evaluated.some((issue) => issue.code === "http_status" && issue.url.includes("/down"))).toBe(false);
    expect(evaluated.some((issue) => issue.code === "http_status" || issue.code === "broken_internal_link")).toBe(false);
  });

  it("does not let an exhausted 429 become a broken link, http error, sitemap error, or thin page", async () => {
    const attempts = new Map<string, number>();
    const fetcher: PageFetcher = {
      async fetch(url: string) {
        const parsed = new URL(url);
        if (parsed.pathname === "/robots.txt" || parsed.pathname === "/llms.txt") {
          return { url, status: 404, headers: { "content-type": "text/plain" }, body: "" };
        }
        if (parsed.pathname === "/sitemap.xml") {
          return {
            url,
            status: 200,
            headers: { "content-type": "application/xml" },
            body: `<?xml version="1.0"?><urlset><url><loc>https://shop.example/limited</loc></url><url><loc>https://shop.example/missing</loc></url></urlset>`,
          };
        }
        attempts.set(parsed.pathname, (attempts.get(parsed.pathname) ?? 0) + 1);
        if (parsed.pathname === "/limited") return { url, status: 429, headers: { "content-type": "text/plain" }, body: "slow down" };
        if (parsed.pathname === "/missing") return { url, status: 404, headers: { "content-type": "text/plain" }, body: "missing" };
        return htmlResponse(url, pageHtml({ title: "Home page title here", canonical: url, links: ["/limited", "/missing"] }));
      },
    };
    const crawled = await crawlSite({
      domain: "shop.example",
      pageCap: 5,
      fetcher,
      renderer: async () => null,
      delayMs: 0,
      wait: async () => {},
    });
    expect(attempts.get("/limited")).toBe(6);
    expect(attempts.get("/missing")).toBe(1);
    const evaluated = evaluateAudit({
      domain: "shop.example",
      pages: crawled.pages,
      blocked: crawled.blocked,
      sitemapFound: crawled.sitemapFound,
      robots: crawled.robots,
      llmsTxt: crawled.llmsTxt,
    });
    expect(evaluated.some((issue) => issue.code === "fetch_rate_limited" && issue.url.includes("/limited"))).toBe(true);
    expect(evaluated.some((issue) => issue.code === "http_status" && issue.evidence.includes("404"))).toBe(true);
    expect(evaluated.some((issue) => issue.code === "broken_internal_link" && issue.evidence.includes("404"))).toBe(true);
    const falseBroken = evaluated.filter((issue) =>
      ["broken_internal_link", "http_status", "sitemap_incorrect", "low_text_ratio"].includes(issue.code),
    );
    expect(falseBroken.some((issue) => /429|limited/.test(`${issue.url} ${issue.evidence}`))).toBe(false);
  });

  it("honors an HTTP-date Retry-After from the crawl clock", async () => {
    const clock = { now: 1_000_000 };
    const waits: number[] = [];
    let attempts = 0;
    const fetcher: PageFetcher = {
      async fetch(url: string) {
        const parsed = new URL(url);
        if (parsed.pathname === "/robots.txt" || parsed.pathname === "/sitemap.xml" || parsed.pathname === "/llms.txt") {
          return { url, status: 404, headers: { "content-type": "text/plain" }, body: "" };
        }
        if (parsed.pathname === "/limited") {
          attempts += 1;
          if (attempts === 1) {
            return {
              url,
              status: 429,
              headers: { "retry-after": new Date(clock.now + 3_000).toUTCString(), "content-type": "text/plain" },
              body: "",
            };
          }
          return htmlResponse(url, pageHtml({ title: "Limited page title here", canonical: url }));
        }
        return htmlResponse(url, pageHtml({ title: "Home page title here", canonical: url, links: ["/limited"] }));
      },
    };
    const crawled = await crawlSite({
      domain: "shop.example",
      pageCap: 5,
      fetcher,
      renderer: async () => null,
      delayMs: 0,
      now: () => clock.now,
      wait: async (ms) => {
        waits.push(ms);
      },
    });
    expect(attempts).toBe(2);
    expect(waits).toEqual([3_000]);
    expect(crawled.pages.find((page) => page.requestedUrl.includes("/limited"))?.status).toBe(200);
  });

  it("leaves a rate-limited URL queued when Retry-After would cross the save deadline", async () => {
    const clock = { now: 0 };
    const waits: number[] = [];
    let limitedAttempts = 0;
    const fetcher: PageFetcher = {
      async fetch(url: string) {
        const parsed = new URL(url);
        if (parsed.pathname === "/robots.txt" || parsed.pathname === "/sitemap.xml" || parsed.pathname === "/llms.txt") {
          return { url, status: 404, headers: { "content-type": "text/plain" }, body: "" };
        }
        if (parsed.pathname === "/limited") {
          limitedAttempts += 1;
          return { url, status: 429, headers: { "retry-after": "30", "content-type": "text/plain" }, body: "" };
        }
        return htmlResponse(url, pageHtml({ title: "Home page title here", canonical: url, links: ["/limited"] }));
      },
    };
    const crawled = await crawlSite({
      domain: "shop.example",
      pageCap: 5,
      fetcher,
      renderer: async () => null,
      delayMs: 0,
      maxDurationMs: 10_000,
      stopBufferMs: 1_000,
      startedAtMs: 0,
      now: () => clock.now,
      wait: async (ms) => {
        waits.push(ms);
      },
    });
    expect(limitedAttempts).toBe(1);
    expect(waits).not.toContain(30_000);
    expect(crawled.stoppedEarly).toBe(true);
    expect(crawled.pages.map((page) => page.status)).toEqual([200]);
    const queued = [...crawled.frontier.primary, ...crawled.frontier.deferred].map((item) => item.url);
    expect(queued.some((url) => url.includes("/limited"))).toBe(true);
    expect(crawled.frontier.completed.some((url) => url.includes("/limited"))).toBe(false);
    const evaluated = evaluateAudit({
      domain: "shop.example",
      pages: crawled.pages,
      blocked: crawled.blocked,
      sitemapFound: crawled.sitemapFound,
      robots: crawled.robots,
      llmsTxt: crawled.llmsTxt,
    });
    expect(evaluated.some((issue) => issue.code === "http_status" || issue.code === "broken_internal_link" || issue.code === "fetch_rate_limited")).toBe(false);
  });

  it("puts the next URL back when the polite delay would cross the save deadline", async () => {
    const clock = { now: 0 };
    const waits: number[] = [];
    const fetched: string[] = [];
    const fetcher: PageFetcher = {
      async fetch(url: string) {
        const parsed = new URL(url);
        fetched.push(parsed.pathname);
        if (parsed.pathname === "/robots.txt" || parsed.pathname === "/sitemap.xml" || parsed.pathname === "/llms.txt") {
          return { url, status: 404, headers: { "content-type": "text/plain" }, body: "" };
        }
        clock.now = 8_900;
        return htmlResponse(url, pageHtml({ title: "Home page title here", canonical: url, links: ["/next"] }));
      },
    };
    const crawled = await crawlSite({
      domain: "shop.example",
      pageCap: 5,
      fetcher,
      renderer: async () => null,
      delayMs: 250,
      maxDurationMs: 10_000,
      stopBufferMs: 1_000,
      startedAtMs: 0,
      now: () => clock.now,
      wait: async (ms) => {
        waits.push(clock.now);
        clock.now += ms;
      },
    });
    expect(fetched).toContain("/");
    expect(fetched).not.toContain("/next");
    expect(waits.length).toBeGreaterThan(0);
    expect(Math.max(...waits)).toBeLessThan(8_900);
    expect(crawled.stoppedEarly).toBe(true);
    const queued = [...crawled.frontier.primary, ...crawled.frontier.deferred].map((item) => item.url);
    expect(queued.some((url) => url.includes("/next"))).toBe(true);
    expect(crawled.frontier.completed.some((url) => url.includes("/next"))).toBe(false);
  });

  it("keeps the robots crawl-delay as the gap around a retry", async () => {
    const waits: number[] = [];
    let attempts = 0;
    const fetcher: PageFetcher = {
      async fetch(url: string) {
        const parsed = new URL(url);
        if (parsed.pathname === "/robots.txt") {
          return { url, status: 200, headers: { "content-type": "text/plain" }, body: "User-agent: *\nAllow: /\nCrawl-delay: 1\n" };
        }
        if (parsed.pathname === "/sitemap.xml" || parsed.pathname === "/llms.txt") {
          return { url, status: 404, headers: { "content-type": "text/plain" }, body: "" };
        }
        if (parsed.pathname === "/limited") {
          attempts += 1;
          if (attempts === 1) return { url, status: 429, headers: { "retry-after": "2", "content-type": "text/plain" }, body: "" };
          return htmlResponse(url, pageHtml({ title: "Limited page title here", canonical: url }));
        }
        return htmlResponse(url, pageHtml({ title: "Home page title here", canonical: url, links: ["/limited"] }));
      },
    };
    await crawlSite({
      domain: "shop.example",
      pageCap: 5,
      fetcher,
      renderer: async () => null,
      delayMs: 0,
      wait: async (ms) => {
        waits.push(ms);
      },
    });
    expect(attempts).toBe(2);
    expect(waits).toEqual([1000, 1000, 1000, 2000, 1000]);
    expect(Math.min(...waits)).toBeGreaterThanOrEqual(1000);
  });
});

describe("canonical-aware duplicates and mismatches", () => {
  it("does not flag a tracking URL as a duplicate title or a canonical mismatch", () => {
    const domain = "shop.example";
    const clean = `https://${domain}/products/tri-tip`;
    const tracked = `${clean}?_pos=1&_psq=tri&_ss=e`;
    const otherTracked = `${clean}?utm_source=google`;
    const brisket = `https://${domain}/products/brisket`;
    const pages = [
      hit(clean, pageHtml({ title: "Tri Tip steaks", canonical: clean, description: "Tri tip from the valley." })),
      hit(tracked, pageHtml({ title: "Tri Tip steaks", canonical: clean, description: "Tri tip from the valley." })),
      hit(otherTracked, pageHtml({ title: "Tri Tip steaks", canonical: clean, description: "Tri tip from the valley." })),
      hit(brisket, pageHtml({ title: "Brisket by the pound", canonical: brisket, description: "Whole brisket." })),
    ];
    const evaluated = issuesFor(pages, domain);
    expect(evaluated.filter((issue) => issue.code === "duplicate_title")).toEqual([]);
    expect(evaluated.filter((issue) => issue.code === "duplicate_meta_description")).toEqual([]);
    expect(evaluated.filter((issue) => issue.code === "canonical_mismatch")).toEqual([]);
  });

  it("flags two canonical targets that share a title or a meta description", () => {
    const domain = "shop.example";
    const a = `https://${domain}/blog/one`;
    const b = `https://${domain}/blog/two`;
    const pages = [
      hit(a, pageHtml({ title: "Shared title", canonical: a, description: "Shared description for both posts." })),
      hit(b, pageHtml({ title: "Shared title", canonical: b, description: "Shared description for both posts." })),
    ];
    const evaluated = issuesFor(pages, domain);
    expect(codes(evaluated, "/blog/one")).toEqual(expect.arrayContaining(["duplicate_title", "duplicate_meta_description"]));
    expect(codes(evaluated, "/blog/two")).toEqual(expect.arrayContaining(["duplicate_title", "duplicate_meta_description"]));
  });

  it("does not flag percent-encoding case or a query canonical, and still flags a different path", () => {
    const domain = "storm.example";
    const lower = `https://${domain}/%e2%9d%a4-happy-valentines-day-2022`;
    const upper = `https://${domain}/%E2%9D%A4-happy-valentines-day-2022`;
    const tracked = `https://${domain}/about?utm_source=google`;
    const mismatch = `https://${domain}/products/a?x=1`;
    const pages = [
      hit(lower, pageHtml({ title: "Valentine", canonical: upper })),
      hit(tracked, pageHtml({ title: "About the storm", canonical: `https://${domain}/about` })),
      hit(mismatch, pageHtml({ title: "Wrong target", canonical: `https://${domain}/products/b` })),
    ];
    const evaluated = issuesFor(pages, domain);
    expect(evaluated.filter((issue) => issue.code === "canonical_mismatch").map((issue) => issue.url)).toEqual([mismatch]);
  });
});

describe("Semrush-aligned on-page thresholds", () => {
  it("flags titles of 10 or fewer characters, a low band from 61 to 70, and medium above 70", () => {
    const domain = "example.com";
    const pages = [
      hit(`https://${domain}/short`, pageHtml({ title: "x".repeat(10), canonical: `https://${domain}/short` })),
      hit(`https://${domain}/ok`, pageHtml({ title: "x".repeat(11), canonical: `https://${domain}/ok` })),
      hit(`https://${domain}/sixty`, pageHtml({ title: "x".repeat(60), canonical: `https://${domain}/sixty` })),
      hit(`https://${domain}/soft`, pageHtml({ title: "x".repeat(70), canonical: `https://${domain}/soft` })),
      hit(`https://${domain}/long`, pageHtml({ title: "x".repeat(71), canonical: `https://${domain}/long` })),
    ];
    const evaluated = issuesFor(pages, domain);
    expect(evaluated.find((issue) => issue.url.endsWith("/short") && issue.code === "title_too_short")?.severity).toBe("low");
    expect(evaluated.some((issue) => issue.url.endsWith("/ok") && (issue.code === "title_too_short" || issue.code === "title_too_long"))).toBe(false);
    expect(evaluated.some((issue) => issue.url.endsWith("/sixty") && issue.code === "title_too_long")).toBe(false);
    expect(evaluated.find((issue) => issue.url.endsWith("/soft") && issue.code === "title_too_long")).toMatchObject({ severity: "low" });
    expect(evaluated.find((issue) => issue.url.endsWith("/long") && issue.code === "title_too_long")).toMatchObject({
      severity: "medium",
      message: "Title is longer than 70 characters.",
    });
  });

  it("counts words in main content and flags under 200 without dropping the under-100 band", () => {
    const domain = "example.com";
    const chrome = `<header><nav>${"chrome ".repeat(80)}</nav></header><footer>${"foot ".repeat(80)}</footer>`;
    const thin = hit(
      `https://${domain}/thin`,
      `<!doctype html><html><head><title>Thin page title</title><link rel="canonical" href="https://${domain}/thin"></head><body>${chrome}<main><h1>Thin</h1><p>${"word ".repeat(40)}</p></main></body></html>`,
    );
    const low = hit(
      `https://${domain}/low`,
      pageHtml({ title: "Low word count page", canonical: `https://${domain}/low`, body: `<main><h1>Low</h1><p>${"word ".repeat(150)}</p></main>` }),
    );
    const parsed = parseHit(thin, domain);
    expect(parsed.wordCount).toBeLessThan(80);
    expect(parsed.wordCount).toBeGreaterThan(30);
    const evaluated = issuesFor([thin, low], domain);
    expect(codes(evaluated, "/thin")).toEqual(expect.arrayContaining(["thin_content", "low_word_count"]));
    expect(codes(evaluated, "/low")).toContain("low_word_count");
    expect(codes(evaluated, "/low")).not.toContain("thin_content");
  });

  it("flags a text to HTML ratio under 10%", () => {
    const domain = "example.com";
    const bulky = `<main><p>Hi</p>${"<div></div>".repeat(400)}</main>`;
    const page = hit(`https://${domain}/bulky`, pageHtml({ title: "Bulky markup page", canonical: `https://${domain}/bulky`, body: bulky }));
    const parsed = parseHit(page, domain);
    expect(parsed.textCharacters / parsed.htmlCharacters).toBeLessThan(0.1);
    expect(codes(issuesFor([page], domain), "/bulky")).toContain("low_text_ratio");
  });
});

describe("cheap structural checks", () => {
  it("flags HTTP links, single inlinks, crawl depth, missing HSTS, and bad sitemap URLs", () => {
    const domain = "example.com";
    const home = `https://${domain}/`;
    const solo = `https://${domain}/solo`;
    const deep = [`https://${domain}/a`, `https://${domain}/b`, `https://${domain}/c`, `https://${domain}/d`];
    const gone = `https://${domain}/gone`;
    const moved = `https://${domain}/moved`;
    const hidden = `https://${domain}/hidden`;
    const pages = [
      hit(home, pageHtml({ title: "Home page title", canonical: home, links: [solo, deep[0], "http://legacy.example/old"] })),
      hit(solo, pageHtml({ title: "Solo page title", canonical: solo, links: [home] })),
      hit(deep[0], pageHtml({ title: "Depth one title", canonical: deep[0], links: [deep[1]] })),
      hit(deep[1], pageHtml({ title: "Depth two title", canonical: deep[1], links: [deep[2]] })),
      hit(deep[2], pageHtml({ title: "Depth three title", canonical: deep[2], links: [deep[3]] })),
      hit(deep[3], pageHtml({ title: "Depth four title", canonical: deep[3], links: [home] })),
      hit(gone, pageHtml({ title: "Missing" }), { status: 404, fromSitemap: true }),
      hit(moved, pageHtml({ title: "Moved page title", canonical: home }), {
        requestedUrl: moved,
        finalUrl: home,
        fromSitemap: true,
        redirectChain: [moved],
        redirectStatuses: [301],
      }),
      hit(hidden, pageHtml({ title: "Hidden page title", canonical: hidden, robots: "noindex" }), { fromSitemap: true }),
    ];
    const insecure = pages.map((page) => ({ ...page, headers: { "content-type": "text/html" } }));
    const evaluated = issuesFor(insecure, domain);
    expect(codes(evaluated, "/")).toEqual(expect.arrayContaining(["http_link", "missing_hsts"]));
    expect(evaluated.filter((issue) => issue.code === "missing_hsts")).toHaveLength(1);
    expect(codes(evaluated, "/solo")).toContain("single_internal_link");
    expect(codes(evaluated, "/")).not.toContain("single_internal_link");
    expect(codes(evaluated, "/d")).toContain("crawl_depth");
    expect(codes(evaluated, "/c")).not.toContain("crawl_depth");
    expect(codes(evaluated, "/gone")).toEqual(expect.arrayContaining(["http_status", "sitemap_incorrect"]));
    expect(codes(evaluated, "/moved")).toEqual(expect.arrayContaining(["redirect_permanent", "sitemap_incorrect"]));
    expect(codes(evaluated, "/hidden")).toEqual(expect.arrayContaining(["meta_noindex", "sitemap_incorrect"]));
    const orphan = hit(`https://${domain}/policy`, pageHtml({ title: "Policy page title", canonical: `https://${domain}/policy` }), { fromSitemap: true });
    const withOrphan = issuesFor([pages[0], orphan], domain);
    const orphanIssue = withOrphan.find((issue) => issue.code === "orphan_page");
    expect(orphanIssue?.url).toContain("/policy");
    expect(orphanIssue?.evidence).toContain("sitemap");
  });

  it("splits temporary and permanent redirects", () => {
    const domain = "example.com";
    const temporary = hit(`https://${domain}/tmp`, pageHtml({ title: "Temp title here", canonical: `https://${domain}/` }), {
      requestedUrl: `https://${domain}/tmp`,
      finalUrl: `https://${domain}/`,
      redirectChain: [`https://${domain}/tmp`],
      redirectStatuses: [302],
    });
    const permanent = hit(`https://${domain}/old`, pageHtml({ title: "Perm title here", canonical: `https://${domain}/` }), {
      requestedUrl: `https://${domain}/old`,
      finalUrl: `https://${domain}/`,
      redirectChain: [`https://${domain}/old`],
      redirectStatuses: [301],
    });
    const evaluated = issuesFor([temporary, permanent], domain);
    expect(codes(evaluated, "/tmp")).toContain("redirect_temporary");
    expect(codes(evaluated, "/tmp")).not.toContain("redirect_permanent");
    expect(codes(evaluated, "/old")).toContain("redirect_permanent");
    expect(codes(evaluated, "/old")).not.toContain("redirect_temporary");
  });
});

function withHeadLinks(html: string, links: string): string {
  return html.replace("</head>", `${links}</head>`);
}

describe("pagination duplicates and canonical meta", () => {
  it("does not treat paginated archives as duplicate titles or meta descriptions", () => {
    const domain = "storm.example";
    const root = `https://${domain}/blog/my-blog`;
    const page2 = `${root}/page/2/`;
    const page3 = `${root}/page/3`;
    const shop = `https://${domain}/collections/beef`;
    const shopPage = `${shop}?page=2`;
    const other = `https://${domain}/products/brisket`;
    const prevJournal = `https://${domain}/journal/older`;
    const currentJournal = `https://${domain}/journal/current`;
    const pages = [
      hit(
        root,
        withHeadLinks(
          pageHtml({ title: "My blog archive", canonical: root, description: "Shared archive description for the blog.", links: [page2] }),
          '<link rel="next" href="/blog/my-blog/page/2/">',
        ),
      ),
      hit(
        page2,
        withHeadLinks(
          pageHtml({ title: "My blog archive", canonical: page2, description: "Shared archive description for the blog." }),
          '<link rel="prev" href="/blog/my-blog/">',
        ),
      ),
      hit(page3, pageHtml({ title: "My blog archive", canonical: page3, description: "Shared archive description for the blog." })),
      hit(shop, pageHtml({ title: "Beef collection", canonical: shop, description: "Beef from the ranch." })),
      hit(shopPage, pageHtml({ title: "Beef collection", canonical: shopPage, description: "Beef from the ranch." })),
      hit(other, pageHtml({ title: "Brisket cuts", canonical: other, description: "Whole brisket." })),
      hit(prevJournal, pageHtml({ title: "Journal entry", canonical: prevJournal, description: "Older journal description that stays unique." })),
      hit(
        currentJournal,
        withHeadLinks(
          pageHtml({ title: "Journal entry", canonical: currentJournal, description: "Current journal description that stays unique." }),
          '<link rel="prev" href="/journal/older">',
        ),
      ),
    ];
    const evaluated = issuesFor(pages, domain);
    expect(evaluated.filter((issue) => issue.code === "duplicate_title")).toEqual([]);
    expect(evaluated.filter((issue) => issue.code === "duplicate_meta_description")).toEqual([]);
  });

  it("still flags a non-paginated page that repeats a paginated archive title", () => {
    const domain = "storm.example";
    const root = `https://${domain}/blog/my-blog`;
    const copy = `https://${domain}/notes/copy`;
    const pages = [
      hit(root, pageHtml({ title: "Shared archive title", canonical: root, description: "Unique root description here." })),
      hit(`${root}/page/2/`, pageHtml({ title: "Shared archive title", canonical: `${root}/page/2/`, description: "Page two description here." })),
      hit(copy, pageHtml({ title: "Shared archive title", canonical: copy, description: "Another unique description." })),
    ];
    const evaluated = issuesFor(pages, domain);
    expect(evaluated.filter((issue) => issue.code === "duplicate_title").map((issue) => issue.url).sort()).toEqual([root, copy]);
  });

  it("does not flag a meta description that only repeats its canonical target", () => {
    const domain = "shop.example";
    const clean = `https://${domain}/collections/beef`;
    const tracked = `${clean}?utm_source=google`;
    const pages = [
      hit(clean, pageHtml({ title: "Beef collection title", canonical: clean, description: "Grass fed beef from the valley ranch." })),
      hit(tracked, pageHtml({ title: "Beef collection title", canonical: clean, description: "Grass fed beef from the valley ranch." })),
    ];
    const evaluated = issuesFor(pages, domain);
    expect(evaluated.filter((issue) => issue.code === "duplicate_meta_description")).toEqual([]);
    expect(evaluated.filter((issue) => issue.code === "duplicate_title")).toEqual([]);
  });
});

describe("orphan and sitemap URL keys", () => {
  it("counts an apex link as an inlink to the www page and ignores a self-link", () => {
    const domain = "shop.example";
    const home = `https://www.${domain}/`;
    const product = `https://www.${domain}/products/steak/`;
    const orphan = `https://www.${domain}/pages/orphan/`;
    const pages = [
      hit(home, pageHtml({ title: "Home page title", canonical: home, links: [`https://${domain}/products/steak`] })),
      hit(product, pageHtml({ title: "Steak product title", canonical: product, links: [home, product] })),
      hit(orphan, pageHtml({ title: "Orphan page title", canonical: orphan, links: [orphan] }), { fromSitemap: true }),
    ];
    const evaluated = issuesFor(pages, domain);
    expect(evaluated.some((issue) => issue.code === "orphan_page" && issue.url === product)).toBe(false);
    const orphanIssue = evaluated.find((issue) => issue.code === "orphan_page");
    expect(orphanIssue?.url).toBe(orphan);
    expect(orphanIssue?.evidence).toContain("sitemap");
  });

  it("flags a sitemap URL whose canonical points at a different document", () => {
    const domain = "storm.example";
    const listed = `https://www.${domain}/request-a-quote/`;
    const canonical = `https://${domain}/quote`;
    const hidden = `https://www.${domain}/hidden/`;
    const pages = [
      hit(listed, pageHtml({ title: "Request a quote title", canonical, description: "Quote form description." }), { fromSitemap: true }),
      hit(hidden, pageHtml({ title: "Hidden page title", canonical: `https://${domain}/hidden`, robots: "noindex" }), {
        requestedUrl: hidden,
        finalUrl: `https://${domain}/hidden`,
        fromSitemap: true,
      }),
    ];
    const evaluated = issuesFor(pages, domain);
    expect(evaluated.some((issue) => issue.code === "sitemap_incorrect" && issue.url.includes("/request-a-quote"))).toBe(true);
    expect(evaluated.some((issue) => issue.code === "sitemap_incorrect" && issue.url.includes("/hidden"))).toBe(true);
  });
});

describe("title length measurement", () => {
  it("measures a title after entity decoding and zero-width characters are removed", () => {
    const domain = "storm.example";
    const decoded = `${"A".repeat(60)}${"&amp;amp;".repeat(3)}${"B".repeat(5)}`;
    const withInvisible = `${"C".repeat(61)}${"\u200b".repeat(12)}`;
    const pages = [
      hit(`https://${domain}/decoded`, `<!doctype html><html><head><title>${decoded}</title><link rel="canonical" href="https://${domain}/decoded"></head><body><main><h1>Decoded</h1><p>${"word ".repeat(80)}</p></main></body></html>`),
      hit(`https://${domain}/invisible`, pageHtml({ title: withInvisible, canonical: `https://${domain}/invisible` })),
    ];
    const evaluated = issuesFor(pages, domain);
    const decodedIssue = evaluated.find((issue) => issue.url.endsWith("/decoded") && issue.code === "title_too_long");
    expect(decodedIssue?.severity).not.toBe("medium");
    expect(evaluated.some((issue) => issue.url.endsWith("/invisible") && issue.code === "title_too_long" && issue.severity === "medium")).toBe(false);
    expect(parseHit(pages[1]!, domain).title).not.toContain("\u200b");
  });
});

describe("cheap URL and schema checks", () => {
  it("flags more than four URL parameters and URLs longer than 200 characters", () => {
    const domain = "shop.example";
    const many = `https://${domain}/collections/beef?a=1&b=2&c=3&d=4&e=5`;
    const four = `https://${domain}/collections/ok?a=1&b=2&c=3&d=4`;
    const longPath = `/${"segment-".repeat(30)}end`;
    const long = `https://${domain}${longPath}`;
    expect(long.length).toBeGreaterThan(200);
    const pages = [
      hit(many, pageHtml({ title: "Many parameters title", canonical: many })),
      hit(four, pageHtml({ title: "Four parameters title", canonical: four })),
      hit(long, pageHtml({ title: "Long url title here", canonical: long })),
    ];
    const evaluated = issuesFor(pages, domain);
    expect(codes(evaluated, "/collections/beef")).toContain("too_many_url_parameters");
    expect(codes(evaluated, "/collections/ok")).not.toContain("too_many_url_parameters");
    expect(evaluated.find((issue) => issue.code === "url_too_long")?.url).toBe(long);
    expect(evaluated.filter((issue) => issue.code === "url_too_long")).toHaveLength(1);
  });

  it("flags common schema.org mistakes without treating a valid product as an error", () => {
    const domain = "shop.example";
    const broken = `https://${domain}/products/broken`;
    const sound = `https://${domain}/products/sound`;
    const product = (complete: boolean) =>
      JSON.stringify({
        "@context": "https://schema.org",
        "@type": "Product",
        ...(complete ? { name: "Steak" } : {}),
        offers: complete
          ? { "@type": "Offer", price: "12.00", priceCurrency: "USD" }
          : { "@type": "Offer", price: "12.00" },
      });
    const pages = [
      hit(broken, pageHtml({ title: "Broken product title", canonical: broken, body: `<main><h1>Broken</h1><script type="application/ld+json">${product(false)}</script><p>${"word ".repeat(80)}</p></main>` })),
      hit(sound, pageHtml({ title: "Sound product title", canonical: sound, body: `<main><h1>Sound</h1><script type="application/ld+json">${product(true)}</script><p>${"word ".repeat(80)}</p></main>` })),
    ];
    const evaluated = issuesFor(pages, domain);
    expect(codes(evaluated, "/products/broken")).toContain("schema_markup_error");
    expect(codes(evaluated, "/products/broken")).not.toContain("invalid_jsonld");
    expect(codes(evaluated, "/products/sound")).not.toContain("schema_markup_error");
    const evidence = evaluated.find((issue) => issue.code === "schema_markup_error")?.evidence ?? "";
    expect(evidence.toLowerCase()).toContain("name");
    expect(evidence.toLowerCase()).toContain("pricecurrency");
  });

  it("reports one broken external link issue per page when a probe already found the target", () => {
    const domain = "shop.example";
    const home = `https://${domain}/`;
    const gone = "https://vendor.example/missing";
    const ok = "https://vendor.example/ok";
    const page = hit(home, pageHtml({ title: "Home page title", canonical: home, links: [gone, ok, "https://cdn.example/app.js"] }));
    const withProbe = evaluateAudit({
      domain,
      pages: [page],
      blocked: [],
      sitemapFound: true,
      robots: quietRobots,
      llmsTxt: quietLlms,
      brokenExternalUrls: new Set([gone]),
    });
    const issues = withProbe.filter((issue) => issue.code === "broken_external_link");
    expect(issues).toHaveLength(1);
    expect(issues[0]?.evidence).toContain(gone);
    expect(issues[0]?.evidence).not.toContain(ok);
    const withoutProbe = issuesFor([page], domain);
    expect(withoutProbe.some((issue) => issue.code === "broken_external_link")).toBe(false);
  });
});

describe("external link probes", () => {
  it("follows a HEAD rejection with GET, caps the list, and skips when the save buffer is close", async () => {
    expect(isBrokenExternalStatus(404)).toBe(true);
    expect(isBrokenExternalStatus(410)).toBe(true);
    expect(isBrokenExternalStatus(500)).toBe(true);
    expect(isBrokenExternalStatus(403)).toBe(false);
    expect(isBrokenExternalStatus(503)).toBe(false);
    expect(isBrokenExternalStatus(200)).toBe(false);

    const calls: Array<{ url: string; method: string }> = [];
    const broken = await checkExternalLinks({
      urls: [
        "https://vendor.example/missing",
        "https://vendor.example/missing",
        "https://vendor.example/ok",
        "https://vendor.example/extra",
      ],
      cap: 2,
      budgetMs: 5_000,
      deadlineMs: 10_000,
      now: () => 0,
      minRemainingMs: 1_000,
      probe: async (url, method) => {
        calls.push({ url, method });
        if (url.endsWith("/missing") && method === "HEAD") return { status: 405, location: null };
        if (url.endsWith("/missing")) return { status: 404, location: null };
        return { status: 200, location: null };
      },
    });
    expect([...broken]).toEqual(["https://vendor.example/missing"]);
    expect(calls.map((call) => `${call.method} ${call.url}`)).toEqual([
      "HEAD https://vendor.example/missing",
      "GET https://vendor.example/missing",
      "HEAD https://vendor.example/ok",
    ]);

    const skipped = await checkExternalLinks({
      urls: ["https://vendor.example/missing"],
      deadlineMs: 8_000,
      now: () => 7_500,
      minRemainingMs: 1_000,
      probe: async () => {
        throw new Error("should not probe");
      },
    });
    expect([...skipped]).toEqual([]);
  });
});

describe("audit page copy", () => {
  it("describes live crawls as live and mock crawls as fixture data", () => {
    expect(auditIntro("live")).toContain("Live mode fetches the public site over HTTP.");
    expect(auditIntro("live")).not.toContain("local fixture");
    expect(auditIntro("live")).toContain("once per crawled URL");
    expect(auditIntro("mock")).toContain("Mock mode uses a local fixture");
    expect(auditIntro("mock")).toContain("once per crawled URL");
    const page = readFileSync(path.resolve(__dirname, "../src/app/(workspace)/projects/[projectId]/audit/page.tsx"), "utf8");
    expect(page).toContain("resolveAuditMode");
    expect(page).toContain("auditMode=");
    const html = renderToStaticMarkup(
      createElement(AuditWorkspace, {
        projectId: "00000000-0000-4000-8000-000000000001",
        pageCap: 50,
        cmsProvider: null,
        runs: [
          {
            id: "run",
            status: "completed",
            mode: "live",
            pageCap: 50,
            pagesCrawled: 12,
            coverage: "complete",
            passIndex: 1,
            issueCount: 3,
            error: null,
            startedAt: "2026-10-28T00:00:00.000Z",
            finishedAt: "2026-10-28T00:01:00.000Z",
          },
        ],
        issues: [],
        fixes: [],
        exports: [],
        publishEnabled: false,
        auditMode: "live",
      }),
    );
    expect(html).toContain("Live mode fetches the public site over HTTP.");
    expect(html).toContain("once per crawled URL");
    expect(html).not.toContain("local fixture");
    expect(html).toContain("Latest run completed · live");
    expect(html).toContain("Complete · 12/50 pages");
    expect(html).toContain("Re-run audit");

    const partial = renderToStaticMarkup(
      createElement(AuditWorkspace, {
        projectId: "00000000-0000-4000-8000-000000000001",
        pageCap: 500,
        cmsProvider: null,
        runs: [
          {
            id: "run",
            status: "completed",
            mode: "live",
            pageCap: 500,
            pagesCrawled: 227,
            coverage: "partial",
            passIndex: 1,
            issueCount: 467,
            error: "Crawl stopped early for the time budget. Another pass will continue this crawl.",
            startedAt: "2026-11-02T13:18:00.000Z",
            finishedAt: "2026-11-02T13:22:00.000Z",
          },
        ],
        issues: [],
        fixes: [],
        exports: [],
        publishEnabled: false,
        auditMode: "live",
      }),
    );
    expect(partial).toContain("Partial · pass 1 · 227/500 pages · another pass will continue this crawl");
    expect(partial).toContain("Continue audit");
  });
});
