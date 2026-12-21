import { auditChunkLeaseMs } from "@/lib/audits/constants";
import type { CrawlCheckpoint } from "@/lib/audits/checkpoint";
import { auditChunkShouldContinue, auditProgressLine, continuationNoProgressStreak, describeVisibleContinuation, type VisibleContinuation } from "@/lib/audits/progress";
import type { PageFetcher } from "@/lib/audits/fetch";
import type { JsRenderer } from "@/lib/audits/playwright";
import { resolveAuditMode } from "@/lib/audits/mode";
import type { AuditRun } from "@/lib/audits/types";
import { runScheduledAudit, type ScheduledAuditResult } from "@/lib/schedule/audits";
import { authorizeSchedule } from "@/lib/schedule/auth";
import { parseScheduleBody } from "@/lib/schedule/batch";
import type { Project, Stores } from "@/lib/store/types";

export type AuditChunkOutcome = ScheduledAuditResult & {
  crawled: boolean;
  paused: boolean;
  reason: VisibleContinuation["reason"];
};

/**
 * Decides whether a page view or a self-call may keep going.
 * Does not crawl and does not insert a run.
 */
export async function assessVisibleContinuation(input: {
  project: Project;
  stores: Stores;
  env: NodeJS.ProcessEnv;
  now?: Date;
}): Promise<{ run: AuditRun | null; decision: VisibleContinuation }> {
  const now = input.now ?? new Date();
  const latest = await input.stores.audits.latestRun(input.project.id);
  if (!latest) return { run: null, decision: { crawl: false, poll: false, paused: false, reason: "idle" } };
  const checkpoint = await input.stores.audits.getCheckpoint(input.project.id, latest.id);
  const runs = await input.stores.audits.listRuns(input.project.id, 20);
  let previousPages: number | null = latest.continuesFrom ? null : 0;
  if (latest.continuesFrom) {
    const prior = runs.find((run) => run.id === latest.continuesFrom) ?? (await input.stores.audits.getRun(input.project.id, latest.continuesFrom));
    previousPages = prior ? prior.pagesCrawled : null;
    if (prior && !runs.some((run) => run.id === prior.id)) runs.push(prior);
  }
  const decision = describeVisibleContinuation({
    run: latest,
    checkpoint: checkpoint ? { domain: checkpoint.domain, targetCap: checkpoint.targetCap } : null,
    checkpointRunId: checkpoint ? latest.id : null,
    domain: input.project.primaryDomain,
    mode: resolveAuditMode(input.env, input.project.primaryDomain),
    projectPageCap: input.project.crawlPageCap,
    now,
    previousPages,
    noProgressStreak: continuationNoProgressStreak(latest, runs),
    leaseOpen: leaseIsOpen(latest, checkpoint, now),
  });
  return { run: latest, decision };
}

export async function performAuditChunk(input: {
  project: Project;
  stores: Stores;
  env: NodeJS.ProcessEnv;
  origin: string | null;
  fetchImpl?: typeof fetch;
  now?: Date;
  fetcher?: PageFetcher;
  renderer?: JsRenderer;
  clock?: () => number;
  chunkPageLimit?: number;
  /** When false, do not ask the next invocation to run. */
  dispatch?: boolean;
}): Promise<AuditChunkOutcome> {
  const assessed = await assessVisibleContinuation(input);
  if (!assessed.decision.crawl) return skippedChunk(input.project, assessed.run, assessed.decision);
  const baseline = assessed.run?.pagesCrawled ?? 0;
  const result = await runScheduledAudit({
    project: input.project,
    stores: input.stores,
    env: input.env,
    now: input.now,
    fetcher: input.fetcher,
    renderer: input.renderer,
    clock: input.clock,
    chunkPageLimit: input.chunkPageLimit,
  });
  if (
    input.dispatch !== false &&
    result.status === "ran" &&
    auditChunkShouldContinue(
      { status: "completed", coverage: result.coverage ?? undefined, pagesCrawled: result.pagesCrawled, pageCap: result.pageCap ?? input.project.crawlPageCap },
      baseline,
    )
  ) {
    await dispatchAuditContinuation({
      env: input.env,
      origin: input.origin,
      projectId: input.project.id,
      fetchImpl: input.fetchImpl,
    });
  }
  return { ...result, crawled: true, paused: false, reason: assessed.decision.reason };
}

function skippedChunk(project: Project, run: AuditRun | null, decision: VisibleContinuation): AuditChunkOutcome {
  return {
    projectId: project.id,
    name: project.name,
    primaryDomain: project.primaryDomain,
    status: "skipped",
    mode: run?.mode ?? null,
    pagesCrawled: run?.pagesCrawled ?? 0,
    pageCap: run?.pageCap ?? project.crawlPageCap,
    coverage: run?.status === "completed" ? run.coverage : null,
    passIndex: run?.passIndex ?? null,
    needsAnotherPass: false,
    issueCount: run?.issueCount ?? 0,
    counts: { total: 0, bySeverity: { high: 0, medium: 0, low: 0 }, byStatus: { open: 0, resolved: 0, ignored: 0 }, rateLimited: 0 },
    error: null,
    durationMs: 0,
    crawled: false,
    paused: decision.paused,
    reason: decision.reason,
  };
}

