import { randomBytes } from "node:crypto";
import { and, eq, isNull } from "drizzle-orm";
import type { PostgresJsDatabase } from "drizzle-orm/postgres-js";
import * as schema from "@/db/schema";
import { monthlyReportShares, monthlyReports } from "@/db/schema";
import type { MonthlyReportRecord, MonthlyReportStore } from "@/lib/store/types";

type Database = PostgresJsDatabase<typeof schema>;
type ReportRow = typeof monthlyReports.$inferSelect;

function shareable(row: { revokedAt: Date | null; expiresAt: Date | null }, now: Date): boolean {
  if (row.revokedAt) return false;
  if (row.expiresAt && row.expiresAt.getTime() <= now.getTime()) return false;
  return true;
}

function mapReport(row: ReportRow): MonthlyReportRecord {
  return {
    id: row.id,
    projectId: row.projectId,
    period: row.period,
    token: row.token,
    snapshot: row.snapshot,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    revokedAt: row.revokedAt,
    expiresAt: row.expiresAt,
  };
}

export function createPostgresMonthlyReportStore(db: Database): MonthlyReportStore {
  return {
    async upsert(input) {
      return db.transaction(async (tx) => {
        const existing = await tx
          .select()
          .from(monthlyReports)
          .where(and(eq(monthlyReports.projectId, input.projectId), eq(monthlyReports.period, input.period)))
          .limit(1);
        const current = existing[0];
        if (current) {
          await tx
            .insert(monthlyReportShares)
            .values({
              projectId: current.projectId,
              period: current.period,
              token: current.token,
              snapshot: current.snapshot,
              createdAt: current.createdAt,
              revokedAt: current.revokedAt,
              expiresAt: current.expiresAt,
            })
            .onConflictDoNothing({ target: monthlyReportShares.token });
          const rows = await tx
            .update(monthlyReports)
            .set({
              token: randomBytes(18).toString("base64url"),
              snapshot: input.snapshot,
              createdAt: input.now,
              updatedAt: input.now,
              revokedAt: null,
              expiresAt: input.expiresAt ?? null,
            })
            .where(eq(monthlyReports.id, current.id))
            .returning();
          const row = rows[0];
          if (!row) throw new Error("Could not save the monthly report.");
          return mapReport(row);
        }
        const rows = await tx
          .insert(monthlyReports)
          .values({
            projectId: input.projectId,
            period: input.period,
            token: randomBytes(18).toString("base64url"),
            snapshot: input.snapshot,
            createdAt: input.now,
            updatedAt: input.now,
            expiresAt: input.expiresAt ?? null,
          })
          .returning();
        const row = rows[0];
        if (!row) throw new Error("Could not save the monthly report.");
        return mapReport(row);
      });
    },
    async getByProjectPeriod(projectId, period) {
      const rows = await db
        .select()
        .from(monthlyReports)
        .where(and(eq(monthlyReports.projectId, projectId), eq(monthlyReports.period, period), isNull(monthlyReports.revokedAt)))
        .limit(1);
      return rows[0] ? mapReport(rows[0]) : null;
    },
    async getByToken(token, now = new Date()) {
      const current = await db.select().from(monthlyReports).where(eq(monthlyReports.token, token)).limit(1);
      if (current[0]) return shareable(current[0], now) ? mapReport(current[0]) : null;
      const archived = await db.select().from(monthlyReportShares).where(eq(monthlyReportShares.token, token)).limit(1);
      const row = archived[0];
      if (!row || !shareable(row, now)) return null;
      return {
        id: row.id,
        projectId: row.projectId,
        period: row.period,
        token: row.token,
        snapshot: row.snapshot,
        createdAt: row.createdAt,
        updatedAt: row.createdAt,
        revokedAt: row.revokedAt,
        expiresAt: row.expiresAt,
      };
    },
    async revoke(projectId, period, now) {
      const current = await db
        .update(monthlyReports)
        .set({ revokedAt: now, updatedAt: now })
        .where(and(eq(monthlyReports.projectId, projectId), eq(monthlyReports.period, period), isNull(monthlyReports.revokedAt)))
        .returning();
      await db
        .update(monthlyReportShares)
        .set({ revokedAt: now })
        .where(and(eq(monthlyReportShares.projectId, projectId), eq(monthlyReportShares.period, period), isNull(monthlyReportShares.revokedAt)));
      const row = current[0];
      return row ? mapReport(row) : null;
    },
  };
}
