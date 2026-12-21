import type { AeoSurfaceRun } from "@/lib/store/types";

type Kind = AeoSurfaceRun["kind"];

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
}

function isPrompt(value: unknown): value is { prompt: string; answer: string } {
  if (!value || typeof value !== "object") return false;
  const row = value as { prompt?: unknown; answer?: unknown };
  return typeof row.prompt === "string" && typeof row.answer === "string";
}

function answerRank(answer: string): number {
  if (answer === "present" || answer === "none") return 3;
  if (answer === "error") return 2;
  if (answer === "not_checked") return 1;
  return 0;
}

function newest(runs: AeoSurfaceRun[]): AeoSurfaceRun {
  return [...runs].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0]!;
}

function mergeAiMode(runs: AeoSurfaceRun[]): AeoSurfaceRun {
  const prompts = new Map<string, { prompt: string; answer: string }>();
  for (const run of runs) {
    const summary = asRecord(run.summary);
    const listed = Array.isArray(summary.prompts) ? summary.prompts : [];
    const single = isPrompt(summary.result) ? [summary.result] : [];
    for (const item of [...listed, ...single]) {
      if (!isPrompt(item)) continue;
      const key = item.prompt.trim().toLowerCase();
      const current = prompts.get(key);
      if (!current || answerRank(item.answer) > answerRank(current.answer)) prompts.set(key, item);
    }
  }
  const shell = newest(runs);
  if (prompts.size === 0) return shell;
  const merged = [...prompts.values()];
  const measured = merged.filter((row) => row.answer === "present" || row.answer === "none").length;
  const status = measured === 0 ? shell.status : measured === merged.length ? "ok" : "partial";
  return {
    ...shell,
    status,
    error: measured > 0 ? null : shell.error,
    summary: { ...asRecord(shell.summary), engine: "google_ai_mode", separateFrom: "google_aio", prompts: merged },
  };
}

function hasDetail(run: AeoSurfaceRun): boolean {
  const summary = asRecord(run.summary);
  if (Array.isArray(summary.platforms) && summary.platforms.length > 0) return true;
  if (Array.isArray(summary.rows) && summary.rows.length > 0) return true;
  if (Array.isArray(summary.prompts) && summary.prompts.some((item) => isPrompt(item) && answerRank(item.answer) >= 2)) return true;
  return false;
}

function isClaimLedger(run: AeoSurfaceRun): boolean {
  return asRecord(run.summary).claimLedger === true;
}

/** One card per surface kind for this month. A later thin row does not hide an answer saved earlier. */
export function mergeSurfaceRuns(runs: AeoSurfaceRun[], monthStart?: Date): Map<Kind, AeoSurfaceRun> {
  const byKind = new Map<Kind, AeoSurfaceRun[]>();
  for (const run of runs) {
    if (run.kind === "prompt_research" || isClaimLedger(run)) continue;
    if (monthStart && run.createdAt.getTime() < monthStart.getTime()) continue;
    const list = byKind.get(run.kind) ?? [];
    list.push(run);
    byKind.set(run.kind, list);
  }
  const merged = new Map<Kind, AeoSurfaceRun>();
  for (const [kind, rows] of byKind) {
    if (kind === "ai_mode") {
      merged.set(kind, mergeAiMode(rows));
      continue;
    }
    const detailed = rows.filter(hasDetail);
    merged.set(kind, newest(detailed.length > 0 ? detailed : rows));
  }
  return merged;
}
