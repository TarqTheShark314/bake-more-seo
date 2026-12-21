import { and, desc, eq, gte, inArray, isNotNull, isNull, lt } from "drizzle-orm";
import type { PostgresJsDatabase } from "drizzle-orm/postgres-js";
import * as schema from "@/db/schema";
import { aeoChecks, aeoEngineClaims, aeoMentionSnapshots, aeoPrompts, aeoResults, aeoSurfaceRuns } from "@/db/schema";
import { classifyExistingClaim } from "@/lib/aeo/call-window";
import { AEO_ENGINES, readStoredResultOrigin, type AeoEngine, type MentionCompetitor } from "@/lib/aeo/types";
import { parseAeoPrompts } from "@/lib/aeo/prompts";
import { roundUsd } from "@/lib/cost/money";
import type {
  AeoCheck,
  AeoCheckPatch,
  AeoIntent,
  AeoMentionSnapshot,
  AeoMentionSnapshotDraft,
  AeoPrompt,
  AeoResult,
  AeoResultDraft,
  AeoStore,
  AeoSurfaceCostState,
  AeoSurfaceKind,
  AeoSurfaceRun,
  AeoSurfaceRunDraft,
  AeoSurfaceStatus,
} from "@/lib/store/types";

type Database = PostgresJsDatabase<typeof schema>;
type CheckRow = typeof aeoChecks.$inferSelect;
type PromptRow = typeof aeoPrompts.$inferSelect;
type ResultRow = typeof aeoResults.$inferSelect;
type SnapshotRow = typeof aeoMentionSnapshots.$inferSelect;
type SurfaceRow = typeof aeoSurfaceRuns.$inferSelect;

function nullableMoney(value: string | number | null | undefined): number | null {
  if (value === null || value === undefined || value === "") return null;
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) ? roundUsd(parsed) : null;
}

function money(value: string | number | null | undefined): number {
  const parsed = typeof value === "number" ? value : Number(value ?? 0);
  return roundUsd(Number.isFinite(parsed) ? parsed : 0);
}

function asMode(value: string): "mock" | "live" {
  return value === "live" ? "live" : "mock";
}

function asStatus(value: string): AeoCheck["status"] {
  if (value === "completed" || value === "failed" || value === "running") return value;
  return "failed";
}

function asIntent(value: string | null): AeoIntent | null {
  if (value === "informational" || value === "commercial" || value === "transactional" || value === "navigational") return value;
  return null;
}

function asEngine(value: string): AeoEngine {
  const found = AEO_ENGINES.find((engine) => engine === value);
  return found ?? "chatgpt";
}

function asResultOrigin(value: string): AeoResult["origin"] {
  return readStoredResultOrigin(value);
}

function asSnapshotOrigin(value: string): AeoMentionSnapshot["origin"] {
  if (value === "vendor" || value === "unchecked" || value === "unknown") return value;
  return "derived";
}

function asStringList(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

function asCompetitors(value: unknown): MentionCompetitor[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const record = item as { domain?: unknown; mentionCount?: unknown };
    if (typeof record.domain !== "string" || typeof record.mentionCount !== "number" || !Number.isFinite(record.mentionCount)) return [];
    return [{ domain: record.domain, mentionCount: record.mentionCount }];
  });
}

function asSurfaceKind(value: string): AeoSurfaceKind {
  if (value === "ai_mode" || value === "keyword_volume" || value === "visibility" || value === "mention_index" || value === "prompt_research") return value;
  return "ai_mode";
}

function asSurfaceStatus(value: string): AeoSurfaceStatus {
  if (value === "off" || value === "ok" || value === "error" || value === "partial" || value === "unsupported" || value === "blocked") return value;
  return "error";
}

function asSurfaceMode(value: string): AeoSurfaceRun["mode"] {
  if (value === "live" || value === "off") return value;
  return "mock";
}

