import { isScored } from "@/lib/audits/health";
import type { AuditCategory, AuditIssueStatus, AuditSeverity } from "@/lib/audits/types";

export const ISSUE_SEVERITIES = ["high", "medium", "low"] as const satisfies readonly AuditSeverity[];
export const ISSUE_CATEGORIES = ["technical", "on_page", "aeo"] as const satisfies readonly AuditCategory[];
export const ISSUE_STATUSES = ["open", "resolved", "ignored"] as const satisfies readonly AuditIssueStatus[];
export const ISSUE_PAGE_SIZE = 40;

type ViewIssue = { url: string; code: string; category: AuditCategory; severity: AuditSeverity; status: AuditIssueStatus; message: string; priority: number };

export type IssueFilters = { severity: AuditSeverity | "all"; category: AuditCategory | "all"; status: AuditIssueStatus | "all" };

export type IssueGroup = {
  code: string;
  severity: AuditSeverity;
  category: AuditCategory;
  message: string;
  issues: number;
  pages: number;
  scored: boolean;
};

/** Only the parts of the address this screen owns. `baseline` and `current` belong to the crawl comparison. */
export type IssueQuery = {
  severity?: string;
  category?: string;
  status?: string;
  rule?: string;
  issuePage?: string;
  baseline?: string;
  current?: string;
};

export type IssueView = {
  filters: IssueFilters;
  /** Issues that match category and status, before the severity filter. */
  totals: Record<AuditSeverity | "all", number>;
  groups: IssueGroup[];
  rule: string | null;
  page: number;
  pages: number;
  query: IssueQuery;
};

const RANK: Record<AuditSeverity, number> = { high: 0, medium: 1, low: 2 };

function pick<T extends string>(raw: unknown, allowed: readonly T[], fallback: T | "all"): T | "all" {
  if (raw === "all") return "all";
  return allowed.find((item) => item === raw) ?? fallback;
}

/** Filters run over the whole crawl. Only the rows of the open rule are returned, one page at a time. */
export function buildIssueView<T extends ViewIssue>(issues: T[], query: IssueQuery): { view: IssueView; rows: T[] } {
  const filters: IssueFilters = {
    severity: pick(query.severity, ISSUE_SEVERITIES, "all"),
    category: pick(query.category, ISSUE_CATEGORIES, "all"),
    status: pick(query.status, ISSUE_STATUSES, "open"),
  };
  const inScope = issues.filter(
    (issue) => (filters.category === "all" || issue.category === filters.category) && (filters.status === "all" || issue.status === filters.status),
  );
  const totals = { all: inScope.length, high: 0, medium: 0, low: 0 };
  for (const issue of inScope) totals[issue.severity] += 1;

  const matching = filters.severity === "all" ? inScope : inScope.filter((issue) => issue.severity === filters.severity);
  const byCode = new Map<string, T[]>();
  for (const issue of matching) byCode.set(issue.code, [...(byCode.get(issue.code) ?? []), issue]);
  const groups = [...byCode.entries()].map(([code, rows]): IssueGroup => {
    const worst = rows.reduce((best, row) => (RANK[row.severity] < RANK[best.severity] ? row : best));
    return {
      code,
      severity: worst.severity,
      category: worst.category,
      message: worst.message,
      issues: rows.length,
      pages: new Set(rows.map((row) => row.url)).size,
      scored: isScored(code),
    };
  });
  groups.sort((a, b) => Number(b.scored) - Number(a.scored) || RANK[a.severity] - RANK[b.severity] || b.pages - a.pages || a.code.localeCompare(b.code));

  const rule = query.rule && byCode.has(query.rule) ? query.rule : null;
  const ruleRows = rule ? [...(byCode.get(rule) ?? [])].sort((a, b) => b.priority - a.priority || a.url.localeCompare(b.url)) : [];
  const pages = Math.max(1, Math.ceil(ruleRows.length / ISSUE_PAGE_SIZE));
  const requested = Number(query.issuePage);
  const page = Number.isInteger(requested) && requested > 0 ? Math.min(requested, pages) : 1;
  return {
    view: { filters, totals, groups, rule, page, pages, query },
    rows: ruleRows.slice((page - 1) * ISSUE_PAGE_SIZE, page * ISSUE_PAGE_SIZE),
  };
}

/** Link to the same screen with some parts changed. A changed filter or rule starts again at page 1. */
export function issueHref(query: IssueQuery, change: Partial<IssueQuery>): string {
  const next: IssueQuery = { ...query, issuePage: undefined, ...change };
  const params = new URLSearchParams();
  for (const key of ["severity", "category", "status", "rule", "issuePage", "baseline", "current"] as const) {
    const value = next[key];
    if (typeof value === "string" && value !== "") params.set(key, value);
  }
  const text = params.toString();
  return text ? `?${text}` : "?";
}
