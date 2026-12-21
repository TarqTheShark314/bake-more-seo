import type { SpendEndpoint } from "@/lib/cache/ttl";
import type { SpendEntry, Stores } from "@/lib/store/types";

export async function screenPaidCall(input: {
  stores: Stores;
  projectId: string;
  fingerprint: string;
  endpoint: SpendEndpoint;
  estimatedCostUsd: number;
  freshnessMs: number;
  refresh: boolean;
  /** A reserved row in the same window is already sent. Do not buy it again. */
  holdReserved?: boolean;
  runId: string | null;
  now: Date;
}): Promise<{ state: "clear" } | { state: "held"; prior: SpendEntry }> {
  const claim = {
    projectId: input.projectId,
    fingerprint: input.fingerprint,
    endpoint: input.endpoint,
    estimatedCostUsd: input.estimatedCostUsd,
    runId: input.runId,
    now: input.now,
  };
  await input.stores.spend.expireStaleLock(claim);
  if (!input.refresh) {
    const billed = await input.stores.spend.findBilled(
      input.projectId,
      input.fingerprint,
      new Date(input.now.getTime() - input.freshnessMs),
      { includeReserved: input.holdReserved === true },
    );
    if (billed) return { state: "held", prior: billed };
  }
  return { state: "clear" };
}

/** Claim immediately before the provider request is sent. */
export async function claimPaidSend(input: {
  stores: Stores;
  projectId: string;
  fingerprint: string;
  endpoint: SpendEndpoint;
  estimatedCostUsd: number;
  runId: string | null;
  now: Date;
}): Promise<{ ok: true; acquiredAt: Date } | { ok: false }> {
  return input.stores.spend.claimLock({
    projectId: input.projectId,
    fingerprint: input.fingerprint,
    endpoint: input.endpoint,
    estimatedCostUsd: input.estimatedCostUsd,
    runId: input.runId,
    now: input.now,
  });
}

export async function finishPaidCall(stores: Stores, projectId: string, fingerprint: string, acquiredAt: Date): Promise<void> {
  await stores.spend.releaseLock(projectId, fingerprint, acquiredAt);
}
