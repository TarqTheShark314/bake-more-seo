import { cacheKey } from "@/lib/cache/key";
import type { EndpointId } from "@/lib/cache/ttl";
import { etMonthStart, isFresh } from "@/lib/cache/ttl";
import { chargeForCaught, isAbortAfterSend, PAID_CALL_TIMEOUT_MS, shouldStartPaidCall, spendForVendorFailure } from "@/lib/cost/ledger";
import { claimPaidSend, finishPaidCall, screenPaidCall } from "@/lib/cost/paid-guard";
import type { ResultMeta } from "@/lib/dataforseo/types";
import { VendorError } from "@/lib/dataforseo/types";
import { echoedTaskConflicts, ownedCacheEntries } from "@/lib/research/tenant";
import { visibleCacheEntries } from "@/lib/research/live-cache";
import { emptyOutcome, outcomeFromCache, type QueryOutcome } from "@/lib/research/outcome";
import { PANEL_CACHE_SCAN, selectPanelEntry } from "@/lib/research/panel-cache";
import type { Stores } from "@/lib/store/types";

export type VendorPayload<T> = {
  raw: unknown;
  rows: T[];
  meta: ResultMeta;
  costUsd: number;
  dataSource: "live" | "mock";
};

export async function runCachedQuery<T>(input: {
  stores: Stores;
  projectId: string;
  endpoint: EndpointId;
  params: unknown;
  ttlMs: number;
  estimateUsd: number;
  budgetSource: "live" | "mock";
  refresh: boolean;
  now: Date;
  /** The caller already reserved this estimate. Do not reserve again. */
  reservationHeld?: boolean;
  /** When set, a live call starts only if a full provider timeout still fits. */
  deadlineAt?: number;
  clock?: () => number;
  fetchVendor: () => Promise<VendorPayload<T>>;
}): Promise<QueryOutcome<T>> {
  const project = await input.stores.projects.get(input.projectId);
  if (!project) return emptyOutcome(input.endpoint, "Project not found.");

  const { hash, canonical } = cacheKey(input.endpoint, input.params);
  const existing = await input.stores.cache.get(input.projectId, input.endpoint, hash);
  const fresh = existing ? isFresh(existing, input.now) : false;

  if (existing && fresh && !input.refresh) {
    try {
      await input.stores.spend.record({
        projectId: input.projectId,
        endpoint: input.endpoint,
        cacheHit: true,
        stale: false,
        budgetBlocked: false,
        costUsd: 0,
        estimatedCostUsd: input.estimateUsd,
        source: "cache",
        error: null,
        provider: "dataforseo",
        paramsHash: hash,
        status: "cached-hit",
        createdAt: input.now,
      });
    } catch {
      // The saved snapshot is what the page shows. A ledger miss is not a failed query.
    }
    return outcomeFromCache(existing, {
      cacheHit: true,
      stale: false,
      budgetBlocked: false,
      recorded: true,
      error: null,
      estimatedCostUsd: input.estimateUsd,
      costUsd: 0,
    });
  }

  const monthStart = etMonthStart(input.now);
  const reservation = input.reservationHeld
    ? { ok: true as const, id: "" }
    : await input.stores.spend.reserve({
        monthlyBudgetUsd: project.monthlyApiBudgetUsd,
        monthStart,
        entry: {
          projectId: input.projectId,
          endpoint: input.endpoint,
          cacheHit: false,
          stale: Boolean(existing),
          budgetBlocked: false,
          costUsd: input.estimateUsd,
          estimatedCostUsd: input.estimateUsd,
          costState: "reserved",
          source: input.budgetSource,
          error: null,
          provider: "dataforseo",
          paramsHash: hash,
          createdAt: input.now,
        },
      });

  if (!reservation.ok) {
    await input.stores.spend.record({
      projectId: input.projectId,
      endpoint: input.endpoint,
      cacheHit: false,
      stale: Boolean(existing),
      budgetBlocked: true,
      costUsd: 0,
      estimatedCostUsd: input.estimateUsd,
      source: input.budgetSource,
      error: reservation.reason,
      provider: "dataforseo",
      paramsHash: hash,
      status: "failed",
      createdAt: input.now,
    });
    if (existing) {
      return outcomeFromCache(existing, {
        cacheHit: false,
        stale: true,
        budgetBlocked: true,
        recorded: true,
        error: reservation.reason,
        estimatedCostUsd: input.estimateUsd,
        costUsd: 0,
      });
    }
    return emptyOutcome(input.endpoint, reservation.reason, {
      budgetBlocked: true,
      estimatedCostUsd: input.estimateUsd,
      dataSource: input.budgetSource,
    });
  }

  const releaseOwnReservation = async () => {
    if (!input.reservationHeld && reservation.ok) await input.stores.spend.release(reservation.id);
  };

  const clock = input.clock ?? Date.now;
  if (input.budgetSource === "live" && input.deadlineAt !== undefined && !shouldStartPaidCall(input.deadlineAt - clock(), PAID_CALL_TIMEOUT_MS)) {
    await releaseOwnReservation();
    return emptyOutcome(input.endpoint, "Stopped before the platform timeout. No vendor call was made.", {
      estimatedCostUsd: input.estimateUsd,
      dataSource: "live",
    });
  }

  if (input.budgetSource === "live") {
    const gate = await screenPaidCall({
      stores: input.stores,
      projectId: input.projectId,
      fingerprint: hash,
      endpoint: input.endpoint,
      estimatedCostUsd: input.estimateUsd,
      freshnessMs: input.ttlMs,
      refresh: input.refresh,
      runId: null,
      now: input.now,
    });
    if (gate.state === "held") {
      await releaseOwnReservation();
      const refreshNote = gate.prior.status === "aborted-after-send" ? " Refresh will buy this query again." : "";
      const message = `Already billed within the freshness window. Not bought again.${refreshNote}`;
      if (existing) {
        return outcomeFromCache(existing, {
          cacheHit: false,
          stale: true,
          budgetBlocked: false,
          recorded: false,
          error: message,
          estimatedCostUsd: input.estimateUsd,
          costUsd: 0,
        });
      }
      return emptyOutcome(input.endpoint, message, { estimatedCostUsd: input.estimateUsd, dataSource: "live" });
    }
  }

  const ledger = {
    provider: "dataforseo" as const,
    paramsHash: hash,
    freshnessMs: input.ttlMs,
  };

  let vendor: VendorPayload<T> | null = null;
  let persistFailed = false;
  let acquiredAt: Date | null = null;
  try {
    if (input.budgetSource === "live") {
      const locked = await claimPaidSend({
        stores: input.stores,
        projectId: input.projectId,
        fingerprint: hash,
        endpoint: input.endpoint,
        estimatedCostUsd: input.estimateUsd,
        runId: null,
        now: input.now,
      });
      if (!locked.ok) {
        await releaseOwnReservation();
        return emptyOutcome(input.endpoint, "A paid call for this query is already running. It was not bought again.", {
          estimatedCostUsd: input.estimateUsd,
          dataSource: "live",
        });
      }
      acquiredAt = locked.acquiredAt;
    }
    vendor = await input.fetchVendor();
    if (echoedTaskConflicts(input.params, vendor.raw)) {
      const message = "The vendor payload was for a different domain than this request. It was not stored.";
      try {
        if (input.reservationHeld) {
          await input.stores.spend.record({
            projectId: input.projectId,
            endpoint: input.endpoint,
            cacheHit: false,
            stale: false,
            budgetBlocked: false,
            costUsd: vendor.costUsd,
            costState: "measured",
            estimatedCostUsd: input.estimateUsd,
            source: vendor.dataSource,
            error: message,
            status: "ok",
            createdAt: input.now,
            ...ledger,
          });
        } else {
          await input.stores.spend.settle(reservation.id, {
            costUsd: vendor.costUsd,
            costState: "measured",
            error: message,
            status: "ok",
            ...ledger,
          });
        }
      } catch {
        return emptyOutcome(input.endpoint, message, {
          estimatedCostUsd: input.estimateUsd,
          costUsd: vendor.costUsd,
          dataSource: vendor.dataSource,
          keepReservation: true,
          recorded: false,
        });
      }
      return emptyOutcome(input.endpoint, message, {
        estimatedCostUsd: input.estimateUsd,
        costUsd: vendor.costUsd,
        dataSource: vendor.dataSource,
        recorded: true,
      });
    }
    const entry = {
      projectId: input.projectId,
      endpoint: input.endpoint,
      paramsHash: hash,
      params: canonical,
      rawPayload: vendor.raw,
      rows: vendor.rows,
      meta: vendor.meta,
      costUsd: vendor.costUsd,
      source: vendor.dataSource,
      fetchedAt: input.now,
      expiresAt: new Date(input.now.getTime() + input.ttlMs),
    };
    let saved;
    try {
      saved = await input.stores.cache.upsert(entry);
    } catch (first) {
      try {
        saved = await input.stores.cache.upsert(entry);
      } catch {
        persistFailed = true;
        throw first;
      }
    }
    const served = {
      ...outcomeFromCache<T>(saved, {
        cacheHit: false,
        stale: false,
        budgetBlocked: false,
        recorded: true,
        error: null,
        estimatedCostUsd: input.estimateUsd,
        costUsd: vendor.costUsd,
      }),
      servedFrom: "vendor" as const,
    };
    try {
      if (input.reservationHeld) {
        await input.stores.spend.record({
          projectId: input.projectId,
          endpoint: input.endpoint,
          cacheHit: false,
          stale: false,
          budgetBlocked: false,
          costUsd: vendor.costUsd,
          estimatedCostUsd: input.estimateUsd,
          source: vendor.dataSource,
          error: null,
          status: "ok",
          intentional: input.refresh,
          createdAt: input.now,
          ...ledger,
        });
      } else {
        await input.stores.spend.settle(reservation.id, {
          costUsd: vendor.costUsd,
          costState: "measured",
          error: null,
          status: "ok",
          intentional: input.refresh,
          ...ledger,
        });
      }
    } catch {
      return { ...served, keepReservation: true };
    }
    return {
      ...outcomeFromCache<T>(saved, {
        cacheHit: false,
        stale: false,
        budgetBlocked: false,
        recorded: true,
        error: null,
        estimatedCostUsd: input.estimateUsd,
        costUsd: vendor.costUsd,
      }),
      servedFrom: "vendor",
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Vendor request failed.";
    const aborted = isAbortAfterSend(error);
    const received = vendor != null && !aborted;
    const failure = received && vendor ? chargeForCaught(error, vendor.raw) : spendForVendorFailure(error);
    const status = failure.status;
    const costUsd = failure.costUsd;
    const costState = failure.costState;
    const errorText = persistFailed ? "Paid result could not be stored." : message;
    try {
      if (input.reservationHeld) {
        await input.stores.spend.record({
          projectId: input.projectId,
          endpoint: input.endpoint,
          cacheHit: false,
          stale: Boolean(existing),
          budgetBlocked: false,
          costUsd,
          costState,
          estimatedCostUsd: input.estimateUsd,
          source: input.budgetSource,
          error: errorText,
          status,
          createdAt: input.now,
          ...ledger,
        });
      } else {
        await input.stores.spend.settle(reservation.id, { costUsd, costState, error: errorText, status, ...ledger });
      }
    } catch {
      return emptyOutcome(input.endpoint, errorText, {
        estimatedCostUsd: input.estimateUsd,
        costUsd: vendor?.costUsd ?? 0,
        dataSource: vendor?.dataSource ?? input.budgetSource,
        keepReservation: true,
        recorded: false,
      });
    }
    if (persistFailed && vendor) {
      return {
        endpoint: input.endpoint,
        rows: vendor.rows,
        meta: vendor.meta,
        params: canonical,
        cacheHit: false,
        stale: false,
        budgetBlocked: false,
        recorded: true,
        dataSource: vendor.dataSource,
        servedFrom: "vendor",
        fetchedAt: input.now.toISOString(),
        expiresAt: null,
        costUsd: vendor.costUsd,
        fetchedCostUsd: vendor.costUsd,
        estimatedCostUsd: input.estimateUsd,
        error: "Paid result could not be stored.",
        snapshotNote: null,
      };
    }
    if (existing) {
      return outcomeFromCache(existing, {
        cacheHit: false,
        stale: true,
        budgetBlocked: false,
        recorded: true,
        error: message,
        estimatedCostUsd: input.estimateUsd,
        costUsd: 0,
      });
    }
    return emptyOutcome(input.endpoint, message, { estimatedCostUsd: input.estimateUsd });
  } finally {
    if (acquiredAt) await finishPaidCall(input.stores, input.projectId, hash, acquiredAt);
  }
}

export async function loadSavedQuery<T>(stores: Stores, projectId: string, endpoint: EndpointId, now: Date): Promise<QueryOutcome<T> | null> {
  const [project, listed] = await Promise.all([
    stores.projects.get(projectId),
    stores.cache.list(projectId, endpoint, PANEL_CACHE_SCAN),
  ]);
  if (!project) return null;
  const entries = ownedCacheEntries(visibleCacheEntries(listed), projectId);
  const entry = selectPanelEntry(entries, {
    primaryDomain: project.primaryDomain,
    competitorDomains: project.competitorDomains,
  });
  if (!entry || entry.projectId !== projectId) return null;
  const stale = !isFresh(entry, now);
  return outcomeFromCache(entry, {
    cacheHit: false,
    stale,
    budgetBlocked: false,
    recorded: false,
    error: null,
    estimatedCostUsd: 0,
    costUsd: 0,
  });
}
