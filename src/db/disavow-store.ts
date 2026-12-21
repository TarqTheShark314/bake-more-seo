import { and, eq } from "drizzle-orm";
import type { PostgresJsDatabase } from "drizzle-orm/postgres-js";
import * as schema from "@/db/schema";
import { disavowDecisions } from "@/db/schema";
import type { DisavowDecision, DisavowDecisionName, DisavowStore } from "@/lib/store/types";

type Database = PostgresJsDatabase<typeof schema>;

function mapRow(row: typeof disavowDecisions.$inferSelect): DisavowDecision {
  const decision: DisavowDecisionName = row.decision === "disavow" || row.decision === "keep" ? row.decision : "review";
  return {
    id: row.id,
    projectId: row.projectId,
    domainFrom: row.domainFrom,
    spamScore: row.spamScore,
    decision,
    updatedAt: row.updatedAt,
  };
}

export function createPostgresDisavowStore(db: Database): DisavowStore {
  return {
    async list(projectId) {
      const rows = await db.select().from(disavowDecisions).where(eq(disavowDecisions.projectId, projectId));
      return rows.map(mapRow).sort((a, b) => a.domainFrom.localeCompare(b.domainFrom));
    },
    async save(input) {
      const updatedAt = input.updatedAt ?? new Date();
      const values = {
        projectId: input.projectId,
        domainFrom: input.domainFrom,
        spamScore: input.spamScore,
        decision: input.decision,
        updatedAt,
      };
      const rows = await db
        .insert(disavowDecisions)
        .values(values)
        .onConflictDoUpdate({
          target: [disavowDecisions.projectId, disavowDecisions.domainFrom],
          set: { spamScore: values.spamScore, decision: values.decision, updatedAt },
        })
        .returning();
      const row = rows[0];
      if (!row) throw new Error("Could not save the disavow decision.");
      return mapRow(row);
    },
  };
}

export async function disavowDomains(db: Database, projectId: string): Promise<string[]> {
  const rows = await db
    .select()
    .from(disavowDecisions)
    .where(and(eq(disavowDecisions.projectId, projectId), eq(disavowDecisions.decision, "disavow")));
  return rows.map((row) => row.domainFrom);
}
