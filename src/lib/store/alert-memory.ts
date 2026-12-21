import { noticeBody } from "@/lib/audits/stored-text";
import { randomUUID } from "node:crypto";
import { DEFAULT_HEALTH_DROP_POINTS, DEFAULT_RANK_DROP_POSITIONS, DEFAULT_TRAFFIC_DROP_PCT } from "@/lib/alerts/rules";
import type { AlertSettings, AlertStore, Notification, NotificationDraft } from "@/lib/store/types";

export function defaultAlertSettings(projectId: string, now = new Date(0)): AlertSettings {
  return {
    projectId,
    rankDropPositions: DEFAULT_RANK_DROP_POSITIONS,
    healthDropPoints: DEFAULT_HEALTH_DROP_POINTS,
    trafficDropPct: DEFAULT_TRAFFIC_DROP_PCT,
    updatedAt: now,
  };
}

export function createMemoryAlertStore() {
  const settings = new Map<string, AlertSettings>();
  const notices: Notification[] = [];

  const store: AlertStore = {
    async getSettings(projectId) {
      return settings.get(projectId) ?? defaultAlertSettings(projectId);
    },
    async saveSettings(input) {
      const saved: AlertSettings = { ...input, updatedAt: input.updatedAt ?? new Date() };
      settings.set(input.projectId, saved);
      return saved;
    },
    async listNotifications(projectIds, limit) {
      const allowed = new Set(projectIds);
      return notices
        .filter((notice) => allowed.has(notice.projectId))
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
        .slice(0, limit);
    },
    async listByFingerprints(projectId, fingerprints) {
      const allowed = new Set(fingerprints);
      return notices
        .filter((notice) => notice.projectId === projectId && allowed.has(notice.fingerprint))
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    },
    async findByFingerprint(projectId, fingerprint) {
      return notices.find((notice) => notice.projectId === projectId && notice.fingerprint === fingerprint) ?? null;
    },
    async insertNotification(draft: NotificationDraft) {
      if (notices.some((notice) => notice.projectId === draft.projectId && notice.fingerprint === draft.fingerprint)) return null;
      const saved: Notification = {
        id: randomUUID(),
        projectId: draft.projectId,
        kind: draft.kind,
        fingerprint: draft.fingerprint,
        title: draft.title,
        body: noticeBody(draft.body),
        createdAt: draft.createdAt ?? new Date(),
        readAt: null,
      };
      notices.push(saved);
      return saved;
    },
    async updateByFingerprint(projectId, fingerprint, patch) {
      const notice = notices.find((item) => item.projectId === projectId && item.fingerprint === fingerprint);
      if (!notice) return null;
      notice.title = patch.title;
      notice.body = patch.body;
      notice.createdAt = patch.createdAt;
      notice.readAt = patch.readAt;
      return notice;
    },
    async deleteByFingerprint(projectId, fingerprint) {
      const index = notices.findIndex((item) => item.projectId === projectId && item.fingerprint === fingerprint);
      if (index < 0) return false;
      notices.splice(index, 1);
      return true;
    },
    async deleteByFingerprintPrefix(projectId, prefix) {
      if (prefix.length < 3) return 0;
      let removed = 0;
      for (let index = notices.length - 1; index >= 0; index -= 1) {
        const notice = notices[index];
        if (notice?.projectId === projectId && notice.fingerprint.startsWith(prefix)) {
          notices.splice(index, 1);
          removed += 1;
        }
      }
      return removed;
    },
    async markRead(projectId, id, readAt) {
      const notice = notices.find((item) => item.id === id && item.projectId === projectId);
      if (!notice) return null;
      notice.readAt = readAt;
      return notice;
    },
  };

  return {
    store,
    drop(projectId: string) {
      settings.delete(projectId);
      for (let index = notices.length - 1; index >= 0; index -= 1) {
        if (notices[index]?.projectId === projectId) notices.splice(index, 1);
      }
    },
  };
}
