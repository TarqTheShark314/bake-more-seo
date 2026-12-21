import { AUDIT_CONTINUATION_MAX_AGE_MS, AUDIT_CONTINUATION_SWEEP_PASSES } from "@/lib/audits/constants";
import type { AuditRun } from "@/lib/audits/types";

export function auditProgressLine(pagesCrawled: number, pageCap: number): string {
  return `Crawled ${pagesCrawled} of up to ${pageCap} pages.`;
}

export function auditCoverageCopy(
  run: {
    status: string;
    coverage?: AuditRun["coverage"];
    passIndex?: number;
    pagesCrawled: number;
    pageCap: number;
  },
  rateLimited = 0,
): string {
  const coverage = run.coverage ?? "complete";
  const passIndex = run.passIndex ?? 1;
  const skipped = rateLimited > 0 ? ` · ${rateLimited} not fetched after retries (HTTP 429 or 503), not audited` : "";
  if (run.status === "completed" && coverage === "partial") {
    return `Partial · pass ${passIndex} · ${run.pagesCrawled}/${run.pageCap} pages · another pass will continue this crawl${skipped}`;
  }
  if (run.status === "completed") {
    const passes = passIndex > 1 ? ` · ${passIndex} passes` : "";
    const word = rateLimited > 0 ? "Finished with gaps" : "Complete";
    return `${word} · ${run.pagesCrawled}/${run.pageCap} pages${passes}${skipped}`;
  }
  if (run.status === "running") return auditProgressLine(run.pagesCrawled, run.pageCap);
  return `${run.pagesCrawled}/${run.pageCap} pages${skipped}`;
}

export function auditPagesNote(
  run: Pick<AuditRun, "status" | "coverage" | "pagesCrawled" | "pageCap" | "mode">,
  rateLimited = 0,
): string {
  const skipped = rateLimited > 0 ? ` · ${rateLimited} not fetched after retries` : "";
  if (run.status === "completed" && run.coverage === "partial") {
    return `${run.pagesCrawled}/${run.pageCap} pages · partial · another pass will continue${skipped}`;
  }
  if (run.status === "completed" && rateLimited > 0) {
    return `${run.pagesCrawled}/${run.pageCap} pages · finished with gaps${skipped} · ${run.mode}`;
  }
  return `${run.pagesCrawled} pages · ${run.mode}${skipped}`;
}

/** True while n8n should call this project again inside the same sweep. */
export function auditNeedsAnotherPass(run: { status: string; coverage?: AuditRun["coverage"]; passIndex?: number }): boolean {
  return run.status === "completed" && run.coverage === "partial" && (run.passIndex ?? 1) < AUDIT_CONTINUATION_SWEEP_PASSES;
}

/**
 * Consecutive chunks that add no pages before the page stops polling and shows
 * "Audit paused, no progress". One stalled chunk is enough.
 */
export const AUDIT_NO_PROGRESS_CHUNKS = 1;

export type VisibleContinuation = {
  /** POST may run the next chunk of this same crawl. */
  crawl: boolean;
  /** The open page may poll. Running chunks poll for progress only. */
  poll: boolean;
  paused: boolean;
  reason: "running" | "resume" | "continue" | "no_checkpoint" | "stale" | "cap" | "mode" | "no_progress" | "paused" | "idle" | "complete";
};

/**
 * Whether an open audit page may start the next chunk.
 * A fresh crawl is never started here. The checkpoint must belong to this run,
 * match the domain, mode, and page cap, and be inside the 30-day resume window.
 * The previous chunk must have increased the page count. After AUDIT_NO_PROGRESS_CHUNKS
 * stalled chunks, the page stops and shows the paused state.
 */
