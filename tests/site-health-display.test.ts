import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: () => undefined, push: () => undefined }),
}));
import NotFound from "@/app/not-found";
import { PortfolioDashboard } from "@/components/portfolio-dashboard";
import { AuditWorkspace } from "@/components/audit-workspace";
import { projectSiteHealth, siteHealthScore } from "@/lib/audits/health";
import { averageSiteHealth, formatSiteHealth, EMPTY_METRIC } from "@/lib/portfolio/metrics";
import { Stat } from "@/components/stats";
import type { PortfolioRow } from "@/lib/portfolio/load";

function row(name: string, health: number | null): PortfolioRow {
  return {
    id: name,
    name,
    primaryDomain: `${name}.example`,
    aiVisibility: EMPTY_METRIC,
    mentions: EMPTY_METRIC,
    siteHealth: health === null ? EMPTY_METRIC : { value: health, delta: null },
    visibility: EMPTY_METRIC,
    traffic: EMPTY_METRIC,
    keywords: EMPTY_METRIC,
    backlinks: EMPTY_METRIC,
  };
}

describe("site health display", () => {
  it("keeps a missing audit null and leaves unaudited projects out of the average", () => {
    expect(projectSiteHealth(null)).toBeNull();
    expect(projectSiteHealth({ pagesCrawled: 0, pageCap: 200, issues: [] })).toBeNull();
    expect(formatSiteHealth(null)).toBe("—");
    expect(formatSiteHealth(0)).toBe("0");
    expect(averageSiteHealth([null, 0, 100])).toBe(50);
    expect(averageSiteHealth([null, undefined])).toBeNull();
  });

  it("uses the audit-page score on the list, the overview, and the audit page", () => {
    const issues = [
      { code: "missing_title", severity: "high" as const, status: "open" },
      { code: "missing_h1", severity: "medium" as const, status: "open" },
      { code: "title_long", severity: "low" as const, status: "open" },
    ];
    const health = projectSiteHealth({ pagesCrawled: 1, pageCap: 200, issues });
    expect(health).toEqual({ score: 53, lowCoverage: true });
    expect(health?.score).toBe(siteHealthScore(issues, 1));
    expect(projectSiteHealth({ pagesCrawled: 421, pageCap: 500, issues })?.lowCoverage).toBe(false);

    const score = String(health?.score);
    const list = renderToStaticMarkup(
      createElement(PortfolioDashboard, {
        rows: [{ ...row("Covered", health?.score ?? null), siteHealthLowCoverage: true }],
      }),
    );
    const overview = renderToStaticMarkup(
      createElement(Stat, {
        label: "Site Health",
        value: formatSiteHealth(health?.score ?? null),
        note: health?.lowCoverage ? "Low coverage" : "Latest completed crawl",
      }),
    );
    const audit = renderToStaticMarkup(
      createElement(AuditWorkspace, {
        projectId: "00000000-0000-4000-8000-000000000001",
        pageCap: 200,
        cmsProvider: null,
        runs: [],
        issues: [],
        fixes: [],
        exports: [],
        publishEnabled: false,
        auditMode: "mock",
        siteHealth: health,
      }),
    );
    expect(list).toContain(score);
    expect(list).toContain("Low coverage");
    expect(overview).toContain(score);
    expect(overview).toContain("Low coverage");
    expect(audit).toContain(`Site Health ${score}`);
    expect(audit).toContain("Low coverage");
    expect(list).not.toContain("0.0");
  });

  it("renders an unaudited project as a dash and a measured zero as zero", () => {
    const html = renderToStaticMarkup(createElement(PortfolioDashboard, { rows: [row("Unaudited", null), row("Audited", 0)] }));
    const unauditedAt = html.indexOf(">Unaudited<");
    const auditedAt = html.indexOf(">Audited<");
    const unaudited = html.slice(unauditedAt, auditedAt);
    const audited = html.slice(auditedAt);
    expect(unaudited).toContain("Not audited");
    expect(unaudited).toContain(">—<");
    expect(unaudited).not.toContain("0.0");
    expect(audited).toContain(">0<");
    expect(audited).not.toContain("Not audited");
  });

  it("shows Not audited on the audit screen when no score is passed", () => {
    const html = renderToStaticMarkup(
      createElement(AuditWorkspace, {
        projectId: "00000000-0000-4000-8000-000000000001",
        pageCap: 50,
        cmsProvider: null,
        runs: [],
        issues: [],
        fixes: [],
        exports: [],
        publishEnabled: false,
        auditMode: "mock",
        siteHealth: null,
      }),
    );
    expect(html).toContain("Not audited");
    expect(html).toContain(">—<");
    expect(html).not.toContain("Site Health 0");
  });

  it("renders the root not-found page without the agency shell", () => {
    const html = renderToStaticMarkup(createElement(NotFound));
    expect(html).toContain("Page not found");
    expect(html).toContain("Back to projects");
    expect(html).toContain('href="/"');
    expect(html).not.toContain("project-switcher");
    expect(html).not.toContain("spend-meter");
    expect(html).not.toContain("Search projects and pages");
    expect(html).not.toContain("Bake More Pies");
  });
});
