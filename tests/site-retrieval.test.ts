import { describe, expect, it } from "vitest";
import { navigableLinks, observeSiteRetrieval, type RetrievalPage } from "@/lib/aeo/site-retrieval";
import type { DnsLookup } from "@/lib/net/ssrf";

const prompt = "austin kayak rentals";
const renderedAnswer = "Austin kayak rentals leave from the dock each morning with a guide.";
const shell = "Enable JavaScript to continue";

function page(renderedText: string | null, renderState: RetrievalPage["renderState"]): RetrievalPage {
  return {
    url: "https://shop.example/rentals",
    status: 200,
    renderState,
    rawText: shell,
    renderedText,
    headings: ["Hours"],
    links: [],
    fromSitemap: false,
  };
}

const lookup: DnsLookup = async (hostname) => {
  if (hostname === "127.0.0.1" || hostname === "169.254.169.254") return [{ address: hostname }];
  return [{ address: "8.8.8.8" }];
};

describe("on-site retrievability", () => {
  it("counts a rendered-only answer only when the rendered body is stored", async () => {
    const stored = await observeSiteRetrieval({
      domain: "shop.example",
      coverage: "complete",
      prompts: [prompt],
      pages: [page(renderedAnswer, "rendered")],
    });
    expect(stored.answered).toBe(1);
    expect(stored.measured).toBe(1);
    expect(stored.prompts[0]?.steps[0]?.methodId).toBe("token_overlap_v1");
    expect(stored.prompts[0]?.steps[0]?.renderState).toBe("rendered");

    const missing = await observeSiteRetrieval({
      domain: "shop.example",
      coverage: "complete",
      prompts: [prompt],
      pages: [page(null, "rendered")],
    });
    expect(missing.answered).toBeNull();
    expect(missing.measured).toBeNull();
    expect(missing.prompts[0]?.state).toBe("unknown");
  });

  it("does not report answerability 0 when the crawl is partial", async () => {
    const partial = await observeSiteRetrieval({
      domain: "shop.example",
      coverage: "partial",
      prompts: [prompt],
      pages: [page(renderedAnswer, "rendered")],
    });
    expect(partial.answered).toBeNull();
    expect(partial.measured).toBeNull();
    expect(partial.unknown).toBe(1);
    expect(partial.prompts[0]?.state).toBe("unknown");
    expect(partial.answered).not.toBe(0);
  });

  it("does not fetch an off-site planner URL", async () => {
    const fetched: string[] = [];
    const report = await observeSiteRetrieval({
      domain: "shop.example",
      coverage: "complete",
      prompts: [prompt],
      pages: [page(renderedAnswer, "rendered")],
      planner: { id: "offsite_planner", choose: async () => "https://evil.example/phish" },
      fetchPage: async (url) => {
        fetched.push(url);
        return { status: 200, headers: {}, body: "" };
      },
      lookup,
    });
    expect(fetched).toEqual([]);
    expect(report.prompts[0]?.steps.some((step) => step.url.includes("evil.example") && step.action === "stop")).toBe(true);
    expect(report.answered).toBe(1);
  });

  it("does not follow a private-address redirect", async () => {
    const fetched: string[] = [];
    const report = await observeSiteRetrieval({
      domain: "shop.example",
      coverage: "complete",
      prompts: [prompt],
      pages: [],
      sitemapUrls: ["https://shop.example/start"],
      fetchPage: async (url) => {
        fetched.push(url);
        return { status: 302, headers: { location: "http://127.0.0.1/latest" }, body: "" };
      },
      lookup,
    });
    expect(fetched).toEqual(["https://shop.example/start"]);
    expect(report.prompts[0]?.state).toBe("error");
    expect(report.answered).toBeNull();
  });

  it("does not submit a form", async () => {
    const html = `<form method="post" action="/subscribe"><button>Subscribe newsletter</button></form><a href="/guide">River guide</a>`;
    expect(navigableLinks(html, "https://shop.example/", "shop.example").some((url) => url.includes("subscribe"))).toBe(false);
    const fetched: string[] = [];
    await observeSiteRetrieval({
      domain: "shop.example",
      coverage: "complete",
      prompts: ["subscribe newsletter"],
      pages: [
        {
          url: "https://shop.example/",
          status: 200,
          renderState: "not_needed",
          rawText: "Welcome aboard",
          renderedText: null,
          headings: [],
          links: [],
          fromSitemap: false,
          html,
        },
      ],
      fetchPage: async (url) => {
        fetched.push(url);
        return { status: 200, headers: { "content-type": "text/html" }, body: "<html><body><p>Guide</p></body></html>" };
      },
      lookup,
    });
    expect(fetched.some((url) => url.includes("subscribe"))).toBe(false);
  });

  it("does not call a page without stored text a miss", async () => {
    const report = await observeSiteRetrieval({
      domain: "shop.example",
      coverage: "complete",
      prompts: [prompt],
      pages: [{ ...page(null, "raw"), rawText: "", textStored: false }],
    });
    expect(report.prompts[0]?.state).toBe("unknown");
    expect(report.answered).toBeNull();
  });
});
