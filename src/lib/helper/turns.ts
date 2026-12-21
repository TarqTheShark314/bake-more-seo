import { createPostgresTurnStore } from "@/db/helper-turn-store";
import { applyBotReply, paidActionKey, paidActionStillRunning, withPaidActionKey } from "@/lib/helper/proposals";
import {
  applyTurnDecision,
  classifyTurnDecision,
  isHelperTurnExpired,
  mutationFromClassification,
  type TurnDecision,
  type TurnMutation,
  type TurnReplyInput,
  type TurnReplyResult,
  type TurnStore,
} from "@/lib/helper/turn-decision";
import type { HelperTurn } from "@/lib/helper/types";

export type { TurnMutation, TurnReplyInput, TurnReplyResult, TurnStore } from "@/lib/helper/turn-decision";
export { HELPER_TURN_TTL_MS } from "@/lib/helper/turn-decision";

type StoreOptions = { now?: () => number };

export function createMemoryTurnStore(seed = new Map<string, HelperTurn>(), options: StoreOptions = {}): TurnStore {
  const map = seed;
  const clock = options.now ?? Date.now;

  function purge(now: number) {
    for (const [id, turn] of map) {
      if (isHelperTurnExpired(turn.createdAt, now)) map.delete(id);
    }
  }

  function read(id: string, now: number): HelperTurn | null {
    purge(now);
    const turn = map.get(id) ?? null;
    if (!turn || isHelperTurnExpired(turn.createdAt, now)) {
      map.delete(id);
      return null;
    }
    return turn;
  }

  function decide(id: string, proposalId: string, now: number, action: TurnDecision): TurnMutation {
    const current = read(id, now);
    const classified = classifyTurnDecision(current, proposalId, now, action);
    if (classified.kind !== "apply") return mutationFromClassification(classified);
    const next = applyTurnDecision(classified.turn, action, now);
    if (action === "confirm" && next.proposal) {
      const proposal = withPaidActionKey(next.proposal);
      if (paidActionStillRunning(map.values(), paidActionKey(proposal), id)) {
        return { ok: true, turn: classified.turn, applied: false, duplicate: true };
      }
      next.proposal = proposal;
    }
    map.set(id, next);
    return { ok: true, turn: next, applied: true };
  }

  return {
    async create(turn) {
      purge(clock());
      if (map.has(turn.id)) throw new Error("turn exists");
      map.set(turn.id, turn);
      return turn;
    },
    async get(id) {
      return read(id, clock());
    },
    async save(turn) {
      map.set(turn.id, turn);
      return turn;
    },
    async saveIfStillPending(turn, expectedUpdatedAt) {
      const current = map.get(turn.id);
      if (!current) return null;
      if (current.status !== "pending" || current.replyText || current.updatedAt !== expectedUpdatedAt) return current;
      map.set(turn.id, turn);
      return turn;
    },
    async reply(id, input: TurnReplyInput): Promise<TurnReplyResult> {
      const now = input.now ?? clock();
      const current = read(id, now);
      if (!current) return { ok: false, error: "not_found" };
      try {
        const next = applyBotReply(current, {
          kind: input.kind,
          text: input.text,
          proposal: input.proposal,
          now,
        });
        map.set(id, next);
        return { ok: true, turn: next };
      } catch (error) {
        const message = error instanceof Error ? error.message : "Invalid reply.";
        return { ok: false, error: "invalid", message };
      }
    },
    async confirm(id, proposalId, now = clock()) {
      return decide(id, proposalId, now, "confirm");
    },
    async cancel(id, proposalId, now = clock()) {
      return decide(id, proposalId, now, "cancel");
    },
  };
}

const globalForHelper = globalThis as unknown as { __helperTurns?: TurnStore };

export function setHelperTurnStore(store: TurnStore | undefined): void {
  globalForHelper.__helperTurns = store;
}

// Shared across serverless instances. DATABASE_URL is set on Vercel; local
// route tests inject a memory store so they do not need a database.
export function getHelperTurnStore(): TurnStore {
  if (!globalForHelper.__helperTurns) {
    globalForHelper.__helperTurns = process.env.DATABASE_URL ? createPostgresTurnStore() : createMemoryTurnStore();
  }
  return globalForHelper.__helperTurns;
}
