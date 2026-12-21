import { randomUUID } from "node:crypto";
import { isRankInsufficientFunds } from "@/lib/ranks/retry-mark";
import { RANK_RUNNING_GUARD_MS } from "@/lib/ranks/run";
import type {
  RankCheck,
  RankCheckDraft,
  RankCheckPatch,
  RankResult,
  RankResultDraft,
  RankStore,
  TrackedKeyword,
  TrackedKeywordDraft,
} from "@/lib/store/types";

function identity(row: { keyword: string; locationCode: number; device: string }): string {
  return `${row.keyword.trim().toLowerCase()}|${row.locationCode}|${row.device}`;
}

export function createMemoryRankStore() {
  const keywords: TrackedKeyword[] = [];
  const checks: RankCheck[] = [];
  const results: RankResult[] = [];

  const store: RankStore = {
    async listKeywords(projectId) {
      return keywords
        .filter((row) => row.projectId === projectId)
        .sort((a, b) => a.keyword.localeCompare(b.keyword) || a.device.localeCompare(b.device));
    },
    async replaceKeywords(projectId, rows: TrackedKeywordDraft[]) {
      const kept = new Map<string, TrackedKeyword>();
      for (const row of keywords) {
        if (row.projectId === projectId) kept.set(identity(row), row);
      }
      const next: TrackedKeyword[] = [];
      const seen = new Set<string>();
      for (const draft of rows) {
        if (draft.projectId !== projectId) throw new Error("Keyword project does not match.");
        const key = identity(draft);
        if (seen.has(key)) continue;
        seen.add(key);
        const existing = kept.get(key);
        if (existing) {
          next.push(existing);
          continue;
        }
        next.push({
          id: randomUUID(),
          projectId,
          keyword: draft.keyword.trim().toLowerCase().replace(/\s+/g, " "),
          locationCode: draft.locationCode,
          device: draft.device,
          createdAt: new Date(),
        });
      }
      for (let i = keywords.length - 1; i >= 0; i -= 1) {
        const row = keywords[i];
        if (row?.projectId === projectId) keywords.splice(i, 1);
      }
      keywords.push(...next);
      const live = new Set(next.map((row) => row.id));
      for (const result of results) {
        if (result.projectId === projectId && result.trackedKeywordId && !live.has(result.trackedKeywordId)) {
          result.trackedKeywordId = null;
        }
      }
      return store.listKeywords(projectId);
    },
    async createCheck(draft: RankCheckDraft) {
      const check: RankCheck = {
        id: randomUUID(),
        projectId: draft.projectId,
        status: "running",
        mode: draft.mode,
        keywordCount: 0,
        costUsd: 0,
        error: null,
        startedAt: draft.startedAt,
        finishedAt: null,
      };
      checks.push(check);
      return check;
    },
    async markRunning(projectId, checkId, now, guardMs = RANK_RUNNING_GUARD_MS) {
      const check = checks.find((item) => item.id === checkId && item.projectId === projectId);
      if (!check) return null;
      if (check.status === "running" && now.getTime() - check.startedAt.getTime() < guardMs) return null;
      check.status = "running";
      check.finishedAt = null;
      return check;
    },
    async claim402Retry(projectId, weekStart, weekEnd, mark) {
      const claimed: RankCheck[] = [];
      for (const check of checks) {
        if (check.projectId !== projectId || check.status !== "failed") continue;
        if (check.startedAt.getTime() < weekStart.getTime() || check.startedAt.getTime() >= weekEnd.getTime()) continue;
        if ((check.error ?? "").includes(mark) || !isRankInsufficientFunds(check.error)) continue;
        if (results.some((row) => row.projectId === projectId && row.checkId === check.id)) continue;
        check.error = `${check.error ?? ""}\n${mark}`.trim();
        claimed.push(check);
      }
      return claimed;
    },
    async finishCheck(projectId, checkId, patch: RankCheckPatch) {
      const check = checks.find((item) => item.id === checkId && item.projectId === projectId);
      if (!check) return null;
      Object.assign(check, patch);
      return check;
    },
    async latestCompleted(projectId) {
      return newestCompleted(checks.filter((check) => check.projectId === projectId && check.status === "completed"));
    },
    async previousCompleted(projectId, before) {
      return newestCompleted(
        checks.filter((check) => check.projectId === projectId && check.status === "completed" && check.startedAt.getTime() < before.getTime()),
      );
    },
    async listChecks(projectId, limit) {
      return checks
        .filter((check) => check.projectId === projectId)
        .sort((a, b) => b.startedAt.getTime() - a.startedAt.getTime())
        .slice(0, limit);
    },
    async insertResults(projectId, rows: RankResultDraft[]) {
      const saved: RankResult[] = [];
      for (const draft of rows) {
        if (draft.projectId !== projectId) throw new Error("Rank result project does not match.");
        const check = checks.find((item) => item.id === draft.checkId && item.projectId === projectId);
        if (!check) throw new Error("Rank check not found for this project.");
        const result: RankResult = { ...draft, id: randomUUID() };
        results.push(result);
        saved.push(result);
      }
      return saved;
    },
    async listResults(projectId, checkId) {
      return results
        .filter((row) => row.projectId === projectId && row.checkId === checkId)
        .sort((a, b) => a.keyword.localeCompare(b.keyword) || a.device.localeCompare(b.device) || a.role.localeCompare(b.role));
    },
    async completedChecksForProjects(projectIds) {
      const ids = new Set(projectIds);
      return checks.filter((check) => ids.has(check.projectId) && check.status === "completed");
    },
    async resultsForChecks(checkIds) {
      const ids = new Set(checkIds);
      return results.filter((row) => ids.has(row.checkId));
    },
  };

  return {
    store,
    drop(projectId: string) {
      for (let i = keywords.length - 1; i >= 0; i -= 1) if (keywords[i]?.projectId === projectId) keywords.splice(i, 1);
      for (let i = checks.length - 1; i >= 0; i -= 1) if (checks[i]?.projectId === projectId) checks.splice(i, 1);
      for (let i = results.length - 1; i >= 0; i -= 1) if (results[i]?.projectId === projectId) results.splice(i, 1);
    },
  };
}

function newestCompleted(rows: RankCheck[]): RankCheck | null {
  return rows.sort((a, b) => b.startedAt.getTime() - a.startedAt.getTime())[0] ?? null;
}
