import { LLM_TIMEOUT_MS } from "@/lib/dataforseo/client";

/** Matches `/api/schedule/aeo` maxDuration. A call starts only when its own timeout fits inside this window. */
export const AEO_REQUEST_BUDGET_MS = 300_000;
/** Time kept after a paid call so the row and the ledger line can be written before the route is killed. */
export const AEO_SAVE_MARGIN_MS = 15_000;
/** A check still marked running and younger than the route limit may be the request that is buying prompts now. */
export const AEO_RUNNING_GUARD_MS = 300_000;
export const LLM_CALL_TIMEOUT_MS = LLM_TIMEOUT_MS;
export const PROMPT_AIO_TIMEOUT_MS = 60_000;
export const GROK_CALL_TIMEOUT_MS = 120_000;
export const AEO_STOPPED_FOR_TIME = "Stopped before the platform timeout. This engine was not bought.";
/** A check that already bought a prompt. Resume it instead of starting one that buys the prompt again. */
export const AEO_RESUME_SAVED = "Resume this check. Bought prompts that were already stored were kept and are not bought again.";

/** One deadline for a scheduled batch: the route limit, minus the save margin. */
export function aeoScheduleDeadline(startedAt: number): number {
  return startedAt + AEO_REQUEST_BUDGET_MS - AEO_SAVE_MARGIN_MS;
}

/**
 * True only when the full timeout and the save margin both fit before the deadline.
 * The timeout passed to the provider is never shortened to the time left.
 */
export function canStartPaidCall(now: number, deadlineAt: number, fullTimeoutMs: number): boolean {
  return deadlineAt - now >= fullTimeoutMs + AEO_SAVE_MARGIN_MS;
}

export type PaidClaim = "claimed" | "owned" | "blocked";

/** Skip a prompt already stored this month, a window that cannot hold the call, or a claim held by another run. */
export async function claimPaidStep(input: {
  now: number;
  deadlineAt: number;
  fullTimeoutMs: number;
  alreadySaved: boolean;
  claim: () => Promise<PaidClaim>;
}): Promise<"buy" | "saved" | "time" | "owned" | "held"> {
  if (input.alreadySaved) return "saved";
  if (!canStartPaidCall(input.now, input.deadlineAt, input.fullTimeoutMs)) return "time";
  const claim = await input.claim();
  if (claim === "claimed") return "buy";
  return claim === "owned" ? "owned" : "held";
}

export function promptKey(prompt: string): string {
  return prompt.trim().toLowerCase();
}

/**
 * A claim this check already holds is owned, so a resume does not buy it again.
 * A claim younger than the route limit is an in-flight run: blocked, with no ledger row.
 * An older claim may already have been billed.
 */
export function classifyExistingClaim(input: {
  existingCheckId: string | null;
  existingCreatedAt: Date;
  checkId: string | null;
  now: number;
}): "owned" | "blocked" {
  if (input.checkId !== null && input.existingCheckId === input.checkId) return "owned";
  if (input.now - input.existingCreatedAt.getTime() >= AEO_RUNNING_GUARD_MS) return "owned";
  return "blocked";
}
