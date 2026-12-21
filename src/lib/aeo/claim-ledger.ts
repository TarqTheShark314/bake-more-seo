export const STALE_CLAIM_NOTE = "A previous attempt may have been billed. This prompt was not bought again.";
export const BOUGHT_UNSAVED = "This prompt may have been bought but its answer wasn't saved; it won't be bought again this month.";

export function claimLedgerKey(engine: string, prompt: string): string {
  return `${engine}\u0000${prompt}`;
}

export function savedSurfaceAnswers(runs: Array<{ summary: unknown }>): { saved: Set<string>; stored: Map<string, unknown> } {
  const saved = new Set<string>();
  const stored = new Map<string, unknown>();
  for (const run of runs) {
    if (!run.summary || typeof run.summary !== "object") continue;
    const summary = run.summary as { claimLedger?: unknown; engine?: unknown; prompt?: unknown; result?: unknown };
    if (summary.claimLedger === true) continue;
    if (typeof summary.engine !== "string" || typeof summary.prompt !== "string") continue;
    const key = `${summary.engine}|${summary.prompt}`;
    saved.add(key);
    if (summary.result !== undefined && summary.result !== null) stored.set(key, summary.result);
  }
  return { saved, stored };
}

export function claimLedgerKeys(runs: Array<{ summary: unknown }>): Set<string> {
  const keys = new Set<string>();
  for (const run of runs) {
    if (!run.summary || typeof run.summary !== "object") continue;
    const summary = run.summary as { claimLedger?: unknown; engine?: unknown; prompt?: unknown };
    if (summary.claimLedger !== true || typeof summary.engine !== "string" || typeof summary.prompt !== "string") continue;
    keys.add(claimLedgerKey(summary.engine, summary.prompt));
  }
  return keys;
}

/** Records the unknown-cost note the first time this claim is seen, and not on later clicks. */
export async function noteStaleClaimOnce(input: {
  noted: Set<string>;
  engine: string;
  prompt: string;
  write: () => Promise<void>;
}): Promise<void> {
  const key = claimLedgerKey(input.engine, input.prompt);
  if (input.noted.has(key)) return;
  input.noted.add(key);
  await input.write();
}
