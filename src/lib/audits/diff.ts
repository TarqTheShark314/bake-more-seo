import { fetchedUrlsFromPages, type CrawlCheckpoint } from "@/lib/audits/checkpoint";
import type { AuditCoverage, AuditRun, StoredAuditIssue } from "@/lib/audits/types";
import { csvCell } from "@/lib/research/keyword-gap";
import type { Stores } from "@/lib/store/types";

/** Pages the crawler did not read. A missing issue on one of these is a gap, not a fix. */
export const UNFETCHED_AUDIT_CODES = new Set(["fetch_failed", "fetch_rate_limited", "js_render_required", "redirect_off_host"]);

export const AUDIT_GAP_NOTE = "Unfetched or partial. Not counted as fixed.";
export const AUDIT_ORDER_ERROR = "The earlier run must have started first.";

const TRACKING_PARAMS = new Set([
  "gclid",
  "dclid",
  "gbraid",
  "wbraid",
  "fbclid",
  "msclkid",
  "mc_cid",
  "mc_eid",
  "igshid",
  "yclid",
  "twclid",
  "ttclid",
  "srsltid",
  "_ga",
  "_gl",
  "gad_source",
  "gad_campaignid",
]);

export type AuditDiffChange = "new" | "fixed" | "persisting" | "gap";

export type AuditDiffIssue = {
  url: string;
  code: string;
  category: string;
  severity: string;
  message: string;
  evidence: string;
  status: string;
  priority: number;
};

export type AuditDiffRow = AuditDiffIssue & {
  change: AuditDiffChange;
  note: string;
};

export type AuditDiff = {
  rows: AuditDiffRow[];
  counts: Record<AuditDiffChange, number>;
};

const CHANGE_ORDER: AuditDiffChange[] = ["new", "fixed", "persisting", "gap"];

export function auditUrlKey(url: string): string {
  try {
    const parsed = new URL(url);
    parsed.hash = "";
    parsed.hostname = parsed.hostname.replace(/^www\./i, "").toLowerCase();
    if (parsed.pathname.length > 1) parsed.pathname = parsed.pathname.replace(/\/+$/, "");
    const kept = new URLSearchParams();
    for (const [key, value] of parsed.searchParams) {
      const lower = key.toLowerCase();
      if (lower.startsWith("utm_") || TRACKING_PARAMS.has(lower)) continue;
      kept.append(key, value);
    }
    parsed.search = kept.toString();
    return parsed.toString();
  } catch {
    return url.trim();
  }
}

export function earlierRunStartedFirst(baselineStartedAt: Date, currentStartedAt: Date): boolean {
  return baselineStartedAt.getTime() < currentStartedAt.getTime();
}

/** Saved column when present, otherwise the checkpoint page list. Null means the record does not exist yet. */
export function resolveFetchedUrls(run: Pick<AuditRun, "fetchedUrls">, checkpoint: CrawlCheckpoint | null): string[] | null {
  if (run.fetchedUrls !== null) return run.fetchedUrls;
  if (checkpoint) return fetchedUrlsFromPages(checkpoint.pages);
  return null;
}

function issueKey(issue: AuditDiffIssue): string {
  return `${auditUrlKey(issue.url)}\n${issue.code}`;
}

function prefer(current: AuditDiffIssue | undefined, next: AuditDiffIssue): AuditDiffIssue {
  if (!current || next.priority > current.priority) return next;
  return current;
}

function indexIssues(issues: AuditDiffIssue[]): Map<string, AuditDiffIssue> {
  const map = new Map<string, AuditDiffIssue>();
  for (const issue of issues) map.set(issueKey(issue), prefer(map.get(issueKey(issue)), issue));
  return map;
}

function pageState(issues: AuditDiffIssue[], urlKey: string): "fetched" | "unfetched" | "absent" {
  const page = issues.filter((issue) => auditUrlKey(issue.url) === urlKey);
  if (page.length === 0) return "absent";
  if (page.some((issue) => UNFETCHED_AUDIT_CODES.has(issue.code))) return "unfetched";
  return "fetched";
}

function emptyCounts(): Record<AuditDiffChange, number> {
  return { new: 0, fixed: 0, persisting: 0, gap: 0 };
}

/**
 * Compare an older completed run (`baseline`) with a later completed run (`current`).
 * An issue that disappeared is fixed only when the later run fetched that page.
 * An unfetched page, or a page the later partial run did not reach, is a gap.
 */
