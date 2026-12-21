import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AuditDiffPanel } from "@/components/audit-diff";
import {
  AUDIT_GAP_NOTE,
  AUDIT_ORDER_ERROR,
  auditDiffCsv,
  auditIssuesCsv,
  auditUrlKey,
  compareAuditRuns,
  readAuditDiffCsv,
  readAuditIssuesCsv,
  type AuditDiffIssue,
} from "@/lib/audits/diff";
import { createMemoryStores } from "@/lib/store/memory";
import type { AuditCoverage } from "@/lib/audits/types";

function issue(patch: Partial<AuditDiffIssue> & Pick<AuditDiffIssue, "url" | "code">): AuditDiffIssue {
  return {
    category: "on_page",
    severity: "medium",
    message: patch.code,
    evidence: "",
    status: "open",
    priority: 50,
    ...patch,
  };
}

function compare(
  baseline: { coverage: AuditCoverage; issues: AuditDiffIssue[] },
  current: { coverage: AuditCoverage; issues: AuditDiffIssue[]; fetchedUrls: string[] | null },
) {
  return compareAuditRuns({ baseline, current });
}

describe("audit run diff", () => {
  it("splits new, fixed, and persisting issues between two complete runs", () => {
    const diff = compare(
      {
        coverage: "complete",
        issues: [issue({ url: "https://shop.example/a", code: "missing_title" }), issue({ url: "https://shop.example/b", code: "thin_content" })],
      },
      {
        coverage: "complete",
        issues: [issue({ url: "https://shop.example/b", code: "thin_content" }), issue({ url: "https://shop.example/c", code: "missing_h1" })],
        fetchedUrls: ["https://shop.example/a", "https://shop.example/b", "https://shop.example/c"],
      },
    );
    expect(diff.counts).toEqual({ new: 1, fixed: 1, persisting: 1, gap: 0 });
    expect(diff.rows.find((row) => row.code === "missing_h1")?.change).toBe("new");
    expect(diff.rows.find((row) => row.code === "missing_title")?.change).toBe("fixed");
    expect(diff.rows.find((row) => row.code === "thin_content")?.change).toBe("persisting");
  });

  it("does not call a missing issue fixed when the later run is partial and never reached the page", () => {
    const diff = compare(
      { coverage: "complete", issues: [issue({ url: "https://shop.example/a", code: "missing_title" })] },
      { coverage: "partial", issues: [issue({ url: "https://shop.example/b", code: "missing_h1" })], fetchedUrls: ["https://shop.example/b"] },
    );
    expect(diff.counts.fixed).toBe(0);
    expect(diff.counts.gap).toBe(1);
    expect(diff.rows.find((row) => row.url.endsWith("/a"))).toMatchObject({ change: "gap", note: AUDIT_GAP_NOTE });
  });

  it("counts a gone issue as fixed when the partial run did fetch that page", () => {
    const diff = compare(
      {
        coverage: "complete",
        issues: [
          issue({ url: "https://shop.example/a", code: "missing_title" }),
          issue({ url: "https://shop.example/a", code: "thin_content" }),
        ],
      },
      { coverage: "partial", issues: [issue({ url: "https://shop.example/a", code: "thin_content" })], fetchedUrls: ["https://shop.example/a"] },
    );
    expect(diff.rows.find((row) => row.code === "missing_title")?.change).toBe("fixed");
    expect(diff.rows.find((row) => row.code === "thin_content")?.change).toBe("persisting");
    expect(diff.counts.gap).toBe(0);
  });

  it("counts a cleared issue as fixed when the partial run's fetched set includes the page", () => {
    const diff = compare(
      { coverage: "complete", issues: [issue({ url: "https://www.shop.example/a?utm_source=mail", code: "missing_title" })] },
      { coverage: "partial", issues: [], fetchedUrls: ["https://shop.example/a"] },
    );
    expect(auditUrlKey("https://www.shop.example/a?utm_source=mail&gclid=abc")).toBe(auditUrlKey("https://shop.example/a"));
    expect(diff.counts).toMatchObject({ fixed: 1, gap: 0 });
    expect(diff.rows[0]?.change).toBe("fixed");
  });

  it("does not mark a page fixed when the later run hit its cap and never fetched it", () => {
    const capped = compare(
      { coverage: "complete", issues: [issue({ url: "https://shop.example/a?id=1", code: "missing_title" })] },
      { coverage: "complete", issues: [], fetchedUrls: ["https://shop.example/b"] },
    );
    expect(capped.counts.fixed).toBe(0);
    expect(capped.rows[0]).toMatchObject({ change: "gap", note: AUDIT_GAP_NOTE });
    const unknown = compare(
      { coverage: "complete", issues: [issue({ url: "https://shop.example/a", code: "missing_title" })] },
      { coverage: "complete", issues: [], fetchedUrls: null },
    );
    expect(unknown.counts.fixed).toBe(0);
    expect(unknown.rows[0]?.change).toBe("gap");
  });

  it("keeps an unfetched page as a gap on a complete later run", () => {
    for (const code of ["fetch_failed", "fetch_rate_limited", "js_render_required", "redirect_off_host"]) {
      const diff = compare(
        { coverage: "complete", issues: [issue({ url: "https://shop.example/a", code: "missing_title" })] },
        { coverage: "complete", issues: [issue({ url: "https://shop.example/a/", code })], fetchedUrls: ["https://shop.example/a"] },
      );
      expect(diff.counts.fixed).toBe(0);
      expect(diff.rows.find((row) => row.code === "missing_title")).toMatchObject({ change: "gap", note: AUDIT_GAP_NOTE });
      expect(diff.rows.find((row) => row.code === code)?.change).toBe("new");
    }
  });

  it("exports issues and the diff, and does not label a gap as fixed", async () => {
    const issues = [issue({ url: "https://shop.example/a", code: '=cmd', message: 'say "hi"', evidence: "line\n2", priority: 9 })];
    const csv = auditIssuesCsv(issues);
    expect(csv.split("\n")[0]).toBe("url,code,category,severity,priority,status,message,evidence");
    expect(csv).toContain("'=cmd");
    expect(csv).toContain('"say ""hi"""');

    const diff = compare(
      { coverage: "complete", issues: [issue({ url: "https://shop.example/a", code: "missing_title" })] },
      { coverage: "partial", issues: [], fetchedUrls: [] },
    );
    const exported = auditDiffCsv(diff);
    expect(exported).toContain("gap,https://shop.example/a,missing_title");
    expect(exported).toContain(AUDIT_GAP_NOTE);
    expect(exported).not.toContain("fixed,");

    const stores = createMemoryStores();
    const project = await stores.projects.create({
      name: "Shop",
      primaryDomain: "shop.example",
      competitorDomains: [],
      monthlyApiBudgetUsd: 10,
    });
    const earlier = await stores.audits.createRun({ projectId: project.id, mode: "mock", pageCap: 10, startedAt: new Date("2026-10-01T00:00:00.000Z") });
    const later = await stores.audits.createRun({ projectId: project.id, mode: "mock", pageCap: 10, startedAt: new Date("2026-11-01T00:00:00.000Z") });
    await stores.audits.finishRun(project.id, earlier.id, {
      status: "completed",
      pagesCrawled: 2,
      issueCount: 1,
      error: null,
      finishedAt: new Date("2026-10-01T00:10:00.000Z"),
      coverage: "complete",
    });
    await stores.audits.finishRun(project.id, later.id, {
      status: "completed",
      pagesCrawled: 1,
      issueCount: 0,
      error: null,
      finishedAt: new Date("2026-11-01T00:10:00.000Z"),
      coverage: "partial",
    });
    await stores.audits.insertIssues(project.id, [
      {
        projectId: project.id,
        runId: earlier.id,
        url: "https://shop.example/a",
        category: "on_page",
        severity: "medium",
        code: "missing_title",
        message: "Page has no title.",
        evidence: "",
        priority: 50,
        status: "open",
      },
    ]);
    const failed = await stores.audits.createRun({ projectId: project.id, mode: "mock", pageCap: 10, startedAt: new Date("2026-11-02T00:00:00.000Z") });
    await stores.audits.finishRun(project.id, failed.id, {
      status: "failed",
      pagesCrawled: 0,
      issueCount: 0,
      error: "stopped",
      finishedAt: new Date("2026-11-02T00:01:00.000Z"),
    });

    const issueExport = await readAuditIssuesCsv(stores, project.id, earlier.id);
    expect(issueExport.status).toBe(200);
    if (issueExport.status === 200) {
      expect(issueExport.filename).toBe("audit-issues-shop.example-2026-10-01.csv");
      expect(issueExport.csv).toContain("missing_title");
    }
    const diffExport = await readAuditDiffCsv(stores, project.id, earlier.id, later.id);
    expect(diffExport.status).toBe(200);
    if (diffExport.status === 200) {
      expect(diffExport.csv.startsWith("change,url,code,")).toBe(true);
      expect(diffExport.csv).toContain("gap,");
      expect(diffExport.csv).not.toContain("\nfixed,");
    }
    expect(await readAuditIssuesCsv(stores, project.id, failed.id)).toMatchObject({ status: 404 });
    expect(await readAuditDiffCsv(stores, project.id, earlier.id, earlier.id)).toMatchObject({ status: 400 });
    expect(await readAuditDiffCsv(stores, project.id, later.id, earlier.id)).toMatchObject({ status: 400, body: { error: AUDIT_ORDER_ERROR } });
    expect(await readAuditDiffCsv(stores, project.id, earlier.id, failed.id)).toMatchObject({ status: 404 });

    await stores.audits.finishRun(project.id, later.id, {
      status: "completed",
      pagesCrawled: 1,
      issueCount: 0,
      error: null,
      finishedAt: new Date("2026-11-01T00:10:00.000Z"),
      coverage: "partial",
      fetchedUrls: ["https://shop.example/a"],
    });
    const fixedExport = await readAuditDiffCsv(stores, project.id, earlier.id, later.id);
    expect(fixedExport.status).toBe(200);
    if (fixedExport.status === 200) expect(fixedExport.csv).toContain("fixed,https://shop.example/a,missing_title");
  });

  it("renders the four groups and says a gap is not fixed", () => {
    const diff = compare(
      { coverage: "complete", issues: [issue({ url: "https://shop.example/a", code: "missing_title" })] },
      { coverage: "partial", issues: [issue({ url: "https://shop.example/b", code: "missing_h1" })], fetchedUrls: ["https://shop.example/b"] },
    );
    const html = renderToStaticMarkup(
      createElement(AuditDiffPanel, {
        projectId: "00000000-0000-4000-8000-000000000001",
        runs: [
          { id: "later", coverage: "partial", pagesCrawled: 1, pageCap: 10, issueCount: 1, startedAt: "2026-11-01T00:00:00.000Z" },
          { id: "earlier", coverage: "complete", pagesCrawled: 2, pageCap: 10, issueCount: 1, startedAt: "2026-10-01T00:00:00.000Z" },
        ],
        baselineId: "earlier",
        currentId: "later",
        diff,
        emptyReason: null,
      }),
    );
    expect(html).toContain("New");
    expect(html).toContain("Fixed");
    expect(html).toContain("Persisting");
    expect(html).toContain("Gaps");
    expect(html).toContain(AUDIT_GAP_NOTE);
    expect(html).toContain("missing_title");
    expect(html).toContain("Download issues CSV");
    expect(html).toContain("Download diff CSV");
    expect(html).toContain("0 fixed · 0 persisting · 1 gaps");

    const empty = renderToStaticMarkup(
      createElement(AuditDiffPanel, {
        projectId: "00000000-0000-4000-8000-000000000001",
        runs: [],
        baselineId: null,
        currentId: null,
        diff: null,
        emptyReason: "A diff needs two completed audit runs. This project has fewer than two.",
      }),
    );
    expect(empty).toContain("fewer than two");
    expect(empty).not.toContain("Download diff CSV");
  });
});
