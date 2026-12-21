import { randomUUID } from "node:crypto";
import { cacheKey, hashParams } from "@/lib/cache/key";
import type { EndpointId } from "@/lib/cache/ttl";
import { etMonthStart, isFresh } from "@/lib/cache/ttl";
import { unsavedLedgerSettlement } from "@/lib/cost/ledger";
import { roundUsd } from "@/lib/cost/money";
import { emptyOutcome, type QueryOutcome } from "@/lib/research/outcome";
import { runCachedQuery, type VendorPayload } from "@/lib/research/run-query";
import type { Stores } from "@/lib/store/types";

export type ParallelCall = {
  endpoint: EndpointId;
  params: object;
  ttlMs: number;
  estimateUsd: number;
  refresh: boolean;
  fetchVendor: () => Promise<VendorPayload<unknown>>;
};

export async function runParallelCached(
  input: { stores: Stores; projectId: string; budgetSource: "live" | "mock"; now: Date },
  calls: ParallelCall[],
): Promise<QueryOutcome<unknown>[]> {
  const project = await input.stores.projects.get(input.projectId);
  if (!project) return calls.map((call) => emptyOutcome(call.endpoint, "Project not found.", { recorded: false }));

  const freshFlags = await Promise.all(
    calls.map(async (call) => {
      if (call.refresh) return false;
      const { hash } = cacheKey(call.endpoint, call.params);
      const existing = await input.stores.cache.get(input.projectId, call.endpoint, hash);
      return Boolean(existing && isFresh(existing, input.now));
    }),
  );
  const estimateUsd = roundUsd(calls.reduce((sum, call, index) => sum + (freshFlags[index] ? 0 : call.estimateUsd), 0));
  const runId = randomUUID();
  const paramsHash = hashParams(calls.map((call) => ({ endpoint: call.endpoint, params: call.params })));
  const reservation = await input.stores.spend.reserve({
    monthlyBudgetUsd: project.monthlyApiBudgetUsd,
    monthStart: etMonthStart(input.now),
    entry: {
      projectId: input.projectId,
      endpoint: calls[0]?.endpoint ?? "labs.keyword_overview",
      cacheHit: false,
      stale: false,
      budgetBlocked: false,
      costUsd: estimateUsd,
      estimatedCostUsd: estimateUsd,
      costState: "reserved",
      source: input.budgetSource,
      error: null,
      paramsHash,
      runId,
      createdAt: input.now,
    },
  });

  if (!reservation.ok) {
    return Promise.all(
      calls.map(async (call, index) => {
        if (freshFlags[index]) {
          return runCachedQuery({
            stores: input.stores,
            projectId: input.projectId,
            endpoint: call.endpoint,
            params: call.params,
            ttlMs: call.ttlMs,
            estimateUsd: call.estimateUsd,
            budgetSource: input.budgetSource,
            refresh: false,
            now: input.now,
            fetchVendor: call.fetchVendor,
          });
        }
        await input.stores.spend.record({
          projectId: input.projectId,
          endpoint: call.endpoint,
          cacheHit: false,
          stale: false,
          budgetBlocked: true,
          costUsd: 0,
          estimatedCostUsd: call.estimateUsd,
          source: input.budgetSource,
          error: reservation.reason,
          createdAt: input.now,
        });
        return emptyOutcome(call.endpoint, reservation.reason, {
          budgetBlocked: true,
          estimatedCostUsd: call.estimateUsd,
          dataSource: input.budgetSource,
          recorded: true,
        });
      }),
    );
  }

  let keep = false;
  try {
    const outcomes = await Promise.all(
      calls.map((call) =>
        runCachedQuery({
          stores: input.stores,
          projectId: input.projectId,
          endpoint: call.endpoint,
          params: call.params,
          ttlMs: call.ttlMs,
          estimateUsd: call.estimateUsd,
          budgetSource: input.budgetSource,
          refresh: call.refresh,
          now: input.now,
          reservationHeld: true,
          fetchVendor: call.fetchVendor,
        }),
      ),
    );
    const remainder = roundUsd(
      outcomes.reduce((sum, outcome, index) => sum + (outcome.keepReservation && !freshFlags[index] ? calls[index].estimateUsd : 0), 0),
    );
    keep = remainder > 0;
    if (keep) {
      await input.stores.spend.settle(reservation.id, {
        ...unsavedLedgerSettlement(paramsHash, runId, remainder),
      });
    }
    return outcomes;
  } finally {
    if (!keep) await input.stores.spend.release(reservation.id);
  }
}