export function describeVisibleContinuation(input: {
  run: {
    id: string;
    status: string;
    coverage?: AuditRun["coverage"];
    pagesCrawled: number;
    pageCap: number;
    mode?: string;
    finishedAt?: Date | string | null;
  } | null;
  checkpoint: { domain: string; targetCap: number } | null;
  /** Run id the checkpoint was loaded for. A checkpoint from another run does not count. */
  checkpointRunId: string | null;
  domain: string;
  mode: string;
  projectPageCap: number;
  now: Date;
  /** Pages saved by the run this one continued. Zero when this is the first chunk. */
  previousPages: number | null;
  noProgressStreak: number;
  leaseOpen: boolean;
}): VisibleContinuation {
  const idle = (reason: VisibleContinuation["reason"]): VisibleContinuation => ({ crawl: false, poll: false, paused: false, reason });
  const run = input.run;
  if (!run) return idle("idle");
  if (run.status === "running") {
    if (input.leaseOpen) return { crawl: false, poll: true, paused: false, reason: "running" };
    if (usableCheckpoint(input, run)) return { crawl: true, poll: true, paused: false, reason: "resume" };
    return idle("no_checkpoint");
  }
  if (run.status !== "completed" || run.coverage !== "partial") return idle(run.status === "completed" ? "complete" : "idle");
  if (run.pagesCrawled >= run.pageCap) return idle("complete");
  const usable = usableCheckpoint(input, run);
  if (!usable) return idle(checkpointProblem(input, run));
  const stalled = input.previousPages === null || run.pagesCrawled <= input.previousPages;
  if (stalled || input.noProgressStreak >= AUDIT_NO_PROGRESS_CHUNKS) {
    const paused = input.noProgressStreak >= AUDIT_NO_PROGRESS_CHUNKS;
    return { crawl: false, poll: false, paused, reason: paused ? "paused" : "no_progress" };
  }
  return { crawl: true, poll: true, paused: false, reason: "continue" };
}

/** How many trailing chunks, including this one, failed to add a page. */
export function continuationNoProgressStreak(
  latest: { id: string; pagesCrawled: number; continuesFrom?: string | null },
  runs: ReadonlyArray<{ id: string; pagesCrawled: number; continuesFrom?: string | null }>,
): number {
  const byId = new Map(runs.map((run) => [run.id, run]));
  let streak = 0;
  let current: { id: string; pagesCrawled: number; continuesFrom?: string | null } | undefined = latest;
  const seen = new Set<string>();
  while (current && !seen.has(current.id)) {
    seen.add(current.id);
    const previous: { id: string; pagesCrawled: number; continuesFrom?: string | null } | undefined = current.continuesFrom
      ? byId.get(current.continuesFrom)
      : undefined;
    const previousPages = current.continuesFrom ? (previous?.pagesCrawled ?? null) : 0;
    if (previousPages === null || current.pagesCrawled > previousPages) break;
    streak += 1;
    current = previous;
    if (streak > runs.length) break;
  }
  return streak;
}

function usableCheckpoint(
  input: { checkpoint: { domain: string; targetCap: number } | null; checkpointRunId: string | null; domain: string; mode: string; projectPageCap: number; now: Date },
  run: { id: string; pageCap: number; mode?: string; finishedAt?: Date | string | null; status: string },
): boolean {
  return checkpointProblem(input, run) === "continue";
}

function checkpointProblem(
  input: { checkpoint: { domain: string; targetCap: number } | null; checkpointRunId: string | null; domain: string; mode: string; projectPageCap: number; now: Date },
  run: { id: string; pageCap: number; mode?: string; finishedAt?: Date | string | null; status: string },
): "continue" | "no_checkpoint" | "cap" | "mode" | "stale" {
  if (!input.checkpoint || input.checkpointRunId !== run.id) return "no_checkpoint";
  if (input.checkpoint.domain !== input.domain || input.checkpoint.targetCap !== run.pageCap || run.pageCap !== input.projectPageCap) return "cap";
  if ((run.mode ?? input.mode) !== input.mode) return "mode";
  if (run.status === "completed") {
    const finished = run.finishedAt ? new Date(run.finishedAt).getTime() : Number.NaN;
    if (!Number.isFinite(finished) || input.now.getTime() - finished > AUDIT_CONTINUATION_MAX_AGE_MS) return "stale";
  }
  return "continue";
}

export function auditChunkShouldContinue(
  run: { status: string; coverage?: AuditRun["coverage"]; pagesCrawled: number; pageCap: number },
  baselinePages: number,
): boolean {
  if (run.status !== "completed" || run.coverage !== "partial") return false;
  if (run.pagesCrawled >= run.pageCap) return false;
  if (run.pagesCrawled <= baselinePages) return false;
  return true;
}
