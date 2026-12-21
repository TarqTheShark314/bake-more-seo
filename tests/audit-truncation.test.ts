import { describe, expect, it } from "vitest";
import { crawlSite } from "@/lib/audits/crawl";
import { MAX_BODY, createHttpFetcher } from "@/lib/audits/fetch";
import type { TruncationRecord } from "@/lib/audits/truncation";

const html = (links: string) =>
  `<!doctype html><html><head><title>Home page title for the shop</title></head><body><main><h1>Home</h1><p>${"word ".repeat(40)}</p>${links}</main></body></html>`;

function record(result: { truncations?: TruncationRecord[] }, code: TruncationRecord["code"], scope?: string) {
  return result.truncations?.find((item) => item.code === code && (scope === undefined || item.scope === scope));
}

describe("crawl truncation records", () => {
  it("records sitemap documents left unread after 25 files", async () => {
    const children = Array.from({ length: 26 }, (_, index) => `https://shop.example/sitemaps/${index}.xml`);
    const index = `<?xml version="1.0"?><sitemapindex>${children.map((url) => `<sitemap><loc>${url}</loc></sitemap>`).join("")}</sitemapindex>`;
    const crawled = await crawlSite({
      domain: "shop.example",
      pageCap: 1,
      delayMs: 0,
      wait: async () => undefined,
      renderer: async () => null,
      fetcher: {
        async fetch(url: string) {
          if (url.endsWith("/robots.txt")) {
            return { url, status: 200, headers: { "content-type": "text/plain" }, body: "Sitemap: https://shop.example/sitemap.xml\n" };
          }
          if (url.endsWith("/llms.txt")) return { url, status: 404, headers: { "content-type": "text/plain" }, body: "" };
          if (url.endsWith("/sitemap.xml")) return { url, status: 200, headers: { "content-type": "application/xml" }, body: index };
          if (url.includes("/sitemaps/")) {
            const page = url.replace("/sitemaps/", "/p/").replace(/\.xml$/, "");
            return { url, status: 200, headers: { "content-type": "application/xml" }, body: `<urlset><url><loc>${page}</loc></url></urlset>` };
          }
          return { url, status: 200, headers: { "content-type": "text/html" }, body: html("") };
        },
      },
    });
    expect(record(crawled, "sitemap_files")).toEqual({
      code: "sitemap_files",
      limit: 25,
      seen: 27,
      kept: 25,
      dropped: 2,
      scope: "crawl",
    });
  });

  it("records same-site links past 400 on that page", async () => {
    const links = Array.from({ length: 401 }, (_, index) => `<a href="/u/${index}">u</a>`).join("");
    const crawled = await crawlSite({
      domain: "shop.example",
      pageCap: 1,
      delayMs: 0,
      wait: async () => undefined,
      renderer: async () => null,
      fetcher: {
        async fetch(url: string) {
          if (/\/(robots\.txt|sitemap\.xml|llms\.txt)$/.test(url)) return { url, status: 404, headers: { "content-type": "text/plain" }, body: "" };
          return { url, status: 200, headers: { "content-type": "text/html" }, body: html(links) };
        },
      },
    });
    expect(record(crawled, "links_per_page", "https://shop.example/")).toMatchObject({
      limit: 400,
      seen: 401,
      kept: 400,
      dropped: 1,
    });
  });

  it("records URLs left behind by the page cap", async () => {
    const links = [1, 2, 3].map((index) => `<a href="/u/${index}">u</a>`).join("");
    const crawled = await crawlSite({
      domain: "shop.example",
      pageCap: 2,
      delayMs: 0,
      wait: async () => undefined,
      renderer: async () => null,
      fetcher: {
        async fetch(url: string) {
          if (/\/(robots\.txt|sitemap\.xml|llms\.txt)$/.test(url)) return { url, status: 404, headers: { "content-type": "text/plain" }, body: "" };
          const path = new URL(url).pathname;
          return { url, status: 200, headers: { "content-type": "text/html" }, body: path === "/" ? html(links) : html("") };
        },
      },
    });
    expect(crawled.pages).toHaveLength(2);
    expect(record(crawled, "page_cap")).toMatchObject({ limit: 2, seen: 4, kept: 2, dropped: 2, scope: "crawl" });
  });

  it("records a duration stop and resumes the next URL", async () => {
    let clock = 0;
    const fetched: string[] = [];
    const first = await crawlSite({
      domain: "shop.example",
      pageCap: 5,
      delayMs: 0,
      maxDurationMs: 20_000,
      stopBufferMs: 0,
      startedAtMs: 0,
      now: () => clock,
      wait: async () => undefined,
      renderer: async () => null,
      fetcher: {
        async fetch(url: string) {
          fetched.push(url);
          if (/\/(robots\.txt|sitemap\.xml|llms\.txt)$/.test(url)) {
            clock += 10;
            return { url, status: 404, headers: { "content-type": "text/plain" }, body: "" };
          }
          clock = 20_000;
          const path = new URL(url).pathname;
          const links = path === "/" ? `<a href="/next">next</a>` : "";
          return { url, status: 200, headers: { "content-type": "text/html" }, body: html(links) };
        },
      },
    });
    expect(first.stoppedEarly).toBe(true);
    expect(record(first, "duration")).toMatchObject({ code: "duration", limit: 300, scope: "crawl" });
    expect(record(first, "duration")?.dropped).toBeGreaterThan(0);

    const second = await crawlSite({
      domain: "shop.example",
      pageCap: 5,
      delayMs: 0,
      wait: async () => undefined,
      renderer: async () => null,
      resume: { frontier: first.frontier, blocked: first.blocked, sitemapFound: first.sitemapFound },
      fetcher: {
        async fetch(url: string) {
          fetched.push(url);
          return { url, status: 200, headers: { "content-type": "text/html" }, body: html("") };
        },
      },
    });
    expect(second.pages.some((page) => page.requestedUrl.endsWith("/next"))).toBe(true);
    expect(fetched.filter((url) => url.endsWith("/next"))).toHaveLength(1);
  });

  it("reports the unsliced byte length when the fetcher cuts at 1 MB", async () => {
    const full = "x".repeat(MAX_BODY + 25);
    const fetcher = createHttpFetcher(async () => new Response(full, { status: 200, headers: { "content-type": "text/plain" } }));
    const raw = await fetcher.fetch("https://shop.example/");
    expect(raw.truncated).toBe(true);
    expect(raw.bodyBytes).toBe(MAX_BODY + 25);
    expect(raw.body.length).toBe(MAX_BODY);

    const crawled = await crawlSite({
      domain: "shop.example",
      pageCap: 1,
      delayMs: 0,
      wait: async () => undefined,
      renderer: async () => null,
      fetcher: {
        async fetch(url: string) {
          if (/\/(robots\.txt|sitemap\.xml|llms\.txt)$/.test(url)) return { url, status: 404, headers: { "content-type": "text/plain" }, body: "" };
          return raw;
        },
      },
    });
    expect(record(crawled, "response_bytes", "https://shop.example/")).toMatchObject({
      limit: MAX_BODY,
      seen: MAX_BODY + 25,
      kept: MAX_BODY,
      dropped: 25,
    });
  });
});