function leaseIsOpen(run: AuditRun, checkpoint: CrawlCheckpoint | null, now: Date): boolean {
  if (now.getTime() - run.startedAt.getTime() < auditChunkLeaseMs()) return true;
  const exp = checkpoint?.lease?.expiresAt;
  if (!exp) return false;
  const at = Date.parse(exp);
  return Number.isFinite(at) && at > now.getTime();
}

/** How long the self-call waits for the 202. The continue route returns before it crawls. */
export const AUDIT_CONTINUATION_DISPATCH_TIMEOUT_MS = 10_000;

/**
 * Origin for the authenticated self-call. Never the incoming Host header.
 * AUTH_URL is the canonical host. A per-deployment VERCEL_URL can sit behind
 * Deployment Protection and answer 401, which would stop the chain after one chunk.
 * VERCEL_URL is only the fallback when AUTH_URL is missing or not a URL.
 */
export function auditContinuationOrigin(env: NodeJS.ProcessEnv): string | null {
  const auth = env.AUTH_URL?.trim() ?? "";
  if (auth) {
    try {
      return new URL(auth).origin;
    } catch {
      // Fall through to the deployment host.
    }
  }
  const vercel = env.VERCEL_URL?.trim() ?? "";
  if (!vercel) return null;
  const host = vercel.replace(/^https?:\/\//, "").replace(/\/$/, "");
  return host ? `https://${host}` : null;
}

/** Fire-and-forget POST. The continue route returns before it crawls, so this call does not nest a chunk inside the caller. */
export async function dispatchAuditContinuation(input: {
  env: NodeJS.ProcessEnv;
  origin: string | null;
  projectId: string;
  fetchImpl?: typeof fetch;
}): Promise<"dispatched" | "skipped"> {
  const secret = input.env.SCHEDULE_SECRET?.trim() ?? "";
  const origin = input.origin?.replace(/\/$/, "") ?? "";
  if (!secret || !origin) return "skipped";
  try {
    const response = await (input.fetchImpl ?? fetch)(`${origin}/api/schedule/audits/continue`, {
      method: "POST",
      redirect: "manual",
      signal: AbortSignal.timeout(AUDIT_CONTINUATION_DISPATCH_TIMEOUT_MS),
      headers: {
        authorization: `Bearer ${secret}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ projectId: input.projectId }),
    });
    if (response.ok) return "dispatched";
    // Status only. The bearer secret and the response body stay out of the log.
    console.error(`Audit continuation was not accepted (${response.status}).`);
    return "skipped";
  } catch (error) {
    const name = error instanceof Error ? error.name : "";
    console.error(name === "TimeoutError" || name === "AbortError" ? "Audit continuation timed out." : "Audit continuation request failed.");
    return "skipped";
  }
}

export async function handleAuditContinue(input: {
  env: NodeJS.ProcessEnv;
  authorization: string | null;
  body: unknown;
  stores: Stores;
  origin: string | null;
  fetchImpl?: typeof fetch;
  now?: Date;
}): Promise<{ status: number; body: Record<string, unknown>; followUp: (() => Promise<void>) | null }> {
  const auth = authorizeSchedule(input.env, input.authorization);
  if (!auth.ok) return { status: auth.status, body: { ok: false, error: auth.message }, followUp: null };
  const parsed = parseScheduleBody(input.body);
  if (!parsed.ok) return { status: 400, body: { ok: false, error: parsed.message }, followUp: null };
  if (!parsed.value.projectId) return { status: 400, body: { ok: false, error: "projectId must be a project UUID." }, followUp: null };
  const project = await input.stores.projects.get(parsed.value.projectId);
  if (!project) return { status: 404, body: { ok: false, error: "Project not found." }, followUp: null };
  const latest = await input.stores.audits.latestRun(project.id);
  return {
    status: 202,
    body: {
      ok: true,
      accepted: true,
      status: latest?.status ?? "idle",
      pagesCrawled: latest?.pagesCrawled ?? 0,
      pageCap: latest?.pageCap ?? project.crawlPageCap,
      coverage: latest?.coverage ?? null,
      progress: auditProgressLine(latest?.pagesCrawled ?? 0, latest?.pageCap ?? project.crawlPageCap),
    },
    followUp: async () => {
      await performAuditChunk({
        project,
        stores: input.stores,
        env: input.env,
        origin: input.origin,
        fetchImpl: input.fetchImpl,
        now: input.now,
      });
    },
  };
}
