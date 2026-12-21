import { isOperatorRetryNote } from "@/lib/ranks/retry-mark";

/** Round to 1e-6 USD, matching the ledger scale. */
export function roundUsd(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round(value * 1_000_000) / 1_000_000;
}

export type BudgetDecision =
  | { ok: true }
  | { ok: false; reason: string };

/**
 * Hard stop before a paid call. Cache hits never reach this check.
 * A null budget is the explicit no-cap choice. A blank form stores the $6 default.
 */
export function evaluateBudget(input: {
  monthlyBudgetUsd: number | null;
  monthSpendUsd: number;
  estimateUsd: number;
}): BudgetDecision {
  if (input.monthlyBudgetUsd === null) return { ok: true };
  const budget = roundUsd(input.monthlyBudgetUsd);
  const next = roundUsd(input.monthSpendUsd + input.estimateUsd);
  if (next > budget) {
    const remaining = roundUsd(Math.max(0, budget - input.monthSpendUsd));
    return {
      ok: false,
      reason: `Monthly API budget reached. Spent ${input.monthSpendUsd.toFixed(4)} USD of ${budget.toFixed(4)} USD; this call is estimated at ${input.estimateUsd.toFixed(4)} USD and ${remaining.toFixed(4)} USD remains. No vendor call was made.`,
    };
  }
  return { ok: true };
}

export type SpendLike = {
  cacheHit: boolean;
  source: "live" | "mock" | "cache";
  costUsd: number | null;
  estimatedCostUsd: number;
  createdAt: Date;
  budgetBlocked?: boolean;
  error?: string | null;
  status?: string | null;
  costState?: "measured" | "unknown" | "reserved";
  paramsHash?: string | null;
  runId?: string | null;
};

/**
 * How long a reservation or paid-call lock may sit before it is stale.
 * Longer than one live SERP call (285s). A rank run refreshes its hold before each keyword,
 * and one call cannot outlast this window, so a long operator budget does not drop the hold while the process is alive.
 * After the process stops, the hold ages out from that last refresh.
 */
export const PAID_INFLIGHT_MS = 360_000;

/** A run-level reservation left behind with no per-call fingerprint. Reads ignore it. They do not rewrite it. */
export function isStaleRunHold(entry: { costState?: string; paramsHash?: string | null; createdAt?: Date }, now: Date = new Date()): boolean {
  if (entry.costState !== "reserved" || entry.paramsHash) return false;
  if (!(entry.createdAt instanceof Date)) return false;
  return now.getTime() - entry.createdAt.getTime() >= PAID_INFLIGHT_MS;
}

/** A send that may have reached the vendor, with no measured cost. It is not confirmed spend. */
export function isUnconfirmedSpend(entry: { costUsd: number | null; costState?: string; status?: string | null; error?: string | null }): boolean {
  if (entry.costState === "reserved") return false;
  const abort = entry.status === "aborted-after-send" || (entry.error ?? "").toLowerCase().includes("aborted after send");
  return abort && entry.costUsd == null;
}

/** Display text for the Actual column. A null cost whose error says the call was aborted after send stays "may have been billed". */
export function spendActualKind(row: { costUsd: number | null; costState?: string; status?: string | null; error?: string | null; cacheHit?: boolean }): "amount" | "zero" | "may-have-been-billed" | "unknown" | "blank" {
  if (isUnconfirmedSpend(row)) return "may-have-been-billed";
  const shown = row.status ?? (row.cacheHit ? "cached-hit" : row.error ? "failed" : "ok");
  if (shown === "failed") return "zero";
  if (row.costUsd != null) return "amount";
  if (row.costState === "unknown") return "unknown";
  return "blank";
}

function unsentFailure(entry: { costState?: string; status?: string | null; error?: string | null }): boolean {
  if (entry.costState !== "unknown") return false;
  if (entry.status === "aborted-after-send") return false;
  if (entry.status === "failed") return true;
  const error = entry.error ?? "";
  if (entry.status == null && error.length > 0 && !error.toLowerCase().includes("aborted after send")) return true;
  return false;
}

/**
 * Amount that counts toward the budget guard and flagged waste.
 * A failed or unsent call is $0. An aborted-after-send call and a legacy unknown row
 * with no status and no error still count at the estimate, so a charge that may have
 * landed cannot open more budget. Reservations count at the estimate.
 * Confirmed totals use confirmedSpendUsd and leave that estimate out.
 */
