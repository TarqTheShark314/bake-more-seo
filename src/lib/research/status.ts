import type { QueryOutcome } from "@/lib/research/outcome";

export type QueryStatusKind = "not-run" | "failed" | "budget-stopped" | "empty" | "cached" | "mock" | "live";

export type QueryStatus = {
  kind: QueryStatusKind;
  label: string;
};

/** Distinguish a failed call, a budget stop, a fixture, a cache hit, and a successful empty result. */
export function describeQueryStatus(outcome: QueryOutcome<unknown> | null): QueryStatus {
  if (!outcome) return { kind: "not-run", label: "Not run" };
  if (outcome.budgetBlocked) return { kind: "budget-stopped", label: "Budget stop" };
  if (outcome.error) return { kind: "failed", label: "Failed" };
  if (!outcome.fetchedAt) return { kind: "not-run", label: "Not run" };
  if (outcome.rows.length === 0) return { kind: "empty", label: "Empty" };
  if (outcome.dataSource === "mock") return { kind: "mock", label: "Simulated" };
  if (outcome.cacheHit || outcome.servedFrom === "cache" || !outcome.recorded) return { kind: "cached", label: "Cached" };
  return { kind: "live", label: "Live" };
}

/** A not-run outcome can still carry leftover rows. Those rows are not a result. */
export function outcomeShowsRows(outcome: QueryOutcome<unknown> | null): boolean {
  if (!outcome || outcome.rows.length === 0) return false;
  return describeQueryStatus(outcome).kind !== "not-run";
}

export function queryStatusBadgeClass(kind: QueryStatusKind): string {
  if (kind === "budget-stopped" || kind === "failed") return "badge badge-critical";
  if (kind === "cached") return "badge badge-win";
  if (kind === "live") return "badge badge-low";
  if (kind === "empty") return "badge badge-medium";
  return "badge badge-neutral";
}

export function outcomeEmptyCopy(
  outcome: QueryOutcome<unknown> | null,
  fallback: { title: string; body: string },
): { title: string; body: string } | null {
  if (outcome && outcome.rows.length > 0) return null;
  const status = describeQueryStatus(outcome);
  if (status.kind === "failed") {
    return { title: "Request failed", body: outcome?.error ?? "The vendor request failed. No rows were stored." };
  }
  if (status.kind === "budget-stopped") {
    return { title: "Stopped by the monthly budget", body: outcome?.error ?? "No vendor call was made." };
  }
  if (status.kind === "empty") {
    return { title: "Empty result", body: "The query finished and returned no rows." };
  }
  return fallback;
}
