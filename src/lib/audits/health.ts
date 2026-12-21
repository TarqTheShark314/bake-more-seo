import type { AuditSeverity } from "@/lib/audits/types";

/**
 * Site Health for one complete crawl.
 *
 * Each rule with open issues takes points off 100 once, scaled by the square root of the share of
 * pages it affects. A note that repeats on every page costs its full weight, not one weight per page.
 * Pages that did not load lower the result directly, because a site that is down is not healthy.
 * Resolved and ignored issues cost nothing. A crawled site scores at least 1.
 */
export const SITE_HEALTH_FORMULA =
  "Site Health starts at 100. Each rule that finds a problem takes off up to 40 points for high, 6 for medium, and 1 for low, based on how many pages it affects. Pages that fail to load lower the score directly. Resolved and ignored issues cost nothing.";

const WEIGHT: Record<AuditSeverity, number> = { high: 40, medium: 6, low: 1 };

/** Shown for information. A missing Last-Modified header and a rate-limited fetch are not site problems. */
const UNSCORED = new Set(["ai_last_modified_missing", "fetch_rate_limited"]);
const UNREACHABLE = new Set(["http_status", "fetch_failed"]);

export function isScored(code: string): boolean {
  return !UNSCORED.has(code);
}

export type ScoredIssue = { code: string; severity: AuditSeverity; status: string };

/** Under this share of the page cap, the score stays visible and is marked low coverage. */
export const LOW_COVERAGE_SHARE = 0.1;

/** Older crawls stored "no AI crawler is blocked" as a low issue. That is a pass. */
export function isPassingCheck(issue: { code: string; severity: AuditSeverity }): boolean {
  return issue.code === "ai_crawler_blocked" && issue.severity === "low";
}

export function siteHealthScore(issues: ScoredIssue[], pagesCrawled: number): number {
  const pages = Number.isInteger(pagesCrawled) && pagesCrawled > 0 ? pagesCrawled : 1;
  const rules = new Map<string, { weight: number; count: number }>();
  let unreachable = 0;
  for (const issue of issues) {
    if (issue.status !== "open" || UNSCORED.has(issue.code) || isPassingCheck(issue)) continue;
    if (UNREACHABLE.has(issue.code)) unreachable += 1;
    const key = `${issue.code}|${issue.severity}`;
    const rule = rules.get(key) ?? { weight: WEIGHT[issue.severity] ?? 0, count: 0 };
    rule.count += 1;
    rules.set(key, rule);
  }
  if (rules.size === 0) return 100;
  let penalty = 0;
  for (const rule of rules.values()) penalty += rule.weight * Math.sqrt(Math.min(1, rule.count / pages));
  const loaded = 1 - Math.min(1, unreachable / pages);
  return Math.max(1, Math.min(99, Math.round(Math.max(0, 100 - penalty) * loaded)));
}

export function isLowCoverageCrawl(pagesCrawled: number, pageCap: number): boolean {
  if (!Number.isInteger(pagesCrawled) || pagesCrawled < 1) return false;
  if (!Number.isInteger(pageCap) || pageCap < 1) return false;
  return pagesCrawled / pageCap < LOW_COVERAGE_SHARE;
}

/** The audit-page score for a completed crawl. No crawled pages is unaudited. */
export function projectSiteHealth(input: { pagesCrawled: number; pageCap: number; issues: ScoredIssue[] } | null): { score: number; lowCoverage: boolean } | null {
  if (!input || !Number.isInteger(input.pagesCrawled) || input.pagesCrawled < 1) return null;
  // A crawl that could not read any page has nothing to score.
  if (input.issues.some((issue) => issue.code === "crawl_blocked" && issue.status === "open")) return null;
  return {
    score: siteHealthScore(input.issues, input.pagesCrawled),
    lowCoverage: isLowCoverageCrawl(input.pagesCrawled, input.pageCap),
  };
}

/** Crawls that can be scored, newest first when the input is. A partial pass has no findings yet, so it would read as 100. */
export function completeRuns<T extends { status: string; coverage: string }>(runs: readonly T[]): T[] {
  return runs.filter((run) => run.status === "completed" && run.coverage === "complete");
}

/** The run whose findings a page should show: the newest complete crawl, or the newest saved pass when none is complete. */
export function latestReadableRun<T extends { status: string; coverage: string }>(runs: readonly T[]): T | null {
  return completeRuns(runs)[0] ?? runs.find((run) => run.status === "completed") ?? null;
}