export function compareAuditRuns(input: {
  baseline: { coverage: AuditCoverage; issues: AuditDiffIssue[] };
  current: { coverage: AuditCoverage; issues: AuditDiffIssue[]; fetchedUrls: string[] | null };
}): AuditDiff {
  const before = indexIssues(input.baseline.issues);
  const after = indexIssues(input.current.issues);
  const fetched = input.current.fetchedUrls === null ? null : new Set(input.current.fetchedUrls.map(auditUrlKey));
  const rows: AuditDiffRow[] = [];
  const counts = emptyCounts();

  for (const [key, issue] of before) {
    if (after.has(key)) {
      const current = after.get(key)!;
      rows.push({ ...current, change: "persisting", note: "" });
      counts.persisting += 1;
      continue;
    }
    const state = pageState(input.current.issues, auditUrlKey(issue.url));
    const fetchedPage = fetched?.has(auditUrlKey(issue.url)) ?? false;
    const gap = state === "unfetched" || !fetchedPage;
    const change: AuditDiffChange = gap ? "gap" : "fixed";
    rows.push({ ...issue, change, note: gap ? AUDIT_GAP_NOTE : "" });
    counts[change] += 1;
  }

  for (const [key, issue] of after) {
    if (before.has(key)) continue;
    rows.push({ ...issue, change: "new", note: "" });
    counts.new += 1;
  }

  rows.sort((a, b) => {
    const byChange = CHANGE_ORDER.indexOf(a.change) - CHANGE_ORDER.indexOf(b.change);
    if (byChange !== 0) return byChange;
    return a.url.localeCompare(b.url) || a.code.localeCompare(b.code);
  });
  return { rows, counts };
}

const ISSUE_HEADER = ["url", "code", "category", "severity", "priority", "status", "message", "evidence"];
const DIFF_HEADER = ["change", "url", "code", "category", "severity", "priority", "status", "message", "evidence", "note"];

function line(cells: string[]): string {
  return cells.map(csvCell).join(",");
}

export function auditIssuesCsv(issues: AuditDiffIssue[]): string {
  const ordered = [...issues].sort((a, b) => b.priority - a.priority || a.url.localeCompare(b.url) || a.code.localeCompare(b.code));
  const lines = [line(ISSUE_HEADER)];
  for (const issue of ordered) {
    lines.push(
      line([issue.url, issue.code, issue.category, issue.severity, String(issue.priority), issue.status, issue.message, issue.evidence]),
    );
  }
  return `${lines.join("\n")}\n`;
}

export function auditDiffCsv(diff: AuditDiff): string {
  const lines = [line(DIFF_HEADER)];
  for (const row of diff.rows) {
    lines.push(
      line([
        row.change,
        row.url,
        row.code,
        row.category,
        row.severity,
        String(row.priority),
        row.status,
        row.message,
        row.evidence,
        row.note,
      ]),
    );
  }
  return `${lines.join("\n")}\n`;
}

export function auditExportFilename(kind: "issues" | "diff", domain: string, when: Date): string {
  const day = when.toISOString().slice(0, 10);
  const host = domain.replace(/[^a-z0-9.-]+/gi, "-").replace(/^-+|-+$/g, "") || "site";
  return `audit-${kind}-${host}-${day}.csv`;
}

type CsvResult = { status: 404 | 400; body: { ok: false; error: string } } | { status: 200; filename: string; csv: string };

function issueOf(issue: StoredAuditIssue): AuditDiffIssue {
  return {
    url: issue.url,
    code: issue.code,
    category: issue.category,
    severity: issue.severity,
    message: issue.message,
    evidence: issue.evidence,
    status: issue.status,
    priority: issue.priority,
  };
}

async function completedRun(stores: Stores, projectId: string, runId: string): Promise<AuditRun | null> {
  const run = await stores.audits.getRun(projectId, runId);
  if (!run || run.status !== "completed") return null;
  return run;
}

export async function readAuditIssuesCsv(stores: Stores, projectId: string, runId: string, now = new Date()): Promise<CsvResult> {
  const project = await stores.projects.get(projectId);
  const run = await completedRun(stores, projectId, runId);
  if (!project || !run) return { status: 404, body: { ok: false, error: "Audit run not found." } };
  const issues = await stores.audits.listIssues(projectId, run.id);
  return {
    status: 200,
    filename: auditExportFilename("issues", project.primaryDomain, run.finishedAt ?? now),
    csv: auditIssuesCsv(issues.map(issueOf)),
  };
}

export async function readAuditDiffCsv(
  stores: Stores,
  projectId: string,
  baselineId: string,
  currentId: string,
  now = new Date(),
): Promise<CsvResult> {
  if (baselineId === currentId) return { status: 400, body: { ok: false, error: "Choose two different completed runs." } };
  const project = await stores.projects.get(projectId);
  const baseline = await completedRun(stores, projectId, baselineId);
  const current = await completedRun(stores, projectId, currentId);
  if (!project || !baseline || !current) return { status: 404, body: { ok: false, error: "Audit run not found." } };
  if (!earlierRunStartedFirst(baseline.startedAt, current.startedAt)) {
    return { status: 400, body: { ok: false, error: AUDIT_ORDER_ERROR } };
  }
  const [before, after, currentCheckpoint] = await Promise.all([
    stores.audits.listIssues(projectId, baseline.id),
    stores.audits.listIssues(projectId, current.id),
    stores.audits.getCheckpoint(projectId, current.id),
  ]);
  const diff = compareAuditRuns({
    baseline: { coverage: baseline.coverage, issues: before.map(issueOf) },
    current: { coverage: current.coverage, issues: after.map(issueOf), fetchedUrls: resolveFetchedUrls(current, currentCheckpoint) },
  });
  return {
    status: 200,
    filename: auditExportFilename("diff", project.primaryDomain, current.finishedAt ?? now),
    csv: auditDiffCsv(diff),
  };
}
