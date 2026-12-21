import { describe, expect, it } from "vitest";
import { projectSiteHealth } from "@/lib/audits/health";
import { issueCopy } from "@/lib/audits/issue-copy";
import { evaluateAudit } from "@/lib/audits/rules";
import type { CrawlHit } from "@/lib/audits/types";

const robots = { status: 200, body: "User-agent: *\nAllow: /\n", fetchFailed: false };
const llms = { status: 404, body: "", fetchFailed: false };

function blockedHit(url: string, status = 403): CrawlHit {
  return {
    requestedUrl: url,
    finalUrl: url,
    status,
    redirectChain: [],
    redirectStatuses: [],
    headers: { "content-type": "text/html" },
    body: "<html><body>Access denied</body></html>",
    contentType: "text/html",
    offHost: false,
    jsRendered: false,
    jsRenderFailed: false,
    fromSitemap: false,
    fetchFailed: false,
    error: null,
  } as CrawlHit;
}

describe("audit of a site that blocks the crawler", () => {
  it("reports the block once and skips site-wide absence checks", () => {
    const findings = evaluateAudit({
      domain: "dealer.example",
      pages: [blockedHit("https://dealer.example/")],
      blocked: [],
      sitemapFound: false,
      robots,
      llmsTxt: llms,
    });
    const codes = findings.map((item) => item.code);
    expect(codes).toContain("crawl_blocked");
    for (const absent of ["missing_sitemap", "llms_txt_missing"]) expect(codes).not.toContain(absent);
    expect(codes.filter((code) => /schema|markup/.test(code))).toEqual([]);
    const blocked = findings.find((item) => item.code === "crawl_blocked");
    expect(blocked?.severity).toBe("high");
    expect(JSON.stringify(blocked)).toContain("HTTP 403");
    expect(issueCopy("crawl_blocked")?.title).toBe("Site blocked the crawler");
  });

  it("leaves the score empty instead of showing 1", () => {
    const issues = [
      { code: "crawl_blocked", severity: "high" as const, status: "open" as const },
      { code: "http_status", severity: "high" as const, status: "open" as const },
    ];
    expect(projectSiteHealth({ pagesCrawled: 1, pageCap: 500, issues })).toBeNull();
    expect(projectSiteHealth({ pagesCrawled: 1, pageCap: 500, issues: issues.slice(1) })?.score).toBeGreaterThanOrEqual(1);
  });
});
