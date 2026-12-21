import { randomBytes, randomUUID } from "node:crypto";
import type { MonthlyReportRecord, MonthlyReportStore } from "@/lib/store/types";

function shareable(row: MonthlyReportRecord, now: Date): boolean {
  if (row.revokedAt) return false;
  if (row.expiresAt && row.expiresAt.getTime() <= now.getTime()) return false;
  return true;
}

export function createMemoryMonthlyReportStore(): { store: MonthlyReportStore; drop(projectId: string): void } {
  const live: MonthlyReportRecord[] = [];
  const frozen: MonthlyReportRecord[] = [];

  const store: MonthlyReportStore = {
    async upsert(input) {
      const index = live.findIndex((row) => row.projectId === input.projectId && row.period === input.period);
      const current = index >= 0 ? live[index] : null;
      if (current) {
        frozen.push({ ...current });
        const next: MonthlyReportRecord = {
          ...current,
          token: randomBytes(18).toString("base64url"),
          snapshot: input.snapshot,
          createdAt: input.now,
          updatedAt: input.now,
          revokedAt: null,
          expiresAt: input.expiresAt ?? null,
        };
        live[index] = next;
        return next;
      }
      const created: MonthlyReportRecord = {
        id: randomUUID(),
        projectId: input.projectId,
        period: input.period,
        token: randomBytes(18).toString("base64url"),
        snapshot: input.snapshot,
        createdAt: input.now,
        updatedAt: input.now,
        revokedAt: null,
        expiresAt: input.expiresAt ?? null,
      };
      live.push(created);
      return created;
    },
    async getByProjectPeriod(projectId, period) {
      return live.find((row) => row.projectId === projectId && row.period === period && row.revokedAt === null) ?? null;
    },
    async getByToken(token, now = new Date()) {
      const row = live.find((item) => item.token === token) ?? frozen.find((item) => item.token === token) ?? null;
      if (!row || !shareable(row, now)) return null;
      return row;
    },
    async revoke(projectId, period, now) {
      const rows = [...live, ...frozen].filter((row) => row.projectId === projectId && row.period === period && row.revokedAt === null);
      if (rows.length === 0) return null;
      for (const row of rows) {
        row.revokedAt = now;
        row.updatedAt = now;
      }
      return rows.find((row) => live.some((item) => item.id === row.id)) ?? rows[0] ?? null;
    },
  };

  return {
    store,
    drop(projectId: string) {
      for (const rows of [live, frozen]) {
        for (let index = rows.length - 1; index >= 0; index -= 1) {
          if (rows[index]?.projectId === projectId) rows.splice(index, 1);
        }
      }
    },
  };
}
