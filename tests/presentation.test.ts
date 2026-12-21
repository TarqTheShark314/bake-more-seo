import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PortfolioDashboard } from "@/components/portfolio-dashboard";
import { projectHeading } from "@/components/project-header";
import { Stat } from "@/components/stats";
import { domainOverviewGuardUsd, formatGuard } from "@/lib/cost/button-quote";
import { estimateBusinessInfo, estimateBusinessListings, estimateLocalFinder } from "@/lib/cost/estimates";
import { localCheckGuardUsd } from "@/lib/local/run";
import { EMPTY_METRIC } from "@/lib/portfolio/metrics";

describe("presentation", () => {
  it("uses the domain overview guard as the sum of the four calls", () => {
    expect(domainOverviewGuardUsd()).toBeCloseTo(0.17652, 6);
    expect(formatGuard(domainOverviewGuardUsd())).toBe("≈ $0.18");
  });

  it("quotes a local check as the profile, listings, and map-pack guards", () => {
    expect(localCheckGuardUsd()).toBeCloseTo(estimateBusinessInfo() + estimateBusinessListings(10) + estimateLocalFinder(), 6);
  });

  it("names project pages in the breadcrumb and keeps the client name on overview", () => {
    expect(projectHeading("/projects/00000000-0000-4000-8000-000000000001", "Riverbend")).toEqual({
      kicker: "Domain & traffic / Overview",
      title: "Riverbend",
    });
    expect(projectHeading("/projects/00000000-0000-4000-8000-000000000001/audit", "Riverbend").title).toBe("Site audit");
    expect(projectHeading("/projects/00000000-0000-4000-8000-000000000001/report/monthly", "Riverbend").title).toBe("Monthly report");
  });

  it("renders a KPI card and a dashed not-measured value", () => {
    const stat = renderToStaticMarkup(createElement(Stat, { label: "Organic keywords", value: "—" }));
    expect(stat).toContain('class="kpi"');
    expect(stat).toContain("Organic keywords");
    const table = renderToStaticMarkup(
      createElement(PortfolioDashboard, {
        rows: [
          {
            id: "00000000-0000-4000-8000-000000000001",
            name: "No data",
            primaryDomain: "nodata.example",
            aiVisibility: EMPTY_METRIC,
            mentions: EMPTY_METRIC,
            siteHealth: EMPTY_METRIC,
            visibility: EMPTY_METRIC,
            traffic: EMPTY_METRIC,
            keywords: EMPTY_METRIC,
            backlinks: EMPTY_METRIC,
          },
        ],
      }),
    );
    expect(table).toContain("Not measured");
    expect(table).toContain(">—<");
    expect(table).not.toContain(">0<");
  });
});
