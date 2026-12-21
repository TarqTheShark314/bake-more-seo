import { etMonthStart, type SpendEndpoint } from "@/lib/cache/ttl";
import { isOperatorRetryNote } from "@/lib/ranks/retry-mark";
import { budgetedSpendUsd, PAID_INFLIGHT_MS } from "@/lib/cost/money";
import { responseCostUsd } from "@/lib/dataforseo/normalize";
import { VendorError } from "@/lib/dataforseo/types";
import type { SpendDraft, SpendEntry, SpendFlag, SpendStatus } from "@/lib/store/types";

export { PAID_INFLIGHT_MS };

/** A live DataForSEO call gets this long. Do not start one with less time left. */
export const PAID_CALL_TIMEOUT_MS = 60_000;
/** In-app alert when flagged live waste in the UTC month reaches this amount. Mock spend is not included. */
export const SPEND_WASTE_ALERT_USD = 0.02;

export const ABORT_AFTER_SEND_MARK = "aborted after send";

/** Kept on a reservation whose measured row could not be written. Counts at the estimate and is not a stale run hold. */
export const UNSAVED_LEDGER_ERROR = "The provider responded and the spend row could not be saved. The reservation is kept at the estimate.";

export function unsavedLedgerSettlement(paramsHash: string, runId: string | null, estimatedCostUsd?: number) {
  return {
    costUsd: null as number | null,
    costState: "unknown" as const,
    status: "aborted-after-send" as const,
    error: UNSAVED_LEDGER_ERROR,
    paramsHash,
    runId,
    estimatedCostUsd,
  };
}

export function abortAfterSendMessage(timeoutMs: number): string {
  return `DataForSEO request timed out after ${timeoutMs}ms and was aborted after send. The provider may already have billed this call. Refresh will buy this query again.`;
}

/** HTTP errors, missing credentials, and network failures before a response are measured $0. Only an abort after send stays unknown at the estimate. */
export function spendForVendorFailure(error: unknown): {
  costUsd: number | null;
  costState: "measured" | "unknown";
  status: "failed" | "aborted-after-send" | "ok";
} {
  if (isAbortAfterSend(error)) return { costUsd: null, costState: "unknown", status: "aborted-after-send" };
  if (error instanceof VendorError && error.received) return { costUsd: null, costState: "unknown", status: "ok" };
  return { costUsd: 0, costState: "measured", status: "failed" };
}

/**
 * A throw after the provider responded keeps the cost on that payload.
 * A throw before any response stays an unsent $0, or an estimate when the call was aborted after send.
 */
export function chargeForCaught(error: unknown, raw: unknown | null): {
  costUsd: number | null;
  costState: "measured" | "unknown";
  status: "failed" | "aborted-after-send" | "ok";
} {
  if (raw != null && !isAbortAfterSend(error)) {
    const cost = responseCostUsd(raw);
    if (cost != null) return { costUsd: cost, costState: "measured", status: "ok" };
    return { costUsd: null, costState: "unknown", status: "ok" };
  }
  return spendForVendorFailure(error);
}

export function isAbortAfterSend(error: unknown): boolean {
  if (error instanceof VendorError && error.sent) return true;
  const message = error instanceof Error ? error.message : "";
  return message.toLowerCase().includes(ABORT_AFTER_SEND_MARK);
}

export function shouldStartPaidCall(remainingMs: number, timeoutMs = PAID_CALL_TIMEOUT_MS): boolean {
  return remainingMs >= timeoutMs;
}

/** How far back a new AEO row may look. Claims reset at the Eastern month boundary, not on a rolling 30 days. */
export function claimMonthFreshnessMs(createdAt: Date): number {
  return Math.max(1, createdAt.getTime() - etMonthStart(createdAt).getTime());
}

export function providerForEndpoint(endpoint: string, explicit?: string | null): string {
  if (explicit) return explicit;
  if (endpoint === "content.llm") return "content-llm";
  if (endpoint === "aeo.grok") return "grok-gateway";
  return "dataforseo";
}

export function deriveSpendStatus(entry: {
  status?: SpendStatus | null;
  cacheHit: boolean;
  budgetBlocked: boolean;
  error: string | null;
}): SpendStatus {
  if (entry.status) return entry.status;
  if (entry.cacheHit) return "cached-hit";
  if (entry.error && entry.error.toLowerCase().includes(ABORT_AFTER_SEND_MARK)) return "aborted-after-send";
  if (entry.budgetBlocked || entry.error) return "failed";
  return "ok";
}

