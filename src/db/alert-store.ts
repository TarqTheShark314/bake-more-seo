import { noticeBody } from "@/lib/audits/stored-text";
import { and, desc, eq, getTableColumns, inArray, like, sql } from "drizzle-orm";
import type { PostgresJsDatabase } from "drizzle-orm/postgres-js";
import * as schema from "@/db/schema";
import { alertSettings, notifications } from "@/db/schema";
import { defaultAlertSettings } from "@/lib/store/alert-memory";
import type { AlertKind, AlertSettings, AlertStore, Notification, NotificationDraft } from "@/lib/store/types";

type Database = PostgresJsDatabase<typeof schema>;

// noticeBody reads at most the first 20,000 characters, so the cut in SQL gives the same text without the rest.
const { body: _noticeBody, ...noticeBase } = getTableColumns(notifications);
const noticeColumns = { ...noticeBase, body: sql<string>`left(${notifications.body}, 20000)` };

function money(value: string | number | null | undefined, fallback: number): number {
  if (value === null || value === undefined) return fallback;
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function mapSettings(row: typeof alertSettings.$inferSelect): AlertSettings {
  return {
    projectId: row.projectId,
    rankDropPositions: row.rankDropPositions,
    healthDropPoints: money(row.healthDropPoints, 5),
    trafficDropPct: money(row.trafficDropPct, 20),
    updatedAt: row.updatedAt,
  };
}

function mapNotice(row: typeof notifications.$inferSelect): Notification {
  return {
    id: row.id,
    projectId: row.projectId,
    kind: row.kind as AlertKind,
    fingerprint: row.fingerprint,
    title: row.title,
    body: noticeBody(row.body),
    createdAt: row.createdAt,
    readAt: row.readAt,
  };
}

export function createPostgresAlertStore(db: Database): AlertStore {
  return {
    async getSettings(projectId) {
      const rows = await db.select().from(alertSettings).where(eq(alertSettings.projectId, projectId)).limit(1);
      return rows[0] ? mapSettings(rows[0]) : defaultAlertSettings(projectId);
    },
    async saveSettings(input) {
      const updatedAt = input.updatedAt ?? new Date();
      const values = {
        projectId: input.projectId,
        rankDropPositions: input.rankDropPositions,
        healthDropPoints: input.healthDropPoints.toFixed(2),
        trafficDropPct: input.trafficDropPct.toFixed(2),
        updatedAt,
      };
      const rows = await db
        .insert(alertSettings)
        .values(values)
        .onConflictDoUpdate({ target: alertSettings.projectId, set: values })
        .returning();
      const row = rows[0];
      if (!row) throw new Error("Could not save alert settings.");
      return mapSettings(row);
    },
    async listNotifications(projectIds, limit) {
      if (projectIds.length === 0) return [];
      const rows = await db
        .select(noticeColumns)
        .from(notifications)
        .where(inArray(notifications.projectId, [...projectIds]))
        .orderBy(desc(notifications.createdAt))
        .limit(limit);
      return rows.map(mapNotice);
    },
    async listByFingerprints(projectId, fingerprints) {
      if (fingerprints.length === 0) return [];
      const rows = await db
        .select(noticeColumns)
        .from(notifications)
        .where(and(eq(notifications.projectId, projectId), inArray(notifications.fingerprint, [...fingerprints])))
        .orderBy(desc(notifications.createdAt));
      return rows.map(mapNotice);
    },
    async findByFingerprint(projectId, fingerprint) {
      const rows = await db
        .select(noticeColumns)
        .from(notifications)
        .where(and(eq(notifications.projectId, projectId), eq(notifications.fingerprint, fingerprint)))
        .limit(1);
      return rows[0] ? mapNotice(rows[0]) : null;
    },
    async insertNotification(draft: NotificationDraft) {
      const rows = await db
        .insert(notifications)
        .values({
          projectId: draft.projectId,
          kind: draft.kind,
          fingerprint: draft.fingerprint,
          title: draft.title,
          body: noticeBody(draft.body),
          createdAt: draft.createdAt ?? new Date(),
        })
        .onConflictDoNothing({ target: [notifications.projectId, notifications.fingerprint] })
        .returning();
      return rows[0] ? mapNotice(rows[0]) : null;
    },
    async updateByFingerprint(projectId, fingerprint, patch) {
      const rows = await db
        .update(notifications)
        .set({ title: patch.title, body: noticeBody(patch.body), createdAt: patch.createdAt, readAt: patch.readAt })
        .where(and(eq(notifications.projectId, projectId), eq(notifications.fingerprint, fingerprint)))
        .returning();
      return rows[0] ? mapNotice(rows[0]) : null;
    },
    async deleteByFingerprint(projectId, fingerprint) {
      const rows = await db
        .delete(notifications)
        .where(and(eq(notifications.projectId, projectId), eq(notifications.fingerprint, fingerprint)))
        .returning({ id: notifications.id });
      return rows.length > 0;
    },
    async deleteByFingerprintPrefix(projectId, prefix) {
      if (prefix.length < 3) return 0;
      const pattern = `${prefix.replaceAll("\\", "\\\\").replaceAll("%", "\\%").replaceAll("_", "\\_")}%`;
      const rows = await db
        .delete(notifications)
        .where(and(eq(notifications.projectId, projectId), like(notifications.fingerprint, pattern)))
        .returning({ id: notifications.id });
      return rows.length;
    },
    async markRead(projectId, id, readAt) {
      const rows = await db
        .update(notifications)
        .set({ readAt })
        .where(and(eq(notifications.projectId, projectId), eq(notifications.id, id)))
        .returning();
      return rows[0] ? mapNotice(rows[0]) : null;
    },
  };
}
