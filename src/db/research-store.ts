import { and, count, desc, eq, inArray, sql } from "drizzle-orm";
import { getDb } from "@/db/client";
import { gscConnections, gscQuerySnapshots, keywordGapItems, keywordGapRuns } from "@/db/schema";
import type {
  GscConnection,
  GscRowSource,
  GscSnapshotDraft,
  GscSnapshotRow,
  GscStore,
  GscSyncStatus,
  KeywordGapItemRow,
  KeywordGapRun,
  KeywordGapStore,
} from "@/lib/store/types";

function num(value: string | number | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function textNum(value: number | null): string | null {
  return value === null ? null : String(value);
}

function gscSource(value: string | null | undefined): GscRowSource {
  if (value === "demo" || value === "live" || value === "manual") return value;
  return "manual";
}

function syncStatus(value: string | null | undefined): GscSyncStatus | null {
  if (value === "ok" || value === "empty" || value === "error" || value === "loading") return value;
  return null;
}

export function createPostgresResearchStores(): { gsc: GscStore; keywordGaps: KeywordGapStore } {
  const db = getDb();

  function mapGsc(row: typeof gscQuerySnapshots.$inferSelect): GscSnapshotRow {
    return {
      id: row.id,
      projectId: row.projectId,
      period: row.period,
      query: row.query,
      page: row.page,
      clicks: row.clicks,
      impressions: row.impressions,
      ctr: num(row.ctr) ?? 0,
      position: num(row.position) ?? 0,
      source: gscSource(row.source),
    };
  }

  function mapConnection(row: typeof gscConnections.$inferSelect): GscConnection {
    return {
      projectId: row.projectId,
      refreshToken: row.refreshToken,
      updatedAt: row.updatedAt,
      lastSyncAt: row.lastSyncAt,
      lastSyncStatus: syncStatus(row.lastSyncStatus),
      lastSyncError: row.lastSyncError,
    };
  }

  const GSC_INSERT_CHUNK = 500;

  function dedupeGscRows(rows: GscSnapshotDraft[]): GscSnapshotDraft[] {
    const byKey = new Map<string, GscSnapshotDraft>();
    for (const row of rows) byKey.set(`${row.query}\0${row.page ?? ""}`, row);
    return [...byKey.values()];
  }

  async function insertGscChunk(
    executor: { execute: typeof db.execute },
    projectId: string,
    period: string,
    rows: GscSnapshotDraft[],
  ) {
    const values = sql.join(
      rows.map((row) => {
        const source = gscSource(row.source);
        return sql`(${projectId}, ${period}, ${row.query}, ${row.page}, ${row.clicks}, ${row.impressions}, ${row.ctr}, ${row.position}, ${source})`;
      }),
      sql`, `,
    );
    await executor.execute(sql`
      insert into gsc_query_snapshots (project_id, period, query, page, clicks, impressions, ctr, position, source)
      values ${values}
      on conflict (project_id, period, query, (coalesce(page, '')))
      do update set clicks = excluded.clicks, impressions = excluded.impressions, ctr = excluded.ctr, position = excluded.position, source = excluded.source
    `);
  }

  async function insertGscRow(projectId: string, period: string, row: GscSnapshotDraft) {
    await insertGscChunk(db, projectId, period, [row]);
  }

  function mapItem(row: typeof keywordGapItems.$inferSelect): KeywordGapItemRow {
    return {
      id: row.id,
      runId: row.runId,
      projectId: row.projectId,
      list: row.list === "weak" ? "weak" : "missing",
      keyword: row.keyword,
      searchVolume: row.searchVolume,
      keywordDifficulty: num(row.keywordDifficulty),
      intent: row.intent,
      ourPosition: row.ourPosition,
      bestCompetitor: row.bestCompetitor,
      bestCompetitorPosition: row.bestCompetitorPosition,
      competitors: row.competitors ?? [],
      score: num(row.score),
    };
  }

  function mapRun(row: typeof keywordGapRuns.$inferSelect): KeywordGapRun {
    return {
      id: row.id,
      projectId: row.projectId,
      competitors: row.competitors ?? [],
      locationCode: row.locationCode,
      languageCode: row.languageCode,
      limit: row.limit,
      createdAt: row.createdAt,
    };
  }

  const gsc: GscStore = {
    async upsertRows(projectId, period, rows: GscSnapshotDraft[]) {
      for (const row of rows) await insertGscRow(projectId, period, row);
      return rows.length;
    },
    async replaceRows(projectId, batches) {
      return db.transaction(async (tx) => {
        await tx.delete(gscQuerySnapshots).where(eq(gscQuerySnapshots.projectId, projectId));
        let written = 0;
        for (const batch of batches) {
          const rows = dedupeGscRows(batch.rows);
          for (let index = 0; index < rows.length; index += GSC_INSERT_CHUNK) {
            const chunk = rows.slice(index, index + GSC_INSERT_CHUNK);
            if (chunk.length === 0) continue;
            await insertGscChunk(tx, projectId, batch.period, chunk);
            written += chunk.length;
          }
        }
        return written;
      });
    },
    async deleteRows(projectId, ids) {
      if (ids && ids.length === 0) return 0;
      if (!ids) {
        const removed = await db.delete(gscQuerySnapshots).where(eq(gscQuerySnapshots.projectId, projectId)).returning({ id: gscQuerySnapshots.id });
        return removed.length;
      }
      const removed = await db
        .delete(gscQuerySnapshots)
        .where(and(eq(gscQuerySnapshots.projectId, projectId), inArray(gscQuerySnapshots.id, [...ids])))
        .returning({ id: gscQuerySnapshots.id });
      return removed.length;
    },
    async listPeriod(projectId, period) {
      const rows = await db.select().from(gscQuerySnapshots).where(eq(gscQuerySnapshots.projectId, projectId));
      return rows.filter((row) => row.period === period).map(mapGsc);
    },
    async listProject(projectId) {
      const rows = await db.select().from(gscQuerySnapshots).where(eq(gscQuerySnapshots.projectId, projectId));
      return rows.map(mapGsc);
    },
    async latestPeriod(projectId) {
      const rows = await db.select({ period: gscQuerySnapshots.period }).from(gscQuerySnapshots).where(eq(gscQuerySnapshots.projectId, projectId));
      const periods = [...new Set(rows.map((row) => row.period))];
      periods.sort((a, b) => b.localeCompare(a));
      return periods[0] ?? null;
    },
    async countRows(projectId) {
      const rows = await db.select({ value: count() }).from(gscQuerySnapshots).where(eq(gscQuerySnapshots.projectId, projectId));
      return Number(rows[0]?.value ?? 0);
    },
    async saveConnection(projectId, refreshToken, now) {
      await db
        .insert(gscConnections)
        .values({ projectId, refreshToken, updatedAt: now })
        .onConflictDoUpdate({
          target: gscConnections.projectId,
          set: { refreshToken, updatedAt: now, lastSyncAt: null, lastSyncStatus: null, lastSyncError: null },
        });
    },
    async getConnection(projectId) {
      const rows = await db.select().from(gscConnections).where(eq(gscConnections.projectId, projectId)).limit(1);
      const row = rows[0];
      return row ? mapConnection(row) : null;
    },
    async listConnections() {
      const rows = await db.select().from(gscConnections);
      return rows.map(mapConnection);
    },
    async saveSync(projectId, status, error, at) {
      await db
        .update(gscConnections)
        .set(at ? { lastSyncAt: at, lastSyncStatus: status, lastSyncError: error } : { lastSyncStatus: status, lastSyncError: error })
        .where(eq(gscConnections.projectId, projectId));
    },
  };

  const keywordGaps: KeywordGapStore = {
    async insertRun(input) {
      return db.transaction(async (tx) => {
        const inserted = await tx
          .insert(keywordGapRuns)
          .values({
            projectId: input.projectId,
            competitors: input.competitors,
            locationCode: input.locationCode,
            languageCode: input.languageCode,
            limit: input.limit,
            createdAt: input.createdAt,
          })
          .returning();
        const run = inserted[0];
        if (!run) throw new Error("Could not save the keyword gap.");
        if (input.items.length > 0) {
          await tx.insert(keywordGapItems).values(
            input.items.map((item) => ({
              runId: run.id,
              projectId: input.projectId,
              list: item.list,
              keyword: item.keyword,
              searchVolume: item.searchVolume,
              keywordDifficulty: textNum(item.keywordDifficulty),
              intent: item.intent,
              ourPosition: item.ourPosition,
              bestCompetitor: item.bestCompetitor,
              bestCompetitorPosition: item.bestCompetitorPosition,
              competitors: item.competitors,
              score: textNum(item.score),
            })),
          );
        }
        const saved = await tx
          .select()
          .from(keywordGapItems)
          .where(and(eq(keywordGapItems.projectId, input.projectId), eq(keywordGapItems.runId, run.id)));
        return { ...mapRun(run), items: saved.map(mapItem) };
      });
    },
    async latestRun(projectId) {
      const rows = await this.listRuns(projectId, 1);
      return rows[0] ?? null;
    },
    async listRuns(projectId, limit) {
      const rows = await db
        .select()
        .from(keywordGapRuns)
        .where(eq(keywordGapRuns.projectId, projectId))
        .orderBy(desc(keywordGapRuns.createdAt))
        .limit(limit);
      if (rows.length === 0) return [];
      const saved = await db
        .select()
        .from(keywordGapItems)
        .where(and(eq(keywordGapItems.projectId, projectId), inArray(keywordGapItems.runId, rows.map((run) => run.id))));
      return rows.map((run) => ({ ...mapRun(run), items: saved.filter((item) => item.runId === run.id).map(mapItem) }));
    },
    async getRun(projectId, runId) {
      const rows = await db.select().from(keywordGapRuns).where(eq(keywordGapRuns.id, runId)).limit(1);
      const run = rows[0];
      if (!run || run.projectId !== projectId) return null;
      const saved = await db
        .select()
        .from(keywordGapItems)
        .where(and(eq(keywordGapItems.projectId, projectId), eq(keywordGapItems.runId, run.id)));
      return { ...mapRun(run), items: saved.map(mapItem) };
    },
  };

  return { gsc, keywordGaps };
}