function billed(entry: SpendEntry): boolean {
  if (entry.costState === "reserved") return false;
  return entry.status === "ok" || entry.status === "aborted-after-send";
}

/**
 * Fills ledger columns. Flags apply only to live rows.
 * A second purchase after a successful one in the same window is RETRY-REBUY.
 * A purchase after an aborted send is not flagged again. The abort row is the waste.
 * The aborted row itself is ABORTED-AFTER-SEND.
 */
export function annotateSpend(entry: SpendDraft, priors: readonly SpendEntry[]): SpendDraft {
  if (isOperatorRetryNote(entry.error)) {
    return {
      ...entry,
      provider: providerForEndpoint(entry.endpoint, entry.provider),
      paramsHash: null,
      status: "failed",
      runId: entry.runId ?? null,
      flag: null,
    };
  }
  if (entry.costState === "reserved") {
    return {
      ...entry,
      provider: providerForEndpoint(entry.endpoint, entry.provider),
      paramsHash: entry.paramsHash ?? null,
      status: null,
      runId: entry.runId ?? null,
      flag: null,
    };
  }
  const status = deriveSpendStatus(entry);
  const provider = providerForEndpoint(entry.endpoint, entry.provider);
  const paramsHash = entry.paramsHash ?? null;
  const runId = entry.runId ?? null;
  let flag: SpendFlag | null = entry.source === "live" ? (entry.flag ?? null) : null;
  const windowMs = entry.freshnessMs ?? 0;
  if (entry.source === "live" && !entry.cacheHit && !entry.budgetBlocked && paramsHash && windowMs > 0) {
    const since = entry.createdAt.getTime() - windowMs;
    const prior = priors.filter(
      (row) =>
        row.paramsHash === paramsHash &&
        row.source === "live" &&
        !row.cacheHit &&
        !row.budgetBlocked &&
        row.costState !== "reserved" &&
        row.createdAt.getTime() >= since &&
        billed(row),
    );
    const priorOk = prior.some((row) => row.status === "ok");
    if (status === "aborted-after-send") flag = "aborted-after-send";
    else if (entry.intentional && status === "ok") flag = "intentional";
    else if (status === "ok" && priorOk) flag = "retry-rebuy";
    // A timeout row is already waste. The follow-up purchase is not flagged again.
    else if (status === "ok" && prior.length > 0) flag = null;
  } else if (entry.source === "live" && status === "aborted-after-send") {
    flag = "aborted-after-send";
  } else if (entry.intentional && entry.source === "live" && status === "ok") {
    flag = "intentional";
  }
  return { ...entry, provider, paramsHash, status, runId, flag };
}

export function isWasteFlag(flag: SpendFlag | null | undefined): boolean {
  return flag === "duplicate" || flag === "aborted-after-send" || flag === "retry-rebuy";
}

/** A reserved send left behind by a killed process. A reservation younger than the lock window is still in flight. */
export function isStaleReservation(entry: SpendEntry, now: Date = new Date()): boolean {
  return entry.source === "live" && entry.costState === "reserved" && Boolean(entry.paramsHash) && now.getTime() - entry.createdAt.getTime() >= PAID_INFLIGHT_MS;
}

export function rowWasteUsd(entry: SpendEntry, monthStart?: Date, now: Date = new Date()): number {
  if (entry.source !== "live" || (!isWasteFlag(entry.flag) && !isStaleReservation(entry, now))) return 0;
  if (monthStart && entry.createdAt.getTime() < monthStart.getTime()) return 0;
  return budgetedSpendUsd(entry);
}

export function flagLabel(flag: SpendFlag): string {
  if (flag === "duplicate") return "DUPLICATE";
  if (flag === "retry-rebuy") return "RETRY-REBUY";
  if (flag === "intentional") return "REFRESH";
  return "ABORTED-AFTER-SEND";
}

export type PaidLock = {
  projectId: string;
  fingerprint: string;
  endpoint: SpendEndpoint;
  estimatedCostUsd: number;
  runId: string | null;
  acquiredAt: Date;
};
