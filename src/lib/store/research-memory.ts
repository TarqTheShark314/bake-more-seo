import { randomUUID } from "node:crypto";
import type {
  GscConnection,
  GscRowSource,
  GscSnapshotDraft,
  GscSnapshotRow,
  GscStore,
  GscSyncStatus,
  KeywordGapItemDraft,
  KeywordGapItemRow,
  KeywordGapRun,
  KeywordGapStore,
} from "@/lib/store/types";

function gscSource(source: GscRowSource | undefined): GscRowSource {
  return source === "demo" || source === "live" || source === "manual" ? source : "manual";
}

export function createMemoryResearchStores() {
  const gscRows = new Map<string, GscSnapshotRow>();
  const connections = new Map<string, GscConnection>();
  const runs = new Map<string, KeywordGapRun>();
  const items = new Map<string, KeywordGapItemRow[]>();

  function gscKey(projectId: string, period: string, query: string, page: string | null) {
    return `${projectId}:${period}:${query}:${page ?? ""}`;
  }

  function writeGsc(projectId: string, period: string, row: GscSnapshotDraft) {
    const key = gscKey(projectId, period, row.query, row.page);
    const current = gscRows.get(key);
    gscRows.set(key, {
      id: current?.id ?? randomUUID(),
      projectId,
      period,
      query: row.query,
      page: row.page,
      clicks: row.clicks,
      impressions: row.impressions,
      ctr: row.ctr,
      position: row.position,
      source: gscSource(row.source),
    });
  }

  const gsc: GscStore = {
    async upsertRows(projectId, period, rows: GscSnapshotDraft[]) {
      for (const row of rows) writeGsc(projectId, period, row);
      return rows.length;
    },
    async replaceRows(projectId, batches) {
      await this.deleteRows(projectId);
      let count = 0;
      for (const batch of batches) {
        for (const row of batch.rows) {
          writeGsc(projectId, batch.period, row);
          count += 1;
        }
      }
      return count;
    },
    async deleteRows(projectId, ids) {
      if (ids && ids.length === 0) return 0;
      const idSet = ids ? new Set(ids) : null;
      let removed = 0;
      for (const [key, row] of gscRows) {
        if (row.projectId !== projectId) continue;
        if (idSet && !idSet.has(row.id)) continue;
        gscRows.delete(key);
        removed += 1;
      }
      return removed;
    },
    async listPeriod(projectId, period) {
      return [...gscRows.values()].filter((row) => row.projectId === projectId && row.period === period);
    },
    async listProject(projectId) {
      return [...gscRows.values()].filter((row) => row.projectId === projectId);
    },
    async latestPeriod(projectId) {
      const periods = [...gscRows.values()].filter((row) => row.projectId === projectId).map((row) => row.period);
      periods.sort((a, b) => b.localeCompare(a));
      return periods[0] ?? null;
    },
    async countRows(projectId) {
      return [...gscRows.values()].filter((row) => row.projectId === projectId).length;
    },
    async saveConnection(projectId, refreshToken, now) {
      connections.set(projectId, {
        projectId,
        refreshToken,
        updatedAt: now,
        lastSyncAt: null,
        lastSyncStatus: null,
        lastSyncError: null,
      });
    },
    async getConnection(projectId) {
      const row = connections.get(projectId);
      return row ? { ...row } : null;
    },
    async listConnections() {
      return [...connections.values()].map((row) => ({ ...row }));
    },
    async saveSync(projectId, status: GscSyncStatus, error, at) {
      const current = connections.get(projectId);
      if (!current) return;
      connections.set(projectId, { ...current, lastSyncAt: at ?? current.lastSyncAt, lastSyncStatus: status, lastSyncError: error });
    },
  };

  function pack(run: KeywordGapRun | undefined, projectId: string) {
    if (!run || run.projectId !== projectId) return null;
    return { ...run, items: items.get(run.id) ?? [] };
  }

  const keywordGaps: KeywordGapStore = {
    async insertRun(input) {
      const seen = new Set<string>();
      for (const item of input.items) {
        const key = `${item.list}:${item.keyword.toLowerCase()}`;
        if (seen.has(key)) throw new Error("Duplicate keyword in this gap run.");
        seen.add(key);
      }
      const run: KeywordGapRun = {
        id: randomUUID(),
        projectId: input.projectId,
        competitors: [...input.competitors],
        locationCode: input.locationCode,
        languageCode: input.languageCode,
        limit: input.limit,
        createdAt: input.createdAt,
      };
      const saved: KeywordGapItemRow[] = input.items.map((item: KeywordGapItemDraft) => ({
        ...item,
        id: randomUUID(),
        runId: run.id,
        projectId: input.projectId,
        competitors: item.competitors.map((competitor) => ({ ...competitor })),
      }));
      runs.set(run.id, run);
      items.set(run.id, saved);
      return { ...run, items: saved };
    },
    async latestRun(projectId) {
      const owned = [...runs.values()].filter((run) => run.projectId === projectId);
      owned.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
      return pack(owned[0], projectId);
    },
    async listRuns(projectId, limit) {
      const owned = [...runs.values()].filter((run) => run.projectId === projectId);
      owned.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
      return owned.slice(0, limit).flatMap((run) => {
        const packed = pack(run, projectId);
        return packed ? [packed] : [];
      });
    },
    async getRun(projectId, runId) {
      return pack(runs.get(runId), projectId);
    },
  };

  return {
    gsc,
    keywordGaps,
    drop(projectId: string) {
      for (const [key, row] of gscRows) {
        if (row.projectId === projectId) gscRows.delete(key);
      }
      connections.delete(projectId);
      for (const [runId, run] of runs) {
        if (run.projectId === projectId) {
          runs.delete(runId);
          items.delete(runId);
        }
      }
    },
  };
}
