import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ShareFrame } from "@/components/share-frame";
import { MonthlyReportView } from "@/components/monthly-report";
import { MONTHLY_MISSING } from "@/lib/reports/monthly";

const OTHER_CLIENTS = ["Bake More Pies", "Stormguard Roofing", "Northgate Kia", "Lakeview Honda"];

describe("public share page", () => {
  it("renders the report inside the branded frame and leaves the agency shell out", () => {
    const html = renderToStaticMarkup(
      createElement(ShareFrame, {
        children: createElement(MonthlyReportView, {
          snapshot: {
            projectName: "Riverbend Cattle",
            domain: "riverbend.example",
            period: "2026-11",
            generatedAt: "2026-11-23T00:00:00.000Z",
            sections: [
              { id: "rank", title: "Rank", status: "missing", lines: [MONTHLY_MISSING.rank] },
              { id: "aeo", title: "AEO", status: "missing", lines: [MONTHLY_MISSING.aeo] },
              { id: "audit", title: "Audit diff", status: "missing", lines: [MONTHLY_MISSING.audit] },
              { id: "gsc", title: "Search Console", status: "missing", lines: [MONTHLY_MISSING.gsc] },
              { id: "highlights", title: "Highlights", status: "missing", lines: [MONTHLY_MISSING.highlights] },
            ],
          },
          projectId: "00000000-0000-4000-8000-000000000001",
          sharePath: "/share/reports/sharetokenvalue01",
          pdfHref: "/api/share/reports/sharetokenvalue01",
          showSave: false,
        }),
      }),
    );

    expect(html).toContain("Riverbend Cattle");
    expect(html).toContain("Bake More SEO");
    expect(html).not.toContain('id="project-switcher"');
    expect(html).not.toContain("spend-meter");
    expect(html).not.toContain("Search projects and pages");
    expect(html).not.toContain("Open Bake More SEO helper");
    expect(html).not.toContain("rail-foot");
    for (const name of OTHER_CLIENTS) expect(html).not.toContain(name);

    const root = readFileSync("src/app/layout.tsx", "utf8");
    const share = readFileSync("src/app/share/layout.tsx", "utf8");
    expect(root).not.toContain("loadMonthRollup");
    expect(root).not.toContain("rollupAccount");
    expect(share).not.toContain("loadMonthRollup");
    expect(share).not.toContain("rollupAccount");
    expect(share).not.toContain("Shell");
    expect(share).toContain("ShareFrame");
  });
});
