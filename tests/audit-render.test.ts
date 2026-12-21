import { describe, expect, it, vi } from "vitest";
import { crawlSite } from "@/lib/audits/crawl";
import { createPlaywrightRenderer } from "@/lib/audits/playwright";
import { disabledRenderer, renderProfiles, type PageRenderer, type RenderRequest } from "@/lib/audits/render";
import { evaluateAudit } from "@/lib/audits/rules";
import { runSiteAudit } from "@/lib/audits/run";
import { createMemoryStores } from "@/lib/store/memory";

const shell = `<!doctype html><html><body><div id="root"></div><p>Enable JavaScript</p></body></html>`;

describe("renderer port", () => {
  it("does not launch a browser when AUDIT_PLAYWRIGHT=1", async () => {
    const launch = vi.fn();
    const renderer = createPlaywrightRenderer({ AUDIT_PLAYWRIGHT: "1" }, launch);
    await expect(renderer("https://shop.example/")).resolves.toBeNull();
    expect(launch).not.toHaveBeenCalled();
  });

  it("uses the disabled renderer when AUDIT_RENDER is off", async () => {
    expect(renderProfiles({})).toEqual([]);
    const result = await disabledRenderer().render({
      url: "https://shop.example/",
      profile: "desktop",
      timeoutMs: 20_000,
      allowedHost: "shop.example",
    });
    expect(result.outcome).toBe("skipped");
    expect(result.html).toBe("");
  });

  it("asks for desktop and mobile when rendering is on", async () => {
    const seen: RenderRequest[] = [];
    const pageRenderer: PageRenderer = {
      async render(request) {
        seen.push(request);
        return {
          outcome: "rendered",
          profile: request.profile,
          requestedUrl: request.url,
          finalUrl: request.url,
          status: 200,
          html: `<html><body><h1>${request.profile}</h1><p>${"word ".repeat(80)}</p></body></html>`,
          htmlBytes: 20,
          storedBytes: 20,
          truncated: false,
          truncations: [],
          blockedRequests: [],
          error: null,
          durationMs: 1,
        };
      },
    };
    const stores = createMemoryStores();
    const project = await stores.projects.create({
      name: "Shop",
      primaryDomain: "shop.example",
      competitorDomains: [],
      monthlyApiBudgetUsd: null,
      crawlPageCap: 2,
    });
    await runSiteAudit({
      project,
      stores,
      env: { AUDIT_MODE: "live", AUDIT_RENDER: "1", AUDIT_CAPTURE: "1" },
      fetcher: {
        async fetch(url: string) {
          if (/\/(robots\.txt|sitemap\.xml|llms\.txt)$/.test(url)) {
            return { url, status: 404, headers: { "content-type": "text/plain" }, body: "" };
          }
          return { url, status: 200, headers: { "content-type": "text/html" }, body: shell };
        },
      },
      pageRenderer,
    });
    expect(seen.map((request) => request.profile)).toEqual(["desktop", "mobile"]);
    const run = await stores.audits.latestRun(project.id);
    const rows = await stores.audits.listCaptures(project.id, run!.id);
    expect(rows.filter((row) => row.source === "rendered").map((row) => row.profile).sort()).toEqual(["desktop", "mobile"]);
  });

  it("still reports js_render_required when the renderer is skipped", async () => {
    const crawled = await crawlSite({
      domain: "shop.example",
      pageCap: 1,
      delayMs: 0,
      wait: async () => undefined,
      renderer: async () => null,
      fetcher: {
        async fetch(url: string) {
          if (/\/(robots\.txt|sitemap\.xml|llms\.txt)$/.test(url)) {
            return { url, status: 404, headers: { "content-type": "text/plain" }, body: "" };
          }
          return { url, status: 200, headers: { "content-type": "text/html" }, body: shell };
        },
      },
    });
    const issues = evaluateAudit({
      domain: "shop.example",
      pages: crawled.pages,
      blocked: crawled.blocked,
      sitemapFound: false,
      robots: crawled.robots,
      llmsTxt: crawled.llmsTxt,
    });
    expect(issues.find((issue) => issue.code === "js_render_required")?.evidence).toContain("AUDIT_RENDER is off");
  });

  it("defers a render that would pass the time budget", async () => {
    let clock = 0;
    const pageRenderer: PageRenderer = {
      async render() {
        throw new Error("renderer must not be called");
      },
    };
    const crawled = await crawlSite({
      domain: "shop.example",
      pageCap: 1,
      delayMs: 0,
      maxDurationMs: 20_000,
      stopBufferMs: 0,
      startedAtMs: 0,
      now: () => clock,
      wait: async () => undefined,
      profiles: ["desktop", "mobile"],
      pageRenderer,
      fetcher: {
        async fetch(url: string) {
          if (/\/(robots\.txt|sitemap\.xml|llms\.txt)$/.test(url)) {
            clock += 10;
            return { url, status: 404, headers: { "content-type": "text/plain" }, body: "" };
          }
          clock = 19_000;
          return { url, status: 200, headers: { "content-type": "text/html" }, body: shell };
        },
      },
    });
    expect(crawled.renderQueue).toEqual(["https://shop.example/"]);
    expect(crawled.pages[0]?.jsRenderFailed).toBe(true);
    expect(crawled.pages[0]?.renderState).toBe("raw");
  });

  it("respects the render cap and does not render the same URL again on resume", async () => {
    let calls = 0;
    const pageRenderer: PageRenderer = {
      async render(request) {
        calls += 1;
        return {
          outcome: "rendered",
          profile: request.profile,
          requestedUrl: request.url,
          finalUrl: request.url,
          status: 200,
          html: `<html><body><h1>Rendered</h1><p>${"word ".repeat(80)}</p></body></html>`,
          htmlBytes: 20,
          storedBytes: 20,
          truncated: false,
          truncations: [],
          blockedRequests: [],
          error: null,
          durationMs: 1,
        };
      },
    };
    const fetcher = {
      async fetch(url: string) {
        if (/\/robots\.txt$/.test(url) || /\/llms\.txt$/.test(url)) {
          return { url, status: 404, headers: { "content-type": "text/plain" }, body: "" };
        }
        if (/\/sitemap\.xml$/.test(url)) {
          return {
            url,
            status: 200,
            headers: { "content-type": "application/xml" },
            body: `<?xml version="1.0"?><urlset><url><loc>https://shop.example/</loc></url><url><loc>https://shop.example/next</loc></url></urlset>`,
          };
        }
        return { url, status: 200, headers: { "content-type": "text/html" }, body: shell };
      },
    };
    const first = await crawlSite({
      domain: "shop.example",
      pageCap: 2,
      delayMs: 0,
      wait: async () => undefined,
      renderCap: 1,
      profiles: ["desktop"],
      pageRenderer,
      fetcher,
    });
    expect(calls).toBe(1);
    expect(first.pages.map((page) => page.renderState)).toEqual(["rendered", "raw"]);
    const renderedUrl = first.pages.find((page) => page.renderState === "rendered")?.finalUrl ?? "";
    await crawlSite({
      domain: "shop.example",
      pageCap: 1,
      delayMs: 0,
      wait: async () => undefined,
      renderCap: 1,
      profiles: ["desktop"],
      pageRenderer,
      renderedUrls: [renderedUrl],
      resume: {
        frontier: {
          primary: [{ url: renderedUrl, key: renderedUrl, fromSitemap: false, seed: true }],
          deferred: [],
          queued: [renderedUrl],
          completed: [],
        },
        blocked: [],
        sitemapFound: false,
      },
      fetcher,
    });
    expect(calls).toBe(1);
  });

  it("spends the render cap on JavaScript shells before opted-in pages and renders a capped shell on the next pass", async () => {
    let calls = 0;
    const pageRenderer: PageRenderer = {
      async render(request) {
        calls += 1;
        return {
          outcome: "rendered",
          profile: request.profile,
          requestedUrl: request.url,
          finalUrl: request.url,
          status: 200,
          html: `<html><body><h1>Rendered ${request.url}</h1><p>${"word ".repeat(40)}</p></body></html>`,
          htmlBytes: 40,
          storedBytes: 40,
          truncated: false,
          truncations: [],
          blockedRequests: [],
          error: null,
          durationMs: 1,
        };
      },
    };
    const fat = `<!doctype html><html><body><h1>Guide</h1><p>${"word ".repeat(80)}</p><a href="/app">App</a></body></html>`;
    const fetcher = {
      async fetch(url: string) {
        if (/\/(robots\.txt|sitemap\.xml|llms\.txt)$/.test(url)) return { url, status: 404, headers: { "content-type": "text/plain" }, body: "" };
        if (new URL(url).pathname === "/app") return { url, status: 200, headers: { "content-type": "text/html" }, body: shell };
        return { url, status: 200, headers: { "content-type": "text/html" }, body: fat };
      },
    };
    const crawled = await crawlSite({
      domain: "shop.example",
      pageCap: 2,
      delayMs: 0,
      wait: async () => undefined,
      renderCap: 1,
      renderOptIn: true,
      profiles: ["desktop"],
      pageRenderer,
      fetcher,
    });
    expect(calls).toBe(1);
    expect(crawled.pages.find((page) => page.finalUrl.endsWith("/app"))?.renderState).toBe("rendered");
    expect(crawled.pages.find((page) => new URL(page.finalUrl).pathname === "/")?.renderState).not.toBe("rendered");
    expect(crawled.renderQueue.some((url) => url.endsWith("/app"))).toBe(false);

    const queued = await crawlSite({
      domain: "shop.example",
      pageCap: 2,
      delayMs: 0,
      wait: async () => undefined,
      renderCap: 1,
      profiles: ["desktop"],
      pageRenderer,
      fetcher: {
        async fetch(url: string) {
          if (/\/robots\.txt$/.test(url) || /\/llms\.txt$/.test(url)) return { url, status: 404, headers: { "content-type": "text/plain" }, body: "" };
          if (/\/sitemap\.xml$/.test(url)) {
            return {
              url,
              status: 200,
              headers: { "content-type": "application/xml" },
              body: `<?xml version="1.0"?><urlset><url><loc>https://shop.example/</loc></url><url><loc>https://shop.example/next</loc></url></urlset>`,
            };
          }
          return { url, status: 200, headers: { "content-type": "text/html" }, body: shell };
        },
      },
    });
    expect(queued.renderQueue.length).toBeGreaterThan(0);
    const again = await crawlSite({
      domain: "shop.example",
      pageCap: 1,
      delayMs: 0,
      wait: async () => undefined,
      renderCap: 1,
      profiles: ["desktop"],
      pageRenderer,
      pendingRenderUrls: queued.renderQueue,
      resume: { frontier: queued.frontier, blocked: queued.blocked, sitemapFound: queued.sitemapFound },
      fetcher: {
        async fetch(url: string) {
          if (/\/(robots\.txt|llms\.txt|sitemap\.xml)$/.test(url)) return { url, status: 404, headers: { "content-type": "text/plain" }, body: "" };
          return { url, status: 200, headers: { "content-type": "text/html" }, body: shell };
        },
      },
    });
    expect(again.fulfilledRenders.length).toBeGreaterThan(0);
  });

  it("does not call the live render route for a mock audit", async () => {
    const fetched: string[] = [];
    const original = globalThis.fetch;
    globalThis.fetch = async (input) => {
      fetched.push(String(input));
      return new Response("no", { status: 401 });
    };
    try {
      const stores = createMemoryStores();
      const project = await stores.projects.create({
        name: "Shop",
        primaryDomain: "shop.example",
        competitorDomains: [],
        monthlyApiBudgetUsd: null,
        crawlPageCap: 1,
      });
      await runSiteAudit({
        project,
        stores,
        env: { AUDIT_MODE: "mock", VERCEL_URL: "preview.example", AUTH_SECRET: "a".repeat(40) },
        fetcher: {
          async fetch(url: string) {
            if (/\/(robots\.txt|sitemap\.xml|llms\.txt)$/.test(url)) return { url, status: 404, headers: { "content-type": "text/plain" }, body: "" };
            return { url, status: 200, headers: { "content-type": "text/html" }, body: shell };
          },
        },
      });
    } finally {
      globalThis.fetch = original;
    }
    expect(fetched.some((url) => url.includes("/api/render"))).toBe(false);
  });
});
