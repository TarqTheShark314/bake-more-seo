import { describe, expect, it } from "vitest";
import { crawlSite } from "@/lib/audits/crawl";
import type { PageFetcher } from "@/lib/audits/fetch";
import { evaluateAudit } from "@/lib/audits/rules";
import type { CrawlHit } from "@/lib/audits/types";
import { canonicalizeUrl } from "@/lib/audits/url";

const quietRobots = { status: 200, body: "User-agent: *\nAllow: /\n", fetchFailed: false };
const quietLlms = { status: 200, body: "# site\n", fetchFailed: false };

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
    fromSitemap: true,
    fetchFailed: false,
    error: null,
    ...extra,
  };
}

function page(input: { title: string; canonical: string; body: string; links?: string[] }): string {
  const links = (input.links ?? []).map((href) => `<a href="${href}">Link</a>`).join("");
  return `<!doctype html><html><head><title>${input.title}</title><meta name="description" content="A description long enough that the audit does not flag this page for a short meta description."><link rel="canonical" href="${input.canonical}"></head><body>${input.body}${links}</body></html>`;
}

describe("page dedupe", () => {
  it("strips Shopify tracking params and collapses a canonical alias", () => {
    const domain = "shop.example";
    const clean = `https://${domain}/products/brisket`;
    const tracked = `${clean}?_pos=2&_sid=abc&_ss=r&color=red`;
    expect(canonicalizeUrl(tracked)).toBe(`${clean}?color=red`);
    const home = hit(
      `https://${domain}/`,
      page({
        title: "Shop home title",
        canonical: `https://${domain}/`,
        body: `<main><h1>Shop</h1><p>${"word ".repeat(40)}</p><a href="${tracked}">Brisket</a><a href="${clean}">Brisket clean</a></main>`,
        links: [tracked, clean],
      }),
    );
    const alias = hit(tracked, page({ title: "Brisket title here", canonical: clean, body: `<main><h1>Brisket</h1><p>${"word ".repeat(40)}</p></main>` }));
    const canonical = hit(clean, page({ title: "Brisket title here", canonical: clean, body: `<main><h1>Brisket</h1><p>${"word ".repeat(40)}</p></main>` }));
    const issues = evaluateAudit({
      domain,
      pages: [home, alias, canonical],
      blocked: [],
      sitemapFound: true,
      robots: quietRobots,
      llmsTxt: quietLlms,
    });
    const titles = issues.filter((issue) => issue.code === "duplicate_title");
    expect(titles).toEqual([]);
    const brisketIssues = issues.filter((issue) => issue.url.includes("/products/brisket"));
    const urls = new Set(brisketIssues.map((issue) => issue.url.split("?")[0]));
    expect(urls.size).toBeLessThanOrEqual(1);
  });
});

describe("recipe schema", () => {
  it("asks for Recipe schema and does not flag HowTo or FAQ", () => {
    const domain = "shop.example";
    const url = `https://${domain}/recipes/brisket`;
    const home = `https://${domain}/`;
    const body = `<main><h1>Brisket recipe</h1><h2>Ingredients</h2><p>${"beef ".repeat(40)}</p><h2>Instructions</h2><ol><li>Season</li><li>Smoke</li><li>Rest</li></ol><h2>What temperature?</h2><h2>How long does it take?</h2></main>`;
    const recipe = hit(url, page({ title: "Brisket recipe", canonical: url, body }));
    const linked = hit(home, page({ title: "Shop home title", canonical: home, body: `<main><h1>Shop</h1><p>${"word ".repeat(40)}</p></main>`, links: [url] }));
    const without = evaluateAudit({
      domain,
      pages: [linked, recipe],
      blocked: [],
      sitemapFound: true,
      robots: quietRobots,
      llmsTxt: quietLlms,
    });
    const codes = without.filter((issue) => issue.url === url).map((issue) => issue.code);
    expect(codes).toContain("recipe_without_schema");
    expect(codes).not.toContain("howto_without_schema");
    expect(codes).not.toContain("faq_without_schema");

    const withSchema = hit(
      url,
      page({
        title: "Brisket recipe",
        canonical: url,
        body: `${body}<script type="application/ld+json">{"@context":"https://schema.org","@type":"Recipe","name":"Brisket"}</script>`,
      }),
    );
    const withIssues = evaluateAudit({
      domain,
      pages: [linked, withSchema],
      blocked: [],
      sitemapFound: true,
      robots: quietRobots,
      llmsTxt: quietLlms,
    });
    const schemaCodes = withIssues.filter((issue) => issue.url === url).map((issue) => issue.code);
    expect(schemaCodes).not.toContain("recipe_without_schema");
    expect(schemaCodes).not.toContain("howto_without_schema");
    expect(schemaCodes).not.toContain("faq_without_schema");
  });
});

describe("partial crawl orphans", () => {
  it("suppresses orphan flags when the crawl was partial", () => {
    const domain = "shop.example";
    const home = `https://${domain}/`;
    const policy = `https://${domain}/policy`;
    const pages = [
      hit(home, page({ title: "Shop home title", canonical: home, body: `<main><h1>Shop</h1><p>${"word ".repeat(40)}</p></main>` })),
      hit(policy, page({ title: "Policy title here", canonical: policy, body: `<main><h1>Policy</h1><p>${"word ".repeat(40)}</p></main>` }), { fromSitemap: true }),
    ];
    const base = { domain, pages, blocked: [], sitemapFound: true, robots: quietRobots, llmsTxt: quietLlms };
    const full = evaluateAudit(base);
    expect(full.some((issue) => issue.code === "orphan_page" && issue.url === policy)).toBe(true);
    const partial = evaluateAudit({ ...base, crawlPartial: true });
    expect(partial.some((issue) => issue.code === "orphan_page")).toBe(false);
  });
});

describe("crawl dedupe", () => {
  it("fetches a Shopify tracking URL once and skips the canonical target already represented", async () => {
    const domain = "shop.example";
    const fetched: string[] = [];
    const clean = `https://${domain}/products/brisket`;
    const tracked = `${clean}?_pos=1&_sid=abc&_ss=r`;
    const fetcher: PageFetcher = {
      async fetch(url: string) {
        fetched.push(url);
        if (url.endsWith("/robots.txt") || url.endsWith("/sitemap.xml") || url.endsWith("/llms.txt")) {
          return { url, status: 404, headers: { "content-type": "text/plain" }, body: "" };
        }
        if (url === `https://${domain}/` || url === `https://${domain}`) {
          return {
            url,
            status: 200,
            headers: { "content-type": "text/html" },
            body: page({
              title: "Shop home title",
              canonical: `https://${domain}/`,
              body: `<main><h1>Shop</h1><p>${"word ".repeat(20)}</p></main>`,
              links: [tracked, clean],
            }),
          };
        }
        return {
          url,
          status: 200,
          headers: { "content-type": "text/html" },
          body: page({ title: "Brisket title here", canonical: clean, body: `<main><h1>Brisket</h1><p>${"word ".repeat(20)}</p></main>` }),
        };
      },
    };
    await crawlSite({ domain, pageCap: 10, fetcher, renderer: async () => null, delayMs: 0 });
    const productFetches = fetched.filter((url) => url.includes("/products/brisket"));
    expect(productFetches).toHaveLength(1);
    expect(productFetches[0]).not.toContain("_sid");
    expect(productFetches[0]).not.toContain("_pos");
    expect(productFetches[0]).not.toContain("_ss");
  });
});
