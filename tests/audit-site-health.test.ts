import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { AuditWorkspace } from "@/components/audit-workspace";
import { SITE_HEALTH_FORMULA, siteHealthScore } from "@/lib/audits/health";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: () => undefined }),
}));

describe("site health", () => {
  it("documents one score per run from open issues only", () => {
    expect(SITE_HEALTH_FORMULA).toMatch(/how many pages it affects/);
    expect(SITE_HEALTH_FORMULA).toMatch(/40 points for high/);
    expect(SITE_HEALTH_FORMULA).toMatch(/fail to load/);
    expect(siteHealthScore([], 10)).toBe(100);
    expect(siteHealthScore([{ code: "missing_title", severity: "high", status: "open" }], 1)).toBe(60);
    expect(siteHealthScore([{ code: "missing_h1", severity: "medium", status: "ignored" }, { code: "title_long", severity: "low", status: "resolved" }], 1)).toBe(100);
    expect(siteHealthScore([{ code: "missing_h1", severity: "medium", status: "open" }, { code: "title_long", severity: "low", status: "open" }], 1)).toBe(93);
    expect(siteHealthScore(Array.from({ length: 20 }, (_, index) => ({ code: `rule_${index}`, severity: "high" as const, status: "open" })), 1)).toBe(1);
    expect(siteHealthScore(Array.from({ length: 930 }, () => ({ code: "missing_h1", severity: "medium" as const, status: "open" })), 421)).toBeGreaterThan(1);
  });

  it("shows a single Site Health number with the formula", () => {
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
            pagesCrawled: 10,
            coverage: "complete",
            passIndex: 1,
            issueCount: 1,
            error: null,
            startedAt: "2026-11-09T11:00:00.000Z",
            finishedAt: "2026-11-09T11:05:00.000Z",
          },
        ],
        issues: [],
        fixes: [],
        exports: [],
        publishEnabled: false,
        auditMode: "mock",
        siteHealth: { score: 92 },
      }),
    );
    expect(html.match(/Site Health 92/g)).toHaveLength(1);
    expect(html).toContain(SITE_HEALTH_FORMULA);
  });
});
