import { and, asc, desc, eq, gte, inArray, lt, notExists, sql } from "drizzle-orm";
import type { PostgresJsDatabase } from "drizzle-orm/postgres-js";
import * as schema from "@/db/schema";
import { rankChecks, rankResults, trackedKeywords } from "@/db/schema";
import { roundUsd } from "@/lib/cost/money";
import { RANK_RUNNING_GUARD_MS } from "@/lib/ranks/run";
import type { RankDevice, SerpFeatures } from "@/lib/ranks/types";
import type {
  RankCheck,
  RankCheckPatch,
  RankResult,
  RankResultDraft,
  RankStore,
  TrackedKeyword,
  TrackedKeywordDraft,
} from "@/lib/store/types";

type Database = PostgresJsDatabase<typeof schema>;

function asDevice(value: string): RankDevice {
  return value === "mobile" ? "mobile" : "desktop";
}

function asMode(value: string): "mock" | "live" {
  return value === "live" ? "live" : "mock";
}

function asStatus(value: string): RankCheck["status"] {
  if (value === "completed" || value === "failed" || value === "running") return value;
  return "failed";
}

function asRole(value: string): "primary" | "competitor" {
  return value === "competitor" ? "competitor" : "primary";
}

function money(value: string | number | null | undefined): number {
  const parsed = typeof value === "number" ? value : Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
}

function mapKeyword(row: typeof trackedKeywords.$inferSelect): TrackedKeyword {
  return {
    id: row.id,
    projectId: row.projectId,
    keyword: row.keyword,
    locationCode: row.locationCode,
    device: asDevice(row.device),
    createdAt: row.createdAt,
  };
}

function mapCheck(row: typeof rankChecks.$inferSelect): RankCheck {
  return {
    id: row.id,
    projectId: row.projectId,
    status: asStatus(row.status),
    mode: asMode(row.mode),
    keywordCount: row.keywordCount,
    costUsd: money(row.costUsd),
    error: row.error,
    startedAt: row.startedAt,
    finishedAt: row.finishedAt,
  };
}

function featuresOf(row: typeof rankResults.$inferSelect): SerpFeatures {
  return {
    aio: row.aio,
    snippet: row.snippet,
    localPack: row.localPack,
    paa: row.paa,
    aioCitedUrl: row.aioCitedUrl,
  };
}

function mapResult(row: typeof rankResults.$inferSelect): RankResult {
  return {
    id: row.id,
    projectId: row.projectId,
    checkId: row.checkId,
    trackedKeywordId: row.trackedKeywordId,
    keyword: row.keyword,
    locationCode: row.locationCode,
    device: asDevice(row.device),
    domain: row.domain,
    role: asRole(row.role),
    rank: row.rank,
    url: row.url,
    organicCount: row.organicCount,
    serpTop: row.serpTop ?? [],
    features: featuresOf(row),
  };
}

function keywordIdentity(row: { keyword: string; locationCode: number; device: string }): string {
  return `${row.keyword.trim().toLowerCase()}|${row.locationCode}|${row.device}`;
}