function asCostState(value: string): AeoSurfaceCostState {
  if (value === "known" || value === "unknown" || value === "none" || value === "reserved") return value;
  return "unknown";
}

function mapSurface(row: SurfaceRow): AeoSurfaceRun {
  return {
    id: row.id,
    projectId: row.projectId,
    kind: asSurfaceKind(row.kind),
    status: asSurfaceStatus(row.status),
    mode: asSurfaceMode(row.mode),
    target: row.target,
    costUsd: nullableMoney(row.costUsd),
    costState: asCostState(row.costState),
    summary: row.summary,
    error: row.error,
    createdAt: row.createdAt,
  };
}

function mapPrompt(row: PromptRow): AeoPrompt {
  return {
    id: row.id,
    projectId: row.projectId,
    text: row.text,
    intent: asIntent(row.intent),
    active: row.active,
    createdAt: row.createdAt,
  };
}

function mapCheck(row: CheckRow): AeoCheck {
  return {
    id: row.id,
    projectId: row.projectId,
    status: asStatus(row.status),
    mode: asMode(row.mode),
    promptCount: row.promptCount,
    costUsd: money(row.costUsd),
    error: row.error,
    startedAt: row.startedAt,
    finishedAt: row.finishedAt,
  };
}

function mapResult(row: ResultRow): AeoResult {
  return {
    id: row.id,
    projectId: row.projectId,
    checkId: row.checkId,
    promptId: row.promptId,
    prompt: row.prompt,
    engine: asEngine(row.engine),
    origin: asResultOrigin(row.origin),
    mentioned: row.mentioned,
    citedUrl: row.citedUrl,
    citedUrls: asStringList(row.citedUrls),
    rankInAnswer: row.rankInAnswer,
    competitorsNamed: asStringList(row.competitorsNamed),
    excerpt: row.excerpt,
  };
}

function mapSnapshot(row: SnapshotRow): AeoMentionSnapshot {
  return {
    id: row.id,
    projectId: row.projectId,
    checkId: row.checkId,
    engine: asEngine(row.engine),
    origin: asSnapshotOrigin(row.origin),
    mentionCount: row.mentionCount,
    competitors: asCompetitors(row.competitors),
  };
}

function engineIndex(engine: string): number {
  const index = AEO_ENGINES.indexOf(engine as AeoEngine);
  return index === -1 ? AEO_ENGINES.length : index;
}

function byPromptEngine(a: { prompt: string; engine: string }, b: { prompt: string; engine: string }): number {
  return a.prompt.localeCompare(b.prompt) || engineIndex(a.engine) - engineIndex(b.engine);
}

