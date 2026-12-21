import { AUDIT_CONTINUATION_MAX_AGE_MS, AUDIT_FUNCTION_MAX_DURATION_SECONDS } from "@/lib/audits/constants";
import type { CrawlCheckpoint, CrawlLease } from "@/lib/audits/checkpoint";
import { auditProgressLine } from "@/lib/audits/progress";
import type { AuditMode, AuditRun } from "@/lib/audits/types";

export function staleAuditRunMessage(limitMs: number): string {
  return `This run was still marked running ${Math.round(limitMs / 1000)}s after it started. The function limit is ${AUDIT_FUNCTION_MAX_DURATION_SECONDS}s, so it was closed as failed.`;
}

export type AuditClaimResult =
  | { outcome: "busy"; run: AuditRun }
  | {
      outcome: "ready";
      run: AuditRun;
      prior: { run: AuditRun; checkpoint: CrawlCheckpoint } | null;
      resumedSameRun: boolean;
    };

export type AuditClaimInput = {
  projectId: string;
  mode: AuditMode;
  pageCap: number;
  domain: string;
  now: Date;
  leaseMs: number;
  token: string;
  /** Runs inside the lock, before a new row is inserted. Throw to refuse the start. */
  beforeCreate?: () => void;
};

export type AuditClaimDecision =
  | { type: "busy"; run: AuditRun }
  | {
      type: "resume";
      run: AuditRun;
      checkpoint: CrawlCheckpoint;
      pagesCrawled: number;
      error: string;
    }
  | {
      type: "create";
      fail: AuditRun | null;
      passIndex: number;
      continuesFrom: string | null;
      seed: CrawlCheckpoint | null;
      prior: { run: AuditRun; checkpoint: CrawlCheckpoint } | null;
      pagesCrawled: number;
      error: string | null;
    };

export function decideAuditClaim(input: {
  now: Date;
  leaseMs: number;
  mode: AuditMode;
  pageCap: number;
  domain: string;
  token: string;
  latest: AuditRun | null;
  latestCheckpoint: CrawlCheckpoint | null;
  latestCompleted: AuditRun | null;
  completedCheckpoint: CrawlCheckpoint | null;
}): AuditClaimDecision {
  const lease = leaseFor(input.now, input.leaseMs, input.token);
  const running = input.latest?.status === "running" ? input.latest : null;
  if (running && leaseOpen(running, input.latestCheckpoint, input.now, input.leaseMs)) {
    return { type: "busy", run: running };
  }
  if (running && usableCheckpoint(input.latestCheckpoint, input.domain, input.pageCap, running.mode, input.mode)) {
    const checkpoint = stampLease(input.latestCheckpoint, lease, input.latestCheckpoint.pass);
    return {
      type: "resume",
      run: running,
      checkpoint,
      pagesCrawled: checkpoint.pages.length,
      error: auditProgressLine(checkpoint.pages.length, running.pageCap),
    };
  }
  const continuation = continuationOf(input);
  const seed = continuation ? stampLease(continuation.checkpoint, lease, continuation.run.passIndex + 1) : null;
  return {
    type: "create",
    fail: running,
    passIndex: continuation ? continuation.run.passIndex + 1 : 1,
    continuesFrom: continuation?.run.id ?? null,
    seed,
    prior: continuation,
    pagesCrawled: seed?.pages.length ?? 0,
    error: seed ? auditProgressLine(seed.pages.length, input.pageCap) : null,
  };
}

function continuationOf(input: {
  now: Date;
  mode: AuditMode;
  pageCap: number;
  domain: string;
  latestCompleted: AuditRun | null;
  completedCheckpoint: CrawlCheckpoint | null;
}): { run: AuditRun; checkpoint: CrawlCheckpoint } | null {
  const latest = input.latestCompleted;
  const checkpoint = input.completedCheckpoint;
  if (!latest || latest.coverage !== "partial" || latest.mode !== input.mode || latest.pageCap !== input.pageCap) return null;
  if (!latest.finishedAt || input.now.getTime() - latest.finishedAt.getTime() > AUDIT_CONTINUATION_MAX_AGE_MS) return null;
  if (!usableCheckpoint(checkpoint, input.domain, input.pageCap, latest.mode, input.mode)) return null;
  return { run: latest, checkpoint };
}

function usableCheckpoint(
  checkpoint: CrawlCheckpoint | null,
  domain: string,
  pageCap: number,
  runMode: AuditMode,
  requestedMode: AuditMode,
): checkpoint is CrawlCheckpoint {
  if (!checkpoint || checkpoint.domain !== domain || checkpoint.targetCap !== pageCap) return false;
  return runMode === requestedMode;
}

function leaseOpen(run: AuditRun, checkpoint: CrawlCheckpoint | null, now: Date, leaseMs: number): boolean {
  if (now.getTime() - run.startedAt.getTime() < leaseMs) return true;
  const exp = checkpoint?.lease?.expiresAt;
  if (!exp) return false;
  const at = Date.parse(exp);
  return Number.isFinite(at) && at > now.getTime();
}

function leaseFor(now: Date, leaseMs: number, token: string): CrawlLease {
  return { token, expiresAt: new Date(now.getTime() + leaseMs).toISOString() };
}

function stampLease(checkpoint: CrawlCheckpoint, lease: CrawlLease, pass: number): CrawlCheckpoint {
  const copy = structuredClone(checkpoint);
  copy.pass = pass;
  copy.lease = lease;
  return copy;
}
