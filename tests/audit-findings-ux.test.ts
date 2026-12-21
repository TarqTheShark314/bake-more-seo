import { readFileSync } from "node:fs";
import path from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: () => undefined, push: () => undefined }),
}));

import { AuditWorkspace, type AuditIssueRow, type AuditRunRow } from "@/components/audit-workspace";
import { issueCopy, issueTitle } from "@/lib/audits/issue-copy";
import { buildIssueView, ISSUE_PAGE_SIZE, issueHref } from "@/lib/audits/issue-view";

function issue(id: number, code: string, severity: AuditIssueRow["severity"], url: string, status: AuditIssueRow["status"] = "open"): AuditIssueRow {
  return {
    id: `i${id}`,
    url,
    path: new URL(url).pathname,
    category: code.startsWith("ai_") ? "aeo" : "on_page",
    severity,
    code,
    message: `Message for ${code}`,
    evidence: "",
    priority: 50,
    status,
    fixableField: null,
  };
}

const many = [
  ...Array.from({ length: 95 }, (_, index) => issue(index, "missing_h1", "medium", `https://shop.example/p${index}`)),
  issue(200, "missing_title", "high", "https://shop.example/a"),
  issue(201, "missing_title", "high", "https://shop.example/b", "resolved"),
  issue(202, "ai_last_modified_missing", "low", "https://shop.example/a"),
  issue(203, "title_too_long", "low", "https://shop.example/a"),
  issue(204, "title_too_long", "low", "https://shop.example/a"),
];

const run: AuditRunRow = {
  id: "run",
  status: "completed",
  mode: "live",
  pageCap: 500,
  pagesCrawled: 100,
  coverage: "complete",
  passIndex: 1,
  issueCount: many.length,
  error: null,
  startedAt: "2026-12-01T00:00:00.000Z",
  finishedAt: "2026-12-01T01:00:00.000Z",
};

function render(query: Record<string, string>) {
  const { view, rows } = buildIssueView(many, query);
  return renderToStaticMarkup(
    createElement(AuditWorkspace, {
      projectId: "00000000-0000-4000-8000-000000000001",
      pageCap: 500,
      cmsProvider: null,
      runs: [run],
      issues: rows,
      issueView: view,
      fixes: [],
      exports: [],
      publishEnabled: false,
      auditMode: "live",
      siteHealth: { score: 78 },
    }),
  );
}

describe("findings grouped by rule", () => {
  it("lists each rule once, most serious first, with pages counted over the whole crawl", () => {
    const { view, rows } = buildIssueView(many, {});
    expect(view.groups.map((group) => group.code)).toEqual(["missing_title", "missing_h1", "title_too_long", "ai_last_modified_missing"]);
    expect(view.groups.find((group) => group.code === "missing_h1")).toMatchObject({ issues: 95, pages: 95 });
    expect(view.groups.find((group) => group.code === "title_too_long")).toMatchObject({ issues: 2, pages: 1 });
    expect(view.groups.at(-1)?.scored).toBe(false);
    expect(view.totals).toEqual({ all: 99, high: 1, medium: 95, low: 3 });
    expect(rows).toEqual([]);
  });

  it("filters the whole crawl, not just one screen of rows", () => {
    const { view } = buildIssueView(many, { severity: "high", status: "all" });
    expect(view.groups).toHaveLength(1);
    expect(view.groups[0]).toMatchObject({ code: "missing_title", issues: 2 });
    expect(view.totals.medium).toBe(95);
  });

  it("pages through one open rule and ignores a bad page or rule", () => {
    const first = buildIssueView(many, { rule: "missing_h1" });
    expect(first.rows).toHaveLength(ISSUE_PAGE_SIZE);
    expect(first.view.pages).toBe(3);
    expect(buildIssueView(many, { rule: "missing_h1", issuePage: "3" }).rows).toHaveLength(95 - 2 * ISSUE_PAGE_SIZE);
    expect(buildIssueView(many, { rule: "missing_h1", issuePage: "99" }).view.page).toBe(3);
    expect(buildIssueView(many, { rule: "nope" }).view.rule).toBeNull();
    expect(buildIssueView(many, { severity: "bogus" }).view.filters.severity).toBe("all");
  });

  it("keeps the crawl comparison in links and starts a new filter on page 1", () => {
    const href = issueHref({ baseline: "b", current: "c", rule: "missing_h1", issuePage: "2" }, { severity: "high" });
    const params = new URLSearchParams(href.slice(1));
    expect(params.get("baseline")).toBe("b");
    expect(params.get("current")).toBe("c");
    expect(params.get("severity")).toBe("high");
    expect(params.get("issuePage")).toBeNull();
  });
});

describe("findings screen", () => {
  it("shows the score, totals and plain names before any row is opened", () => {
    const html = render({});
    expect(html).toContain("Site Health 78 out of 100");
    expect(html).toContain("No main heading");
    expect(html).toContain("95 pages");
    expect(html).toContain("Info");
    expect(html).not.toContain("Why it matters");
  });

  it("opens a rule with why it matters, how to fix it and its pages", () => {
    const html = render({ rule: "missing_h1" });
    expect(html).toContain("Why it matters");
    expect(html).toContain(issueCopy("missing_h1")!.fix);
    expect(html).toContain("/p0");
    expect(html).toContain(`1–${ISSUE_PAGE_SIZE} of 95`);
  });
});

describe("plain-language text", () => {
  it("covers every rule the audit can report", () => {
    const source = readFileSync(path.join(process.cwd(), "src/lib/audits/rules.ts"), "utf8").replace(/\s+/g, " ");
    const codes = new Set([...source.matchAll(/"(?:technical|on_page|aeo)", "(?:high|medium|low)", "([a-z0-9_]+)"/g)].map((match) => match[1]!));
    expect(codes.size).toBeGreaterThan(30);
    const missing = [...codes].filter((code) => issueCopy(code) === null);
    expect(missing).toEqual([]);
  });

  it("turns an unknown code into readable words", () => {
    expect(issueTitle("brand_new_rule")).toBe("Brand new rule");
  });
});
