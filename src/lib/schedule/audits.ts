import { DAY_MS } from "@/lib/cache/ttl";
import { AUDIT_FUNCTION_MAX_DURATION_SECONDS } from "@/lib/audits/constants";
import type { PageFetcher } from "@/lib/audits/fetch";
import type { JsRenderer } from "@/lib/audits/playwright";
import { auditNeedsAnotherPass } from "@/lib/audits/progress";
import { runSiteAudit, settleStaleAuditRun } from "@/lib/audits/run";
import { AuditError, type AuditCoverage, type AuditRun, type AuditSeverity, type StoredAuditIssue } from "@/lib/audits/types";
import { AUDIT_SCHEDULE_INTERVAL_DAYS } from "@/lib/schedule/profile";
import type { Project, Stores } from "@/lib/store/types";

export type IssueCounts = {
  total: number;
  bySeverity: Record<AuditSeverity, number>;
  byStatus: { open: number; resolved: number; ignored: number };
  rateLimited: number;
};

export function countIssues(issues: StoredAuditIssue[]): IssueCounts {
  const counts: IssueCounts = {
    total: issues.length,
    bySeverity: { high: 0, medium: 0, low: 0 },
    byStatus: { open: 0, resolved: 0, ignored: 0 },
    rateLimited: 0,
  };
  for (const issue of issues) {
    counts.bySeverity[issue.severity] += 1;
    counts.byStatus[issue.status] += 1;
    if (issue.code === "fetch_rate_limited") counts.rateLimited += 1;
  }
  return counts;
}

export type ScheduledAuditResult = {
  projectId: string;
  name: string;
  primaryDomain: string;
  status: "ran" | "skipped" | "failed";
  mode: string | null;
  pagesCrawled: number;
  pageCap: number | null;
  coverage: AuditCoverage | null;
  passIndex: number | null;
  /** True when this project should be requested again before the sweep moves on. */
  needsAnotherPass: boolean;
  issueCount: number;
  counts: IssueCounts;
  error: string | null;
  durationMs: number;
};

export async function runScheduledAudit(input: {
  project: Project;
  stores: Stores;
  env: NodeJS.ProcessEnv;
  now?: Date;
  force?: boolean;
  intervalMs?: number;
  /** Remaining time until the platform kill. Live crawls plan to finish before the save buffer. */
  budgetMs?: number;
  fetcher?: PageFetcher;
  renderer?: JsRenderer;
  clock?: () => number;
  chunkPageLimit?: number;
}): Promise<ScheduledAuditResult> {
  const now = input.now ?? new Date();
  const intervalMs = input.intervalMs ?? AUDIT_SCHEDULE_INTERVAL_DAYS * DAY_MS;
  const started = Date.now();
  await settleStaleAuditRun(input.stores, input.project.id, now);
  const base = {
    projectId: input.project.id,
    name: input.project.name,
    primaryDomain: input.project.primaryDomain,
    mode: null as string | null,
    pagesCrawled: 0,
    pageCap: null as number | null,
    coverage: null as AuditCoverage | null,
    passIndex: null as number | null,
    needsAnotherPass: false,
    issueCount: 0,
    counts: countIssues([]),
    error: null as string | null,
    durationMs: 0,
  };

  if (input.force !== true) {
    const latest = await input.stores.audits.latestCompleted(input.project.id);
    const resumable = latest?.coverage === "partial";
    if (!resumable && latest?.finishedAt && now.getTime() - latest.finishedAt.getTime() < intervalMs) {
      const issues = await input.stores.audits.listIssues(input.project.id, latest.id);
      const counts = countIssues(issues);
      return {
        ...base,
        status: "skipped",
        mode: latest.mode,
        pagesCrawled: latest.pagesCrawled,
        pageCap: latest.pageCap,
        coverage: latest.coverage,
        passIndex: latest.passIndex,
        needsAnotherPass: false,
        issueCount: counts.total,
        counts,
        durationMs: Date.now() - started,
      };
    }
  }

  try {
    const result = await runSiteAudit({
      project: input.project,
      stores: input.stores,
      env: input.env,
      now,
      pageCap: input.project.crawlPageCap,
      budgetMs: input.budgetMs,
      fetcher: input.fetcher,
      renderer: input.renderer,
      clock: input.clock,
      chunkPageLimit: input.chunkPageLimit,
    });
    const counts = countIssues(result.issues);
    return {
      ...base,
      status: "ran",
      mode: result.mode,
      pagesCrawled: result.run.pagesCrawled,
      pageCap: result.run.pageCap,
      coverage: result.run.coverage,
      passIndex: result.run.passIndex,
      needsAnotherPass: auditNeedsAnotherPass(result.run),
      issueCount: counts.total,
      counts,
      error: result.run.error,
      durationMs: Date.now() - started,
    };
  } catch (error) {
    if (error instanceof AuditError && /already running/i.test(error.message)) {
      const latest = await input.stores.audits.latestRun(input.project.id);
      return {
        ...base,
        status: "skipped",
        mode: latest?.mode ?? null,
        pagesCrawled: latest?.pagesCrawled ?? 0,
        pageCap: latest?.pageCap ?? null,
        coverage: latest?.status === "completed" ? latest.coverage : null,
        passIndex: latest?.passIndex ?? null,
        needsAnotherPass: false,
        error: error.message,
        durationMs: Date.now() - started,
      };
    }
    return {
      ...base,
      status: "failed",
      error: error instanceof Error ? error.message : "Audit failed.",
      durationMs: Date.now() - started,
    };
  }
}

