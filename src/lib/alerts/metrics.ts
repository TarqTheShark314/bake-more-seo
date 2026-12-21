import { projectSiteHealth, type ScoredIssue } from "@/lib/audits/health";
import type { DomainHistoryRow } from "@/lib/dataforseo/types";

/** Same score as the audit page. No crawled pages stays unknown so an alert is not a zero. */
export function siteHealthScore(input: { pagesCrawled: number; pageCap?: number; coverage?: string; issues: ScoredIssue[] } | null): number | null {
  return projectSiteHealth(input ? { pagesCrawled: input.pagesCrawled, pageCap: input.pageCap ?? input.pagesCrawled, issues: input.issues } : null)?.score ?? null;
}

export function latestTraffic(rows: DomainHistoryRow[]): { current: number | null; previous: number | null } {
  const ordered = [...rows].sort((a, b) => a.year - b.year || a.month - b.month);
  const latest = ordered[ordered.length - 1];
  const prior = ordered[ordered.length - 2];
  if (!latest) return { current: null, previous: null };
  return { current: latest.organicEtv, previous: prior ? prior.organicEtv : null };
}
