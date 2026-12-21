import { describe, expect, it } from "vitest";
import { AI_CRAWLERS, aiCrawlerReport } from "@/lib/audits/ai-crawlers";
import { formatVital, loadProjectPagespeed, normalizePagespeed, pagespeedGate, pagespeedUrl } from "@/lib/audits/pagespeed";
import type { FetchedText } from "@/lib/audits/crawl";

const robots = (body: string | null, fetchFailed = false): FetchedText => ({
  status: fetchFailed ? null : 200,
  body,
  fetchFailed,
});

describe("AI search audit checks", () => {
  it("counts eight crawlers and leaves a failed robots fetch unknown", () => {
    expect(AI_CRAWLERS).toHaveLength(8);
    const failed = aiCrawlerReport(robots(null, true), ["https://riverbend.example/"]);
    expect(failed.state).toBe("unknown");
    expect(failed.crawlers.every((row) => row.blocked === null)).toBe(true);

    const blocked = aiCrawlerReport(robots("User-agent: GPTBot\nDisallow: /\nUser-agent: *\nAllow: /\n"), [
      "https://riverbend.example/",
      "https://riverbend.example/about",
    ]);
    expect(blocked.state).toBe("known");
    if (blocked.state === "known") {
      expect(blocked.crawlers.find((row) => row.crawler === "GPTBot")).toMatchObject({ blocked: 2, allowed: 0 });
      expect(blocked.crawlers.find((row) => row.crawler === "ClaudeBot")).toMatchObject({ blocked: 0, allowed: 2 });
    }
  });

  it("does not call PageSpeed without the flag and key, and does not zero a missing CrUX metric", () => {
    expect(pagespeedGate({}).state).toBe("off");
    expect(pagespeedGate({ PAGESPEED_ENABLED: "1" })).toMatchObject({ state: "not_connected" });
    expect(pagespeedGate({ PAGESPEED_ENABLED: "1", PAGESPEED_API_KEY: "key" }).state).toBe("ready");
    const url = pagespeedUrl("https://riverbend.example/", "key");
    expect(url).toContain("pagespeedonline/v5/runPagespeed");
    expect(url).not.toContain("dataforseo");

    const reading = normalizePagespeed({
      lighthouseResult: { audits: { "largest-contentful-paint": { numericValue: 2400 }, "cumulative-layout-shift": { numericValue: 0.02 } } },
    });
    expect(reading.lab.lcp).toEqual({ state: "known", value: 2400, unit: "ms" });
    expect(reading.lab.cls).toEqual({ state: "known", value: 0.02, unit: "score" });
    expect(reading.lab.inp.state).toBe("unknown");
    expect(reading.crux.lcp).toEqual({ state: "unknown", reason: "Chrome UX Report did not return field data for this URL." });
    expect(formatVital(reading.crux.lcp)).toBe("unknown");
    expect(formatVital(reading.lab.cls)).toBe("0.02");
  });

  it("fetches PageSpeed only for this project's origin and leaves a failed call unknown", async () => {
    const calls: string[] = [];
    const fetchImpl = async (input: RequestInfo | URL) => {
      calls.push(String(input));
      return new Response(JSON.stringify({
        lighthouseResult: { audits: { "largest-contentful-paint": { numericValue: 1800 } } },
      }), { status: 200, headers: { "content-type": "application/json" } });
    };
    const off = await loadProjectPagespeed({ primaryDomain: "riverbend.example", env: {}, fetchImpl });
    expect(off.state).toBe("off");
    expect(calls).toEqual([]);

    const loaded = await loadProjectPagespeed({
      primaryDomain: "riverbend.example",
      env: { PAGESPEED_ENABLED: "1", PAGESPEED_API_KEY: "secret-key" },
      fetchImpl,
    });
    expect(loaded.state).toBe("ready");
    if (loaded.state === "ready") {
      expect(loaded.pageUrl).toBe("https://riverbend.example/");
      expect(formatVital(loaded.lab.lcp)).toBe("1800 ms");
      expect(formatVital(loaded.crux.lcp)).toBe("unknown");
    }
    const requested = new URL(calls[0] ?? "");
    expect(requested.hostname).toBe("www.googleapis.com");
    expect(requested.searchParams.get("url")).toBe("https://riverbend.example/");
    expect(requested.searchParams.get("url")).not.toContain("other-client.example");
    expect(calls[0]).not.toContain("dataforseo");

    const failed = await loadProjectPagespeed({
      primaryDomain: "riverbend.example",
      env: { PAGESPEED_ENABLED: "1", PAGESPEED_API_KEY: "secret-key" },
      fetchImpl: async () => new Response("no", { status: 500 }),
    });
    expect(failed).toMatchObject({ state: "unknown" });
    expect(JSON.stringify(failed)).not.toContain("secret-key");
  });
});
