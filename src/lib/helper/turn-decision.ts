import type { HelperTurn } from "@/lib/helper/types";

export const HELPER_TURN_TTL_MS = 24 * 60 * 60 * 1000;
export const HELPER_POLL_GIVE_UP_MS = 90_000;
export const HELPER_UNANSWERED = "The helper didn't answer, try again.";
export const HELPER_STILL_RUNNING = "That action is still running. I will not start it again.";

/** The spinner may stop. A confirmed paid turn (status running) is never marked failed here. */
export function helperTurnTimedOut(turn: { status: string; updatedAt: number }, now: number): boolean {
  if (turn.status !== "pending") return false;
  return now - turn.updatedAt >= HELPER_POLL_GIVE_UP_MS;
}

/** Stop the waiting spinner. A confirmed paid turn keeps running and is not asked to start again. */
export function helperPollGiveUp(input: { status: string; elapsedMs: number }): { stop: boolean; text: string | null } {
  if (input.elapsedMs < HELPER_POLL_GIVE_UP_MS) return { stop: false, text: null };
  if (input.status === "running") return { stop: true, text: HELPER_STILL_RUNNING };
  if (input.status === "pending") return { stop: true, text: HELPER_UNANSWERED };
  return { stop: false, text: null };
}

export type TurnReplyInput = {
  kind: "guide" | "propose" | "result" | "error";
  text: string;
  proposal?: { tool: string; args: Record<string, unknown>; summary: string; projectId: string | null; id?: string };
  now?: number;
};

export type TurnMutation =
  | { ok: true; turn: HelperTurn; applied: boolean; duplicate?: boolean }
  | { ok: false; error: "not_found" | "stale" };

export type TurnReplyResult =
  | { ok: true; turn: HelperTurn }
  | { ok: false; error: "not_found" }
  | { ok: false; error: "invalid"; message: string };

export type TurnStore = {
  create(turn: HelperTurn): Promise<HelperTurn>;
  get(id: string): Promise<HelperTurn | null>;
  save(turn: HelperTurn): Promise<HelperTurn>;
  /** Write only while the turn is still pending and unanswered. A bot reply that landed first is kept. */
  saveIfStillPending(turn: HelperTurn, expectedUpdatedAt: number): Promise<HelperTurn | null>;
  reply(id: string, input: TurnReplyInput): Promise<TurnReplyResult>;
  confirm(id: string, proposalId: string, now?: number): Promise<TurnMutation>;
  cancel(id: string, proposalId: string, now?: number): Promise<TurnMutation>;
};

export type TurnDecision = "confirm" | "cancel";

export type TurnClassification =
  | { kind: "missing" }
  | { kind: "idempotent"; turn: HelperTurn }
  | { kind: "apply"; turn: HelperTurn }
  | { kind: "stale" };

export function isHelperTurnExpired(createdAt: number, now: number): boolean {
  return createdAt + HELPER_TURN_TTL_MS <= now;
}

export function classifyTurnDecision(turn: HelperTurn | null, proposalId: string, now: number, action: TurnDecision): TurnClassification {
  if (!turn || isHelperTurnExpired(turn.createdAt, now)) return { kind: "missing" };
  if (action === "confirm" && turn.status === "running" && turn.proposal?.id === proposalId) {
    return { kind: "idempotent", turn };
  }
  if (action === "cancel" && turn.status === "cancelled") return { kind: "idempotent", turn };
  if (turn.status === "awaiting_confirm" && turn.proposal?.id === proposalId) return { kind: "apply", turn };
  return { kind: "stale" };
}

export function applyTurnDecision(turn: HelperTurn, action: TurnDecision, now: number): HelperTurn {
  if (action === "confirm") return { ...turn, status: "running", updatedAt: now };
  return { ...turn, status: "cancelled", proposal: null, updatedAt: now };
}

export function mutationFromClassification(classified: Exclude<TurnClassification, { kind: "apply" }>): TurnMutation {
  if (classified.kind === "missing") return { ok: false, error: "not_found" };
  if (classified.kind === "stale") return { ok: false, error: "stale" };
  return { ok: true, turn: classified.turn, applied: false };
}
