import { and, eq, isNull, lte, sql } from "drizzle-orm";
import type { PostgresJsDatabase } from "drizzle-orm/postgres-js";
import { getDb } from "@/db/client";
import * as schema from "@/db/schema";
import { helperTurns } from "@/db/schema";
import { applyBotReply, paidActionStillRunning, withPaidActionKey } from "@/lib/helper/proposals";
import {
  HELPER_TURN_TTL_MS,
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
import type { HelperProposal, HelperTurn, HelperTurnStatus } from "@/lib/helper/types";

type Database = PostgresJsDatabase<typeof schema>;
type QueryExecutor = Pick<Database, "delete" | "insert" | "select" | "update">;

type TurnRow = typeof helperTurns.$inferSelect;

export function createPostgresTurnStore(options: { db?: Database; now?: () => number } = {}): TurnStore {
  const db = options.db ?? getDb();
  const clock = options.now ?? Date.now;

  async function purge(executor: QueryExecutor, now: number) {
    await executor.delete(helperTurns).where(lte(helperTurns.createdAt, new Date(now - HELPER_TURN_TTL_MS)));
  }

  async function decide(action: TurnDecision, id: string, proposalId: string, at?: number): Promise<TurnMutation> {
    const now = at ?? clock();
    return db.transaction(async (tx) => {
      await purge(tx, now);
      const rows = await tx.select().from(helperTurns).where(eq(helperTurns.id, id)).for("update");
      const current = rows[0] ? fromRow(rows[0]) : null;
      const classified = classifyTurnDecision(current, proposalId, now, action);
      if (classified.kind === "missing" && current) {
        await tx.delete(helperTurns).where(eq(helperTurns.id, id));
      }
      if (classified.kind !== "apply") return mutationFromClassification(classified);
      const next = applyTurnDecision(classified.turn, action, now);
      if (action === "confirm" && next.proposal) {
        const proposal = withPaidActionKey(next.proposal);
        const key = proposal.idempotencyKey ?? "";
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${key}))`);
        const holders = await tx.select().from(helperTurns).where(sql`${helperTurns.proposal}->>'idempotencyKey' = ${key}`);
        if (paidActionStillRunning(holders.map(fromRow), key, id)) {
          return { ok: true, turn: classified.turn, applied: false, duplicate: true };
        }
        next.proposal = proposal;
      }
      await tx.update(helperTurns).set(toRow(next)).where(eq(helperTurns.id, id));
      return { ok: true, turn: next, applied: true };
    });
  }

  return {
    async create(turn) {
      await purge(db, clock());
      try {
        await db.insert(helperTurns).values(toRow(turn));
      } catch (error) {
        if (isUniqueViolation(error)) throw new Error("turn exists");
        throw error;
      }
      return turn;
    },
    async get(id) {
      const now = clock();
      await purge(db, now);
      const rows = await db.select().from(helperTurns).where(eq(helperTurns.id, id)).limit(1);
      const turn = rows[0] ? fromRow(rows[0]) : null;
      if (!turn || isHelperTurnExpired(turn.createdAt, now)) return null;
      return turn;
    },
    async save(turn) {
      const row = toRow(turn);
      await db
        .insert(helperTurns)
        .values(row)
        .onConflictDoUpdate({
          target: helperTurns.id,
          set: {
            sessionId: row.sessionId,
            status: row.status,
            userMessage: row.userMessage,
            path: row.path,
            projectId: row.projectId,
            domain: row.domain,
            proposal: row.proposal,
            replyText: row.replyText,
            error: row.error,
            createdAt: row.createdAt,
            updatedAt: row.updatedAt,
          },
        });
      return turn;
    },
    async saveIfStillPending(turn, expectedUpdatedAt) {
      const row = toRow(turn);
      const updated = await db
        .update(helperTurns)
        .set({
          status: row.status,
          replyText: row.replyText,
          error: row.error,
          updatedAt: row.updatedAt,
        })
        .where(
          and(
            eq(helperTurns.id, turn.id),
            eq(helperTurns.status, "pending"),
            isNull(helperTurns.replyText),
            eq(helperTurns.updatedAt, new Date(expectedUpdatedAt)),
          ),
        )
        .returning();
      if (updated[0]) return fromRow(updated[0]);
      const rows = await db.select().from(helperTurns).where(eq(helperTurns.id, turn.id)).limit(1);
      return rows[0] ? fromRow(rows[0]) : null;
    },
    async reply(id, input: TurnReplyInput): Promise<TurnReplyResult> {
      const now = input.now ?? clock();
      return db.transaction(async (tx) => {
        await purge(tx, now);
        const rows = await tx.select().from(helperTurns).where(eq(helperTurns.id, id)).for("update");
        const current = rows[0] ? fromRow(rows[0]) : null;
        if (!current || isHelperTurnExpired(current.createdAt, now)) {
          if (current) await tx.delete(helperTurns).where(eq(helperTurns.id, id));
          return { ok: false, error: "not_found" };
        }
        try {
          const next = applyBotReply(current, {
            kind: input.kind,
            text: input.text,
            proposal: input.proposal,
            now,
          });
          await tx.update(helperTurns).set(toRow(next)).where(eq(helperTurns.id, id));
          return { ok: true, turn: next };
        } catch (error) {
          const message = error instanceof Error ? error.message : "Invalid reply.";
          return { ok: false, error: "invalid", message };
        }
      });
    },
    async confirm(id, proposalId, now) {
      return decide("confirm", id, proposalId, now);
    },
    async cancel(id, proposalId, now) {
      return decide("cancel", id, proposalId, now);
    },
  };
}

function toRow(turn: HelperTurn): TurnRow {
  return {
    id: turn.id,
    sessionId: turn.sessionId,
    status: turn.status,
    userMessage: turn.userMessage,
    path: turn.path,
    projectId: turn.projectId,
    domain: turn.domain,
    proposal: turn.proposal,
    replyText: turn.replyText,
    error: turn.error,
    createdAt: new Date(turn.createdAt),
    updatedAt: new Date(turn.updatedAt),
  };
}

function fromRow(row: TurnRow): HelperTurn {
  return {
    id: row.id,
    sessionId: row.sessionId,
    status: row.status as HelperTurnStatus,
    userMessage: row.userMessage,
    path: row.path,
    projectId: row.projectId,
    domain: row.domain,
    proposal: (row.proposal ?? null) as HelperProposal | null,
    replyText: row.replyText,
    error: row.error,
    createdAt: epoch(row.createdAt),
    updatedAt: epoch(row.updatedAt),
  };
}

function epoch(value: Date | string | number): number {
  if (typeof value === "number") return value;
  const time = (value instanceof Date ? value : new Date(value)).getTime();
  if (Number.isNaN(time)) throw new Error("Invalid helper turn timestamp.");
  return time;
}

function isUniqueViolation(error: unknown): boolean {
  const seen = new Set<unknown>();
  let current: unknown = error;
  while (current && typeof current === "object" && !seen.has(current)) {
    seen.add(current);
    if ("code" in current && (current as { code?: unknown }).code === "23505") return true;
    current = (current as { cause?: unknown }).cause;
  }
  return false;
}