export function createPostgresAeoStore(db: Database): AeoStore {
  async function requireCheck(projectId: string, checkId: string) {
    const rows = await db
      .select({ id: aeoChecks.id })
      .from(aeoChecks)
      .where(and(eq(aeoChecks.id, checkId), eq(aeoChecks.projectId, projectId)))
      .limit(1);
    if (!rows[0]) throw new Error("AEO check not found for this project.");
  }

  return {
    async listPrompts(projectId) {
      const rows = await db.select().from(aeoPrompts).where(eq(aeoPrompts.projectId, projectId));
      return rows.map(mapPrompt).sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id));
    },
    async replacePrompts(projectId, rows) {
      const parsed = parseAeoPrompts(rows);
      const now = new Date();
      await db.transaction(async (tx) => {
        const existing = await tx.select().from(aeoPrompts).where(eq(aeoPrompts.projectId, projectId));
        const byKey = new Map(existing.map((row) => [row.text.toLowerCase(), row]));
        const keepIds: string[] = [];
        const inserts: Array<typeof parsed[number] & { createdAt: Date }> = [];
        parsed.forEach((draft, index) => {
          const current = byKey.get(draft.text.toLowerCase());
          if (current) {
            keepIds.push(current.id);
            return;
          }
          inserts.push({ ...draft, createdAt: new Date(now.getTime() + index) });
        });
        for (const draft of parsed) {
          const current = byKey.get(draft.text.toLowerCase());
          if (!current) continue;
          if (current.text === draft.text && current.intent === draft.intent && current.active === draft.active) continue;
          await tx
            .update(aeoPrompts)
            .set({ text: draft.text, intent: draft.intent, active: draft.active })
            .where(and(eq(aeoPrompts.id, current.id), eq(aeoPrompts.projectId, projectId)));
        }
        const remove = existing.filter((row) => !keepIds.includes(row.id));
        for (const row of remove) {
          await tx.delete(aeoPrompts).where(and(eq(aeoPrompts.id, row.id), eq(aeoPrompts.projectId, projectId)));
        }
        if (inserts.length > 0) {
          await tx.insert(aeoPrompts).values(
            inserts.map((draft) => ({
              projectId,
              text: draft.text,
              intent: draft.intent,
              active: draft.active,
              createdAt: draft.createdAt,
            })),
          );
        }
      });
      return this.listPrompts(projectId);
    },
    async createCheck(draft) {
      const rows = await db
        .insert(aeoChecks)
        .values({
          projectId: draft.projectId,
          status: "running",
          mode: draft.mode,
          promptCount: 0,
          costUsd: "0.000000",
          error: null,
          startedAt: draft.startedAt,
          finishedAt: null,
        })
        .returning();
      const row = rows[0];
      if (!row) throw new Error("Could not start the AEO check.");
      return mapCheck(row);
    },
    async finishCheck(projectId, checkId, patch: AeoCheckPatch) {
      const rows = await db
        .update(aeoChecks)
        .set({
          status: patch.status,
          promptCount: patch.promptCount,
          costUsd: roundUsd(patch.costUsd).toFixed(6),
          error: patch.error,
          finishedAt: patch.finishedAt,
        })
        .where(and(eq(aeoChecks.id, checkId), eq(aeoChecks.projectId, projectId)))
        .returning();
      return rows[0] ? mapCheck(rows[0]) : null;
    },
    async latestCompleted(projectId) {
      const rows = await db
        .select()
        .from(aeoChecks)
        .where(and(eq(aeoChecks.projectId, projectId), eq(aeoChecks.status, "completed")))
        .orderBy(desc(aeoChecks.startedAt))
        .limit(1);
      return rows[0] ? mapCheck(rows[0]) : null;
    },
    async previousCompleted(projectId, before) {
      const rows = await db
        .select()
        .from(aeoChecks)
        .where(and(eq(aeoChecks.projectId, projectId), eq(aeoChecks.status, "completed"), lt(aeoChecks.startedAt, before)))
        .orderBy(desc(aeoChecks.startedAt))
        .limit(1);
      return rows[0] ? mapCheck(rows[0]) : null;
    },
    async listChecks(projectId, limit) {
      const rows = await db.select().from(aeoChecks).where(eq(aeoChecks.projectId, projectId)).orderBy(desc(aeoChecks.startedAt)).limit(limit);
      return rows.map(mapCheck);
    },
    async insertResults(projectId, rows: AeoResultDraft[]) {
      if (rows.length === 0) return [];
      for (const draft of rows) {
        if (draft.projectId !== projectId) throw new Error("AEO result project does not match.");
        await requireCheck(projectId, draft.checkId);
      }
      const saved: AeoResult[] = [];
      for (const draft of rows) {
        const inserted = await db
          .insert(aeoResults)
          .values({
            projectId,
            checkId: draft.checkId,
            promptId: draft.promptId,
            prompt: draft.prompt,
            engine: draft.engine,
            origin: draft.origin,
            mentioned: draft.mentioned,
            citedUrl: draft.citedUrl,
            citedUrls: draft.citedUrls ?? (draft.citedUrl ? [draft.citedUrl] : []),
            rankInAnswer: draft.rankInAnswer,
            competitorsNamed: draft.competitorsNamed,
            excerpt: draft.excerpt,
          })
          .onConflictDoNothing()
          .returning();
        if (inserted[0]) {
          saved.push(mapResult(inserted[0]));
          continue;
        }
        const existing = await db
          .select()
          .from(aeoResults)
          .where(and(eq(aeoResults.projectId, projectId), eq(aeoResults.checkId, draft.checkId), eq(aeoResults.engine, draft.engine)));
        const match = existing.find((row) => row.prompt.trim().toLowerCase() === draft.prompt.trim().toLowerCase());
        if (match) saved.push(mapResult(match));
      }
      return saved;
    },
    async claimEngine(projectId, checkId, promptKey, engine) {
      const inserted = await db
        .insert(aeoEngineClaims)
        .values({ projectId, checkId, promptKey, engine })
        .onConflictDoNothing()
        .returning();
      if (inserted[0]) return "claimed";
      const existing = await db
        .select()
        .from(aeoEngineClaims)
        .where(and(eq(aeoEngineClaims.projectId, projectId), eq(aeoEngineClaims.promptKey, promptKey), eq(aeoEngineClaims.engine, engine)))
        .limit(1);
      if (!existing[0]) return "blocked";
      return classifyExistingClaim({
        existingCheckId: existing[0].checkId,
        existingCreatedAt: existing[0].createdAt,
        checkId,
        now: Date.now(),
      });
    },
    async releaseClaims(checkId) {
      await db.delete(aeoEngineClaims).where(eq(aeoEngineClaims.checkId, checkId));
    },
    async releaseStaleClaims(projectId, before) {
      await db.delete(aeoEngineClaims).where(
        and(eq(aeoEngineClaims.projectId, projectId), isNotNull(aeoEngineClaims.checkId), lt(aeoEngineClaims.createdAt, before)),
      );
    },
    async releaseSurfaceClaimsBefore(projectId, before) {
      await db.delete(aeoEngineClaims).where(
        and(eq(aeoEngineClaims.projectId, projectId), isNull(aeoEngineClaims.checkId), lt(aeoEngineClaims.createdAt, before)),
      );
    },
    async listResults(projectId, checkId) {
      const rows = await db
        .select()
        .from(aeoResults)
        .where(and(eq(aeoResults.projectId, projectId), eq(aeoResults.checkId, checkId)));
      return rows.map(mapResult).sort(byPromptEngine);
    },
    async insertSnapshots(projectId, rows: AeoMentionSnapshotDraft[]) {
      if (rows.length === 0) return [];
      for (const draft of rows) {
        if (draft.projectId !== projectId) throw new Error("AEO snapshot project does not match.");
        await requireCheck(projectId, draft.checkId);
      }
      const saved = [];
      for (const draft of rows) {
        const inserted = await db
          .insert(aeoMentionSnapshots)
          .values({
            projectId,
            checkId: draft.checkId,
            engine: draft.engine,
            origin: draft.origin,
            mentionCount: draft.mentionCount,
            competitors: draft.competitors,
          })
          .onConflictDoUpdate({
            target: [aeoMentionSnapshots.checkId, aeoMentionSnapshots.engine],
            set: {
              origin: draft.origin,
              mentionCount: draft.mentionCount,
              competitors: draft.competitors,
            },
          })
          .returning();
        if (inserted[0]) saved.push(mapSnapshot(inserted[0]));
      }
      return saved;
    },
    async updateSnapshots(projectId, checkId, rows) {
      for (const row of rows) {
        if (row.projectId !== projectId || row.checkId !== checkId) throw new Error("AEO snapshot project does not match.");
        await db
          .update(aeoMentionSnapshots)
          .set({ origin: row.origin, mentionCount: row.mentionCount, competitors: row.competitors })
          .where(and(eq(aeoMentionSnapshots.projectId, projectId), eq(aeoMentionSnapshots.checkId, checkId), eq(aeoMentionSnapshots.engine, row.engine)));
      }
    },
    async listSnapshots(projectId, checkId) {
      const rows = await db
        .select()
        .from(aeoMentionSnapshots)
        .where(and(eq(aeoMentionSnapshots.projectId, projectId), eq(aeoMentionSnapshots.checkId, checkId)));
      return rows.map(mapSnapshot).sort((a, b) => engineIndex(a.engine) - engineIndex(b.engine));
    },
    async completedChecksForProjects(projectIds) {
      if (projectIds.length === 0) return [];
      const rows = await db
        .select()
        .from(aeoChecks)
        .where(and(inArray(aeoChecks.projectId, [...projectIds]), eq(aeoChecks.status, "completed")));
      return rows.map(mapCheck);
    },
    async resultsForChecks(checkIds) {
      if (checkIds.length === 0) return [];
      const rows = await db
        .select({
          id: aeoResults.id,
          projectId: aeoResults.projectId,
          checkId: aeoResults.checkId,
          promptId: aeoResults.promptId,
          prompt: aeoResults.prompt,
          engine: aeoResults.engine,
          origin: aeoResults.origin,
          mentioned: aeoResults.mentioned,
          citedUrl: aeoResults.citedUrl,
          citedUrls: aeoResults.citedUrls,
          rankInAnswer: aeoResults.rankInAnswer,
          competitorsNamed: aeoResults.competitorsNamed,
        })
        .from(aeoResults)
        .where(inArray(aeoResults.checkId, [...checkIds]));
      return rows.map((row) => mapResult({ ...row, excerpt: null }));
    },
    async snapshotsForChecks(checkIds) {
      if (checkIds.length === 0) return [];
      const rows = await db
        .select({
          id: aeoMentionSnapshots.id,
          projectId: aeoMentionSnapshots.projectId,
          checkId: aeoMentionSnapshots.checkId,
          engine: aeoMentionSnapshots.engine,
          origin: aeoMentionSnapshots.origin,
          mentionCount: aeoMentionSnapshots.mentionCount,
          competitors: aeoMentionSnapshots.competitors,
        })
        .from(aeoMentionSnapshots)
        .where(inArray(aeoMentionSnapshots.checkId, [...checkIds]));
      return rows.map(mapSnapshot);
    },
    async insertSurfaceRuns(projectId, rows: AeoSurfaceRunDraft[]) {
      if (rows.length === 0) return [];
      for (const draft of rows) {
        if (draft.projectId !== projectId) throw new Error("AEO surface project does not match.");
      }
      const inserted = await db
        .insert(aeoSurfaceRuns)
        .values(
          rows.map((draft) => ({
            projectId,
            kind: draft.kind,
            status: draft.status,
            mode: draft.mode,
            target: draft.target,
            costUsd: draft.costUsd === null ? null : roundUsd(draft.costUsd).toFixed(6),
            costState: draft.costState,
            summary: draft.summary ?? {},
            error: draft.error,
            createdAt: draft.createdAt,
          })),
        )
        .returning();
      return inserted.map(mapSurface);
    },
    async listSurfaceRuns(projectId, limit) {
      const rows = await db
        .select()
        .from(aeoSurfaceRuns)
        .where(eq(aeoSurfaceRuns.projectId, projectId))
        .orderBy(desc(aeoSurfaceRuns.createdAt))
        .limit(limit);
      return rows.map(mapSurface);
    },
    async listSurfaceRunsSince(projectId, since, kinds) {
      if (kinds.length === 0) return [];
      const rows = await db
        .select()
        .from(aeoSurfaceRuns)
        .where(and(eq(aeoSurfaceRuns.projectId, projectId), gte(aeoSurfaceRuns.createdAt, since), inArray(aeoSurfaceRuns.kind, [...kinds])))
        .orderBy(desc(aeoSurfaceRuns.createdAt));
      return rows.map(mapSurface);
    },
  };
}