export function budgetedSpendUsd(entry: {
  costUsd: number | null;
  estimatedCostUsd: number;
  costState?: "measured" | "unknown" | "reserved";
  status?: string | null;
  error?: string | null;
  paramsHash?: string | null;
  createdAt?: Date;
}, now: Date = new Date()): number {
  if (isOperatorRetryNote(entry.error)) return 0;
  if (isStaleRunHold(entry, now)) return 0;
  if (unsentFailure(entry)) return 0;
  if (entry.costState === "unknown" || entry.costState === "reserved") return roundUsd(entry.estimatedCostUsd);
  return roundUsd(entry.costUsd ?? 0);
}

/** Confirmed ledger amount. An aborted-after-send row is not confirmed, even though the budget guard still holds its estimate. */
export function confirmedSpendUsd(
  entry: {
    costUsd: number | null;
    estimatedCostUsd: number;
    costState?: "measured" | "unknown" | "reserved";
    status?: string | null;
    error?: string | null;
    paramsHash?: string | null;
    createdAt?: Date;
  },
  now: Date = new Date(),
): number {
  if (isUnconfirmedSpend(entry)) return 0;
  return budgetedSpendUsd(entry, now);
}

/** Estimate for a possibly billed, unconfirmed row. Zero for everything else. */
export function unconfirmedSpendUsd(entry: {
  costUsd: number | null;
  estimatedCostUsd: number;
  costState?: "measured" | "unknown" | "reserved";
  status?: string | null;
  error?: string | null;
}): number {
  if (!isUnconfirmedSpend(entry)) return 0;
  return roundUsd(entry.estimatedCostUsd);
}

/** A per-call row is hidden while its run still holds one reserved row with no fingerprint. */
export function coveredByRunHold<T extends { costState?: string; paramsHash?: string | null; runId?: string | null; createdAt?: Date }>(
  entry: T,
  rows: readonly T[],
  now: Date = new Date(),
): boolean {
  if (!entry.paramsHash || !entry.runId) return false;
  return rows.some((other) => other !== entry && other.runId === entry.runId && !isStaleRunHold(other, now) && other.costState === "reserved" && !other.paramsHash);
}

export type SpendSummary = {
  liveSpendUsd: number;
  /** Aborted-after-send estimates. Not included in liveSpendUsd. */
  unconfirmedUsd?: number;
  reservedUsd: number;
  mockSpendUsd: number;
  cacheHits: number;
  vendorCalls: number;
  avoidedSpendUsd: number;
};

export function summarizeSpend(records: SpendLike[], monthStart: Date): SpendSummary {
  const inMonth = records.filter((record) => record.createdAt.getTime() >= monthStart.getTime());
  let liveSpendUsd = 0;
  let unconfirmedUsd = 0;
  let reservedUsd = 0;
  let mockSpendUsd = 0;
  let cacheHits = 0;
  let vendorCalls = 0;
  let avoidedSpendUsd = 0;
  for (const record of inMonth) {
    if (isOperatorRetryNote(record.error)) continue;
    if (coveredByRunHold(record, inMonth)) continue;
    if (record.cacheHit) {
      cacheHits += 1;
      avoidedSpendUsd = roundUsd(avoidedSpendUsd + record.estimatedCostUsd);
      continue;
    }
    if (isUnconfirmedSpend(record)) {
      if (record.source === "live") unconfirmedUsd = roundUsd(unconfirmedUsd + unconfirmedSpendUsd(record));
      continue;
    }
    const amount = budgetedSpendUsd(record);
    if (!record.budgetBlocked && !record.error && record.costState !== "reserved" && record.status !== "failed") {
      vendorCalls += record.source === "live" || record.source === "mock" ? 1 : 0;
    }
    if (record.costState === "reserved") {
      if (record.source === "live") reservedUsd = roundUsd(reservedUsd + amount);
      continue;
    }
    if (record.source === "live") liveSpendUsd = roundUsd(liveSpendUsd + confirmedSpendUsd(record));
    else if (record.source === "mock") mockSpendUsd = roundUsd(mockSpendUsd + amount);
  }
  return { liveSpendUsd, unconfirmedUsd, reservedUsd, mockSpendUsd, cacheHits, vendorCalls, avoidedSpendUsd };
}
