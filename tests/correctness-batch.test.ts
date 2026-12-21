import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { AeoWorkspace } from "@/components/aeo-workspace";
import { KeywordResearch } from "@/components/keyword-research";
import { auditCoverageCopy } from "@/lib/audits/progress";
import { readinessFromIssues } from "@/lib/aeo/aggregate";
import { emptyOutcome } from "@/lib/research/outcome";
import { historyScopeLabel } from "@/lib/research/domain-display";
import { ideasSortLineage } from "@/lib/research/query-form";
import { storedOrganicCost } from "@/lib/dataforseo/normalize";

vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: () => undefined, refresh: () => undefined }) }));

describe("stored query labels", () => {
  it("reads organic traffic cost only from a stored payload", () => {
    expect(storedOrganicCost({ status_code: 20000, cost: 0.01, tasks: [{ status_code: 20000, cost: 0.01, result: [{ target: "riverbendcattlecompany.com", items: [{ metrics: { organic: { etv: 1, count: 2, estimated_paid_traffic_cost: 4546 } } }] }] }] })).toBe(4546);
    expect(storedOrganicCost({})).toBeNull();
  });

  it("does not call an older ideas cache phrase-match relevance", () => {
    expect(ideasSortLineage({ closely_variants: true, order_by: ["relevance,desc"] })).toBe("phrase-relevance");
    expect(ideasSortLineage({ closely_variants: false, order_by: ["keyword_info.search_volume,desc"] })).toBe("other");
    expect(ideasSortLineage(null)).toBe("unknown");
  });

  it("names the months actually stored instead of a 12-month heading", () => {
    expect(historyScopeLabel([{ year: 2026, month: 6 }, { year: 2026, month: 11 }])).toMatch(/2 distinct months stored/);
    expect(historyScopeLabel([{ year: 2026, month: 6 }, { year: 2026, month: 6 }])).toMatch(/1 distinct month/);
  });

  it("reopens the ranked row limit from the cached query", () => {
    const ranked = emptyOutcome("labs.ranked_keywords", null, {
      rows: [{ keyword: "grass fed beef", searchVolume: 1, keywordDifficulty: 1, cpc: null, competitionLevel: null, intent: null, position: 4, url: null, etv: null, resultType: null }],
      params: { target: "riverbendcattlecompany.com", limit: 20, location_code: 2840, language_code: "en" },
      fetchedAt: "2026-11-04T14:55:00.000Z",
      expiresAt: "2026-11-18T14:55:00.000Z",
      servedFrom: "cache",
      dataSource: "live",
    });
    const html = renderToStaticMarkup(
      createElement(KeywordResearch, {
        projectId: "00000000-0000-4000-8000-000000000001",
        domain: "riverbendcattlecompany.com",
        competitors: [],
        ranked,
        overview: null,
        ideas: null,
        gscProperty: null,
        gscPeriod: null,
        gscRows: [],
        seedKeywords: ["grass fed beef"],
        businessSummary: "Cattle farm.",
        keywordPlanNote: null,
      }),
    );
    expect(html).toContain('name="limit" value="20"');
  });

  it("says a failed AEO check is not a check that never ran", () => {
    const html = renderToStaticMarkup(
      createElement(AeoWorkspace, {
        projectId: "00000000-0000-4000-8000-000000000001",
        primaryDomain: "riverbendcattlecompany.com",
        prompts: [],
        snapshot: null,
        readiness: null,
        vendorMode: "live",
        checkError: "Invalid Field: 'web_search_country_iso_code'",
      }),
    );
    const body = html.replace(/<[^>]+>/g, " ");
    expect(body).toContain("not the same as a check that never ran");
    expect(body).not.toContain("The monthly check has not run");
  });
});

describe("audit honesty", () => {
  it("does not call a finished crawl complete when pages were rate limited", () => {
    expect(auditCoverageCopy({ status: "completed", coverage: "complete", pagesCrawled: 421, pageCap: 500 }, 9)).toMatch(/Finished with gaps/);
    expect(auditCoverageCopy({ status: "completed", coverage: "complete", pagesCrawled: 421, pageCap: 500 }, 9)).toMatch(/9 not fetched/);
  });

  it("does not pass FAQ schema readiness while FAQ pages lack schema", () => {
    const row = readinessFromIssues([
      { code: "schema_faq", status: "resolved", severity: "medium" },
      { code: "faq_without_schema", status: "open", severity: "medium" },
    ]).rows.find((item) => item.code === "schema_faq");
    expect(row).toMatchObject({ pass: false, openCount: 1 });
  });
});