export function createPostgresRankStore(db: Database): RankStore {
  return {
    async listKeywords(projectId) {
      const rows = await db
        .select()
        .from(trackedKeywords)
        .where(eq(trackedKeywords.projectId, projectId))
        .orderBy(asc(trackedKeywords.keyword), asc(trackedKeywords.device));
      return rows.map(mapKeyword);
    },
    async replaceKeywords(projectId, rows: TrackedKeywordDraft[]) {
      const existing = await db.select().from(trackedKeywords).where(eq(trackedKeywords.projectId, projectId));
      const byKey = new Map(existing.map((row) => [keywordIdentity(row), row]));
      const seen = new Set<string>();
      const keepIds: string[] = [];
      for (const draft of rows) {
        if (draft.projectId !== projectId) throw new Error("Keyword project does not match.");
        const keyword = draft.keyword.trim().toLowerCase().replace(/\s+/g, " ");
        const key = keywordIdentity({ keyword, locationCode: draft.locationCode, device: draft.device });
        if (seen.has(key)) continue;
        seen.add(key);
        const current = byKey.get(key);
        if (current) {
          keepIds.push(current.id);
          continue;
        }
        const inserted = await db
          .insert(trackedKeywords)
          .values({
            projectId,
            keyword,
            locationCode: draft.locationCode,
            device: draft.device,
          })
          .returning({ id: trackedKeywords.id });
        const id = inserted[0]?.id;
        if (id) keepIds.push(id);
      }
      const remove = existing.filter((row) => !keepIds.includes(row.id)).map((row) => row.id);
      if (remove.length > 0) {
        for (const id of remove) {
          await db.delete(trackedKeywords).where(and(eq(trackedKeywords.id, id), eq(trackedKeywords.projectId, projectId)));
        }
      }
      return this.listKeywords(projectId);
    },
    async createCheck(draft) {
      const rows = await db
        .insert(rankChecks)
        .values({
          projectId: draft.projectId,
          status: "running",
          mode: draft.mode,
          startedAt: draft.startedAt,
        })
        .returning();
      const row = rows[0];
      if (!row) throw new Error("Could not start the rank check.");
      return mapCheck(row);
    },
    async markRunning(projectId, checkId, now, guardMs = RANK_RUNNING_GUARD_MS) {
      const guardSeconds = Math.max(1, Math.trunc(guardMs / 1000));
      const claimed = await db
        .update(rankChecks)
        .set({ status: "running", finishedAt: null })
        .where(and(eq(rankChecks.id, checkId), eq(rankChecks.projectId, projectId), sql`${rankChecks.status} <> 'running'`))
        .returning();
      if (claimed[0]) return mapCheck(claimed[0]);
      const rows = await db
        .update(rankChecks)
        .set({ status: "running", finishedAt: null })
        .where(
          and(
            eq(rankChecks.id, checkId),
            eq(rankChecks.projectId, projectId),
            eq(rankChecks.status, "running"),
            sql`${rankChecks.startedAt} < ${now.toISOString()}::timestamptz - make_interval(secs => ${guardSeconds}::int)`,
          ),
        )
        .returning();
      return rows[0] ? mapCheck(rows[0]) : null;
    },
    async claim402Retry(projectId, weekStart, weekEnd, mark) {
      const rows = await db
        .update(rankChecks)
        .set({
          error: sql`case when ${rankChecks.error} is null or btrim(${rankChecks.error}) = '' then ${mark}::text else ${rankChecks.error} || chr(10) || ${mark}::text end`,
        })
        .where(
          and(
            eq(rankChecks.projectId, projectId),
            eq(rankChecks.status, "failed"),
            gte(rankChecks.startedAt, weekStart),
            lt(rankChecks.startedAt, weekEnd),
            sql`position(${mark}::text in coalesce(${rankChecks.error}, '')) = 0`,
            sql`(coalesce(${rankChecks.error}, '') ~* 'HTTP 402' or coalesce(${rankChecks.error}, '') ~* 'insufficient funds')`,
            notExists(db.select({ id: rankResults.id }).from(rankResults).where(eq(rankResults.checkId, rankChecks.id))),
          ),
        )
        .returning();
      return rows.map(mapCheck);
    },
    async finishCheck(projectId, checkId, patch: RankCheckPatch) {
      const rows = await db
        .update(rankChecks)
        .set({
          status: patch.status,
          keywordCount: patch.keywordCount,
          costUsd: roundUsd(patch.costUsd).toFixed(6),
          error: patch.error,
          finishedAt: patch.finishedAt,
        })
        .where(and(eq(rankChecks.id, checkId), eq(rankChecks.projectId, projectId)))
        .returning();
      return rows[0] ? mapCheck(rows[0]) : null;
    },
    async latestCompleted(projectId) {
      const rows = await db
        .select()
        .from(rankChecks)
        .where(and(eq(rankChecks.projectId, projectId), eq(rankChecks.status, "completed")))
        .orderBy(desc(rankChecks.startedAt))
        .limit(1);
      return rows[0] ? mapCheck(rows[0]) : null;
    },
    async previousCompleted(projectId, before) {
      const rows = await db
        .select()
        .from(rankChecks)
        .where(and(eq(rankChecks.projectId, projectId), eq(rankChecks.status, "completed"), lt(rankChecks.startedAt, before)))
        .orderBy(desc(rankChecks.startedAt))
        .limit(1);
      return rows[0] ? mapCheck(rows[0]) : null;
    },
    async listChecks(projectId, limit) {
      const rows = await db.select().from(rankChecks).where(eq(rankChecks.projectId, projectId)).orderBy(desc(rankChecks.startedAt)).limit(limit);
      return rows.map(mapCheck);
    },
    async insertResults(projectId, rows: RankResultDraft[]) {
      if (rows.length === 0) return [];
      const inserted = await db
        .insert(rankResults)
        .values(
          rows.map((draft) => {
            if (draft.projectId !== projectId) throw new Error("Rank result project does not match.");
            return {
              projectId,
              checkId: draft.checkId,
              trackedKeywordId: draft.trackedKeywordId,
              keyword: draft.keyword,
              locationCode: draft.locationCode,
              device: draft.device,
              domain: draft.domain,
              role: draft.role,
              rank: draft.rank,
              url: draft.url,
              organicCount: draft.organicCount,
              serpTop: draft.serpTop ?? [],
              aio: draft.features.aio,
              snippet: draft.features.snippet,
              localPack: draft.features.localPack,
              paa: draft.features.paa,
              aioCitedUrl: draft.features.aioCitedUrl,
            };
          }),
        )
        .returning();
      return inserted.map(mapResult);
    },
    async listResults(projectId, checkId) {
      const rows = await db
        .select()
        .from(rankResults)
        .where(and(eq(rankResults.projectId, projectId), eq(rankResults.checkId, checkId)))
        .orderBy(asc(rankResults.keyword), asc(rankResults.device), asc(rankResults.role));
      return rows.map(mapResult);
    },
    async completedChecksForProjects(projectIds) {
      if (projectIds.length === 0) return [];
      const rows = await db
        .select({
          id: rankChecks.id,
          projectId: rankChecks.projectId,
          status: rankChecks.status,
          mode: rankChecks.mode,
          keywordCount: rankChecks.keywordCount,
          costUsd: rankChecks.costUsd,
          error: rankChecks.error,
          startedAt: rankChecks.startedAt,
          finishedAt: rankChecks.finishedAt,
        })
        .from(rankChecks)
        .where(and(inArray(rankChecks.projectId, [...projectIds]), eq(rankChecks.status, "completed")));
      return rows.map(mapCheck);
    },
    async resultsForChecks(checkIds) {
      if (checkIds.length === 0) return [];
      const rows = await db
        .select({
          id: rankResults.id,
          projectId: rankResults.projectId,
          checkId: rankResults.checkId,
          trackedKeywordId: rankResults.trackedKeywordId,
          keyword: rankResults.keyword,
          locationCode: rankResults.locationCode,
          device: rankResults.device,
          domain: rankResults.domain,
          role: rankResults.role,
          rank: rankResults.rank,
          url: rankResults.url,
          organicCount: rankResults.organicCount,
          aio: rankResults.aio,
          snippet: rankResults.snippet,
          localPack: rankResults.localPack,
          paa: rankResults.paa,
          aioCitedUrl: rankResults.aioCitedUrl,
          serpTop: rankResults.serpTop,
        })
        .from(rankResults)
        .where(inArray(rankResults.checkId, [...checkIds]));
      return rows.map(mapResult);
    },
  };
}