const EMPTY_COUNTS: IssueCounts = {
  rateLimited: 0,
  total: 0,
  bySeverity: { high: 0, medium: 0, low: 0 },
  byStatus: { open: 0, resolved: 0, ignored: 0 },
};

/**
 * Reports whether the latest run is a saved partial that the next audit call will continue.
 * Does not crawl. A running or failed latest row does not count, and a partial without a
 * checkpoint does not count, because the next call would not resume it.
 */
export async function probeScheduledAudits(input: { projects: Project[]; stores: Stores }): Promise<{
  projects: ScheduledAuditResult[];
  needsAnotherPass: boolean;
}> {
  const projects: ScheduledAuditResult[] = [];
  for (const project of input.projects) {
    const latest = await input.stores.audits.latestRun(project.id);
    const checkpoint = latest ? await input.stores.audits.getCheckpoint(project.id, latest.id) : null;
    const needsAnotherPass = canContinuePartial(latest, checkpoint !== null);
    projects.push({
      projectId: project.id,
      name: project.name,
      primaryDomain: project.primaryDomain,
      status: needsAnotherPass ? "ran" : "skipped",
      mode: latest?.mode ?? null,
      pagesCrawled: latest?.pagesCrawled ?? 0,
      pageCap: latest?.pageCap ?? null,
      coverage: latest?.status === "completed" ? latest.coverage : null,
      passIndex: latest?.passIndex ?? null,
      needsAnotherPass,
      issueCount: latest?.issueCount ?? 0,
      counts: EMPTY_COUNTS,
      error: latest?.status === "running" ? "An audit is still marked running." : (latest?.error ?? null),
      durationMs: 0,
    });
  }
  return { projects, needsAnotherPass: projects.some((item) => item.needsAnotherPass) };
}

function canContinuePartial(latest: AuditRun | null, hasCheckpoint: boolean): boolean {
  if (!latest || latest.status !== "completed" || latest.coverage !== "partial" || !hasCheckpoint) return false;
  return auditNeedsAnotherPass(latest);
}

export async function runScheduledAuditBatch(input: {
  projects: Project[];
  stores: Stores;
  env: NodeJS.ProcessEnv;
  now?: Date;
  force?: boolean;
}): Promise<{
  projects: ScheduledAuditResult[];
  ran: number;
  skipped: number;
  failed: number;
  needsAnotherPass: boolean;
  issueCount: number;
  durationMs: number;
}> {
  const started = Date.now();
  const limitMs = AUDIT_FUNCTION_MAX_DURATION_SECONDS * 1000;
  const projects: ScheduledAuditResult[] = [];
  // Serial on purpose. A second project only gets the time left in this request.
  // n8n must keep limit 1 and batch size 1: parallel live audits on one instance both hit the platform kill.
  for (const project of input.projects) {
    projects.push(
      await runScheduledAudit({
        project,
        stores: input.stores,
        env: input.env,
        now: input.now,
        force: input.force,
        budgetMs: Math.max(0, limitMs - (Date.now() - started)),
      }),
    );
  }
  return {
    projects,
    ran: projects.filter((item) => item.status === "ran").length,
    skipped: projects.filter((item) => item.status === "skipped").length,
    failed: projects.filter((item) => item.status === "failed").length,
    needsAnotherPass: projects.some((item) => item.needsAnotherPass),
    issueCount: projects.reduce((sum, item) => sum + item.issueCount, 0),
    durationMs: Date.now() - started,
  };
}
