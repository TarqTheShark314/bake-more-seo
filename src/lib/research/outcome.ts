import type { EndpointId } from "@/lib/cache/ttl";
import type { ResultMeta } from "@/lib/dataforseo/types";
import type { CacheEntry } from "@/lib/store/types";

export type QueryOutcome<T> = {
  endpoint: EndpointId;
  rows: T[];
  meta: ResultMeta;
  params: unknown;
  cacheHit: boolean;
  stale: boolean;
  budgetBlocked: boolean;
  recorded: boolean;
  dataSource: "live" | "mock" | null;
  servedFrom: "cache" | "vendor" | "none";
  fetchedAt: string | null;
  expiresAt: string | null;
  /** Which stored snapshot this is, including a cache row saved on another project. */
  snapshotNote?: string | null;
  costUsd: number;
  fetchedCostUsd: number;
  estimatedCostUsd: number;
  error: string | null;
  /** The vendor call succeeded but the ledger write did not. The caller must keep its reservation. */
  keepReservation?: boolean;
};

export function emptyOutcome<T>(endpoint: EndpointId, error: string | null, extras?: Partial<QueryOutcome<T>>): QueryOutcome<T> {
  return {
    endpoint,
    rows: [],
    meta: { totalCount: null, itemsCount: null },
    params: null,
    cacheHit: false,
    stale: false,
    budgetBlocked: false,
    recorded: true,
    dataSource: null,
    servedFrom: "none",
    fetchedAt: null,
    expiresAt: null,
    costUsd: 0,
    fetchedCostUsd: 0,
    estimatedCostUsd: 0,
    error,
    ...extras,
  };
}

export function outcomeFromCache<T>(
  entry: CacheEntry,
  flags: {
    cacheHit: boolean;
    stale: boolean;
    budgetBlocked: boolean;
    recorded: boolean;
    error: string | null;
    estimatedCostUsd: number;
    costUsd: number;
    snapshotNote?: string | null;
  },
): QueryOutcome<T> {
  return {
    endpoint: entry.endpoint,
    rows: entry.rows as T[],
    meta: entry.meta,
    params: entry.params,
    cacheHit: flags.cacheHit,
    stale: flags.stale,
    budgetBlocked: flags.budgetBlocked,
    recorded: flags.recorded,
    dataSource: entry.source,
    servedFrom: "cache",
    fetchedAt: entry.fetchedAt.toISOString(),
    expiresAt: entry.expiresAt.toISOString(),
    costUsd: flags.costUsd,
    fetchedCostUsd: entry.costUsd,
    estimatedCostUsd: flags.estimatedCostUsd,
    error: flags.error,
    snapshotNote: flags.snapshotNote ?? null,
  };
}
