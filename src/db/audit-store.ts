import { and, desc, eq, getTableColumns, inArray, sql } from "drizzle-orm";
import type { PostgresJsDatabase } from "drizzle-orm/postgres-js";
import * as schema from "@/db/schema";
import { decideAuditClaim, staleAuditRunMessage, type AuditClaimInput, type AuditClaimResult } from "@/lib/audits/claim";
import { isCrawlCheckpoint, type CrawlCheckpoint } from "@/lib/audits/checkpoint";
import { dedupeCaptures } from "@/lib/audits/captures";
import { storedErrorMessage, stripNullBytesDeep } from "@/lib/audits/stored-text";
import { aeoAgentRuns, aeoSiteRetrievals, asanaExports, auditAiProbes, auditCheckpoints, auditIssues, auditPageCaptures, auditRenderPages, auditRuns, cmsFixes, projectRenderSettings } from "@/db/schema";
import type {
  AsanaExportRecord,
  AuditIssueStatus,
  AuditRun,
  CmsFix,
  CmsFixStatus,
  CmsProvider,
  StoredAuditIssue,
} from "@/lib/audits/types";
import type { AgentTrace } from "@/lib/audits/agent";
import type { RetrievalObservation, RetrievalPromptState, RetrievalStep } from "@/lib/aeo/site-retrieval";
import type { RenderState } from "@/lib/audits/types";
import type { AuditIssueInsert, AuditRunPatch, AuditStore, CmsFixDraft, CmsFixPatch, PageCapture, PageCaptureDraft, RenderViewport } from "@/lib/store/types";

type Database = PostgresJsDatabase<typeof schema>;

// Old rows can hold a whole failed insert (page HTML) in error. mapRun and mapFix only ever read the first
// 20,000 characters, so cutting there in SQL returns identical text without downloading the rest.
const { fetchedUrls: _runUrls, error: _runError, ...runBase } = getTableColumns(auditRuns);
const runError = sql<string | null>`left(${auditRuns.error}, 20000)`;
/** Every run column, error pre-cut. For single-run reads, which may need the crawled URL list. */
const runColumns = { ...runBase, error: runError, fetchedUrls: auditRuns.fetchedUrls };
/** Run history rows: no crawled URL list (up to page_cap URLs per run). Use getRun for one run's list. */
const runSummaryColumns = { ...runBase, error: runError };
const { error: _fixError, ...fixBase } = getTableColumns(cmsFixes);
const fixColumns = { ...fixBase, error: sql<string | null>`left(${cmsFixes.error}, 20000)` };

export function createPostgresAuditStore(db: Database): AuditStore {
  return {
    async createRun(draft) {
      const rows = await db
        .insert(auditRuns)
        .values({
          projectId: draft.projectId,
          status: "running",
          mode: draft.mode,
          pageCap: draft.pageCap,
          passIndex: draft.passIndex ?? 1,
          continuesFrom: draft.continuesFrom ?? null,
          startedAt: draft.startedAt,
        })
        .returning();
      const row = rows[0];
      if (!row) throw new Error("Could not start the audit.");
      return mapRun(row);
    },
    async claimAuditRun(input: AuditClaimInput): Promise<AuditClaimResult> {
      return db.transaction(async (tx) => {
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`audit:${input.projectId}`}::text))`);
        const latestRows = await tx.select(runColumns).from(auditRuns).where(eq(auditRuns.projectId, input.projectId)).orderBy(desc(auditRuns.startedAt)).limit(1);
        const completedRows = await tx
          .select(runColumns)
          .from(auditRuns)
          .where(and(eq(auditRuns.projectId, input.projectId), eq(auditRuns.status, "completed")))
          .orderBy(desc(auditRuns.startedAt))
          .limit(1);
        const latest = latestRows[0] ? mapRun(latestRows[0]) : null;
        const completed = completedRows[0] ? mapRun(completedRows[0]) : null;
        const decision = decideAuditClaim({
          now: input.now,
          leaseMs: input.leaseMs,
          mode: input.mode,
          pageCap: input.pageCap,
          domain: input.domain,
          token: input.token,
          latest,
          latestCheckpoint: await readCheckpoint(tx, input.projectId, latest?.id ?? null),
          latestCompleted: completed,
          completedCheckpoint: await readCheckpoint(tx, input.projectId, completed?.id ?? null),
        });
        if (decision.type === "busy") return { outcome: "busy", run: decision.run };
        if (decision.type === "resume") {
          const rows = await tx
            .update(auditRuns)
            .set({ startedAt: input.now, pagesCrawled: decision.pagesCrawled, error: decision.error })
            .where(and(eq(auditRuns.id, decision.run.id), eq(auditRuns.projectId, input.projectId)))
            .returning();
          const run = rows[0] ? mapRun(rows[0]) : decision.run;
          await writeCheckpoint(tx, input.projectId, run.id, decision.checkpoint);
          return { outcome: "ready", run, prior: { run, checkpoint: decision.checkpoint }, resumedSameRun: true };
        }
        if (decision.fail) {
          await tx
            .update(auditRuns)
            .set({
              status: "failed",
              pagesCrawled: decision.fail.pagesCrawled,
              issueCount: decision.fail.issueCount,
              error: staleAuditRunMessage(input.leaseMs),
              finishedAt: input.now,
            })
            .where(and(eq(auditRuns.id, decision.fail.id), eq(auditRuns.projectId, input.projectId)));
        }
        input.beforeCreate?.();
        const inserted = await tx
          .insert(auditRuns)
          .values({
            projectId: input.projectId,
            status: "running",
            mode: input.mode,
            pageCap: input.pageCap,
            pagesCrawled: decision.pagesCrawled,
            issueCount: 0,
            error: decision.error,
            passIndex: decision.passIndex,
            continuesFrom: decision.continuesFrom,
            startedAt: input.now,
          })
          .returning();
        const row = inserted[0];
        if (!row) throw new Error("Could not start the audit.");
        const run = mapRun(row);
        if (decision.seed) await writeCheckpoint(tx, input.projectId, run.id, decision.seed);
        return { outcome: "ready", run, prior: decision.prior, resumedSameRun: false };
      });
    },
    async finishRun(projectId, runId, patch: AuditRunPatch) {
      const rows = await db
        .update(auditRuns)
        .set({
          status: patch.status,
          pagesCrawled: patch.pagesCrawled,
          issueCount: patch.issueCount,
          error: patch.error ? storedErrorMessage(patch.error) : patch.error,
          finishedAt: patch.finishedAt,
          ...(patch.coverage ? { coverage: patch.coverage } : {}),
          ...(patch.fetchedUrls !== undefined ? { fetchedUrls: patch.fetchedUrls } : {}),
        })
        .where(and(eq(auditRuns.id, runId), eq(auditRuns.projectId, projectId)))
        .returning();
      return rows[0] ? mapRun(rows[0]) : null;
    },
    async latestRun(projectId) {
      const rows = await db.select(runColumns).from(auditRuns).where(eq(auditRuns.projectId, projectId)).orderBy(desc(auditRuns.startedAt)).limit(1);
      return rows[0] ? mapRun(rows[0]) : null;
    },
    async latestCompleted(projectId) {
      const rows = await db
        .select(runColumns)
        .from(auditRuns)
        .where(and(eq(auditRuns.projectId, projectId), eq(auditRuns.status, "completed")))
        .orderBy(desc(auditRuns.startedAt))
        .limit(1);
      return rows[0] ? mapRun(rows[0]) : null;
    },
    async listRuns(projectId, limit) {
      const rows = await db.select(runSummaryColumns).from(auditRuns).where(eq(auditRuns.projectId, projectId)).orderBy(desc(auditRuns.startedAt)).limit(limit);
      return rows.map((row) => {
        const { fetchedUrls: _unused, ...summary } = mapRun({ ...row, fetchedUrls: null });
        return summary;
      });
    },
    async getRun(projectId, runId) {
      const rows = await db
        .select(runColumns)
        .from(auditRuns)
        .where(and(eq(auditRuns.id, runId), eq(auditRuns.projectId, projectId)))
        .limit(1);
      return rows[0] ? mapRun(rows[0]) : null;
    },
    async insertIssues(projectId, drafts: AuditIssueInsert[]) {
      if (drafts.length === 0) return [];
      const runId = drafts[0]?.runId;
      if (!runId || drafts.some((draft) => draft.projectId !== projectId || draft.runId !== runId)) {
        throw new Error("Issues must belong to one run on this project.");
      }
      const run = await db
        .select({ id: auditRuns.id })
        .from(auditRuns)
        .where(and(eq(auditRuns.id, runId), eq(auditRuns.projectId, projectId)))
        .limit(1);
      if (!run[0]) throw new Error("Audit run not found for this project.");
      const rows = await db
        .insert(auditIssues)
        .values(
          drafts.map((draft) => ({
            projectId,
            runId,
            url: draft.url,
            category: draft.category,
            severity: draft.severity,
            code: draft.code,
            message: stripNullBytesDeep(draft.message),
            evidence: stripNullBytesDeep(draft.evidence),
            priority: draft.priority,
            status: draft.status,
          })),
        )
        .returning();
      return rows.map(mapIssue);
    },
    async listIssues(projectId, runId) {
      const rows = await db
        .select()
        .from(auditIssues)
        .where(and(eq(auditIssues.projectId, projectId), eq(auditIssues.runId, runId)))
        .orderBy(desc(auditIssues.priority), auditIssues.url);
      return rows.map(mapIssue);
    },
    async completedRunsForProjects(projectIds) {
      if (projectIds.length === 0) return [];
      const rows = await db
        .select({
          id: auditRuns.id,
          projectId: auditRuns.projectId,
          status: auditRuns.status,
          pagesCrawled: auditRuns.pagesCrawled,
          pageCap: auditRuns.pageCap,
          coverage: auditRuns.coverage,
          startedAt: auditRuns.startedAt,
        })
        .from(auditRuns)
        .where(and(inArray(auditRuns.projectId, [...projectIds]), eq(auditRuns.status, "completed")));
      return rows.map((row) => ({
        id: row.id,
        projectId: row.projectId,
        status: row.status === "completed" ? "completed" : "failed",
        pagesCrawled: row.pagesCrawled,
        pageCap: row.pageCap,
        coverage: row.coverage === "partial" ? "partial" : "complete",
        startedAt: row.startedAt,
      }));
    },
    async issueFlagsForRuns(runIds) {
      if (runIds.length === 0) return [];
      const rows = await db
        .select({
          projectId: auditIssues.projectId,
          runId: auditIssues.runId,
          code: auditIssues.code,
          severity: auditIssues.severity,
          status: auditIssues.status,
        })
        .from(auditIssues)
        .where(inArray(auditIssues.runId, [...runIds]));
      return rows.map((row) => ({
        projectId: row.projectId,
        runId: row.runId,
        code: row.code,
        severity: row.severity === "medium" || row.severity === "low" ? row.severity : "high",
        status: row.status,
      }));
    },
    async getIssue(projectId, issueId) {
      const rows = await db
        .select()
        .from(auditIssues)
        .where(and(eq(auditIssues.id, issueId), eq(auditIssues.projectId, projectId)))
        .limit(1);
      return rows[0] ? mapIssue(rows[0]) : null;
    },
    async setIssueStatus(projectId, issueId, status: AuditIssueStatus, updatedAt) {
      const rows = await db
        .update(auditIssues)
        .set({ status, updatedAt })
        .where(and(eq(auditIssues.id, issueId), eq(auditIssues.projectId, projectId)))
        .returning();
      return rows[0] ? mapIssue(rows[0]) : null;
    },
    async createFix(draft: CmsFixDraft) {
      const issue = await db
        .select({ id: auditIssues.id })
        .from(auditIssues)
        .where(and(eq(auditIssues.id, draft.issueId), eq(auditIssues.projectId, draft.projectId)))
        .limit(1);
      if (!issue[0]) throw new Error("Issue not found for this project.");
      const rows = await db.insert(cmsFixes).values(draft).returning();
      const row = rows[0];
      if (!row) throw new Error("Could not save the CMS draft.");
      return mapFix(row);
    },
    async listFixes(projectId) {
      const rows = await db.select(fixColumns).from(cmsFixes).where(eq(cmsFixes.projectId, projectId)).orderBy(desc(cmsFixes.createdAt));
      return rows.map(mapFix);
    },
    async getFix(projectId, fixId) {
      const rows = await db
        .select(fixColumns)
        .from(cmsFixes)
        .where(and(eq(cmsFixes.id, fixId), eq(cmsFixes.projectId, projectId)))
        .limit(1);
      return rows[0] ? mapFix(rows[0]) : null;
    },
    async updateFix(projectId, fixId, patch: CmsFixPatch) {
      const rows = await db
        .update(cmsFixes)
        .set(patch)
        .where(and(eq(cmsFixes.id, fixId), eq(cmsFixes.projectId, projectId)))
        .returning();
      return rows[0] ? mapFix(rows[0]) : null;
    },
    async recordExport(draft) {
      const issue = await db
        .select({ id: auditIssues.id })
        .from(auditIssues)
        .where(and(eq(auditIssues.id, draft.issueId), eq(auditIssues.projectId, draft.projectId)))
        .limit(1);
      if (!issue[0]) throw new Error("Issue not found for this project.");
      const rows = await db.insert(asanaExports).values(draft).returning();
      const row = rows[0];
      if (!row) throw new Error("Could not record the Asana export.");
      return mapExport(row);
    },
    async listExports(projectId) {
      const rows = await db.select().from(asanaExports).where(eq(asanaExports.projectId, projectId)).orderBy(desc(asanaExports.createdAt));
      return rows.map(mapExport);
    },
    async saveCaptures(projectId, runId, rows: PageCaptureDraft[]) {
      const run = await db
        .select({ id: auditRuns.id })
        .from(auditRuns)
        .where(and(eq(auditRuns.id, runId), eq(auditRuns.projectId, projectId)))
        .limit(1);
      if (!run[0]) throw new Error("Audit run not found for this project.");
      if (rows.length === 0) return [];
      const inserted = await db
        .insert(auditPageCaptures)
        .values(dedupeCaptures(stripNullBytesDeep(rows)).map((row) => ({ ...row, projectId, runId })))
        .onConflictDoNothing({ target: [auditPageCaptures.runId, auditPageCaptures.documentKey, auditPageCaptures.source, auditPageCaptures.profile] })
        .returning();
      return inserted.map(mapCapture);
    },
    async listCaptures(projectId, runId) {
      const rows = await db
        .select()
        .from(auditPageCaptures)
        .where(and(eq(auditPageCaptures.projectId, projectId), eq(auditPageCaptures.runId, runId)));
      return rows.map(mapCapture);
    },
    async saveAgentTraces(projectId, runId, traces: AgentTrace[]) {
      const run = await db
        .select({ id: auditRuns.id })
        .from(auditRuns)
        .where(and(eq(auditRuns.id, runId), eq(auditRuns.projectId, projectId)))
        .limit(1);
      if (!run[0]) throw new Error("Audit run not found for this project.");
      if (traces.length === 0) return;
      await db.insert(aeoAgentRuns).values(traces.map((trace) => ({ projectId, runId, question: trace.question, outcome: trace.outcome, trace })));
    },
    async listAgentTraces(projectId, runId) {
      const rows = await db
        .select()
        .from(aeoAgentRuns)
        .where(and(eq(aeoAgentRuns.projectId, projectId), eq(aeoAgentRuns.runId, runId)));
      return rows.map((row) => row.trace as AgentTrace);
    },
    async saveProbes(projectId, runId, probes) {
      const run = await db
        .select({ id: auditRuns.id })
        .from(auditRuns)
        .where(and(eq(auditRuns.id, runId), eq(auditRuns.projectId, projectId)))
        .limit(1);
      if (!run[0]) throw new Error("Audit run not found for this project.");
      if (probes.length === 0) return;
      await db.insert(auditAiProbes).values(probes.map((probe) => ({ projectId, runId, token: probe.token, outcome: probe.outcome, status: probe.status })));
    },
    async listProbes(projectId, runId) {
      const rows = await db
        .select()
        .from(auditAiProbes)
        .where(and(eq(auditAiProbes.projectId, projectId), eq(auditAiProbes.runId, runId)));
      return rows.map((row) => ({ token: row.token, outcome: row.outcome, status: row.status }));
    },
    async getRenderSettings(projectId) {
      try {
        const rows = await db.select().from(projectRenderSettings).where(eq(projectRenderSettings.projectId, projectId)).limit(1);
        const row = rows[0];
        return { optIn: row?.optIn ?? false, viewport: asViewport(row?.viewport), stored: true };
      } catch (error) {
        if (missingRelation(error)) return { optIn: false, viewport: "desktop" as const, stored: false };
        throw error;
      }
    },
    async saveRenderSettings(projectId, settings) {
      try {
        await db
          .insert(projectRenderSettings)
          .values({ projectId, optIn: settings.optIn, viewport: settings.viewport, updatedAt: new Date() })
          .onConflictDoUpdate({
            target: projectRenderSettings.projectId,
            set: { optIn: settings.optIn, viewport: settings.viewport, updatedAt: new Date() },
          });
        return { ok: true as const };
      } catch (error) {
        if (missingRelation(error)) return { ok: false as const, error: "Render settings are not stored until migration 0028 is applied." };
        throw error;
      }
    },
    async saveRenderPages(projectId, runId, rows) {
      try {
        await db.delete(auditRenderPages).where(and(eq(auditRenderPages.projectId, projectId), eq(auditRenderPages.runId, runId)));
        if (rows.length === 0) return;
        await db.insert(auditRenderPages).values(rows.map((row) => ({ projectId, runId, url: row.url, renderState: row.renderState, detail: row.detail })));
      } catch (error) {
        if (missingRelation(error)) return;
        throw error;
      }
    },
    async listRenderPages(projectId, runId) {
      try {
        const rows = await db
          .select()
          .from(auditRenderPages)
          .where(and(eq(auditRenderPages.projectId, projectId), eq(auditRenderPages.runId, runId)));
        return {
          available: true,
          rows: rows.map((row) => ({ url: row.url, renderState: asRenderState(row.renderState), detail: row.detail })),
        };
      } catch (error) {
        if (missingRelation(error)) return { available: false, rows: [] };
        throw error;
      }
    },
    async saveSiteRetrievals(projectId, runId, observation: RetrievalObservation) {
      try {
        if (observation.prompts.length === 0) return;
        await db.insert(aeoSiteRetrievals).values(
          observation.prompts.map((prompt) => ({
            projectId,
            runId,
            promptText: prompt.prompt,
            methodId: prompt.methodId,
            state: prompt.state,
            trace: stripNullBytesDeep({ steps: prompt.steps, note: observation.note }),
          })),
        );
      } catch (error) {
        if (missingRelation(error)) return;
        throw error;
      }
    },
    async listSiteRetrievals(projectId, runId) {
      try {
        const rows = await db
          .select()
          .from(aeoSiteRetrievals)
          .where(and(eq(aeoSiteRetrievals.projectId, projectId), eq(aeoSiteRetrievals.runId, runId)));
        return { available: true, rows: rows.map(mapRetrieval) };
      } catch (error) {
        if (missingRelation(error)) return { available: false, rows: [] };
        throw error;
      }
    },
    async saveCheckpoint(projectId, runId, checkpoint) {
      const run = await db
        .select({ id: auditRuns.id })
        .from(auditRuns)
        .where(and(eq(auditRuns.id, runId), eq(auditRuns.projectId, projectId)))
        .limit(1);
      if (!run[0]) throw new Error("Audit run not found for this project.");
      await db.delete(auditCheckpoints).where(and(eq(auditCheckpoints.runId, runId), eq(auditCheckpoints.projectId, projectId)));
      await db.insert(auditCheckpoints).values({ runId, projectId, payload: stripNullBytesDeep(checkpoint) });
    },
    async getCheckpoint(projectId, runId) {
      const rows = await db
        .select()
        .from(auditCheckpoints)
        .where(and(eq(auditCheckpoints.runId, runId), eq(auditCheckpoints.projectId, projectId)))
        .limit(1);
      const payload = rows[0]?.payload;
      return isCrawlCheckpoint(payload) ? payload : null;
    },
    async deleteCheckpoint(projectId, runId) {
      await db.delete(auditCheckpoints).where(and(eq(auditCheckpoints.runId, runId), eq(auditCheckpoints.projectId, projectId)));
    },
    async deleteProjectCheckpoints(projectId) {
      await db.delete(auditCheckpoints).where(eq(auditCheckpoints.projectId, projectId));
    },
  };
}

async function readCheckpoint(tx: Pick<Database, "select">, projectId: string, runId: string | null): Promise<CrawlCheckpoint | null> {
  if (!runId) return null;
  const rows = await tx
    .select()
    .from(auditCheckpoints)
    .where(and(eq(auditCheckpoints.runId, runId), eq(auditCheckpoints.projectId, projectId)))
    .limit(1);
  const payload = rows[0]?.payload;
  return isCrawlCheckpoint(payload) ? payload : null;
}

async function writeCheckpoint(tx: Pick<Database, "delete" | "insert">, projectId: string, runId: string, checkpoint: CrawlCheckpoint): Promise<void> {
  await tx.delete(auditCheckpoints).where(and(eq(auditCheckpoints.runId, runId), eq(auditCheckpoints.projectId, projectId)));
  await tx.insert(auditCheckpoints).values({ runId, projectId, payload: stripNullBytesDeep(checkpoint) });
}

function mapCapture(row: typeof auditPageCaptures.$inferSelect): PageCapture {
  return {
    id: row.id,
    projectId: row.projectId,
    runId: row.runId,
    documentKey: row.documentKey,
    source: row.source === "rendered" ? "rendered" : "raw",
    profile: row.profile,
    requestedUrl: row.requestedUrl,
    finalUrl: row.finalUrl,
    status: row.status,
    contentType: row.contentType,
    body: row.body,
    bodyBytes: row.bodyBytes,
    storedBytes: row.storedBytes,
    truncated: row.truncated,
    sha256: row.sha256,
    blockedRequests: row.blockedRequests ?? [],
    createdAt: row.createdAt,
  };
}

function mapRun(row: typeof auditRuns.$inferSelect): AuditRun {
  return {
    id: row.id,
    projectId: row.projectId,
    status: row.status === "completed" || row.status === "failed" || row.status === "running" ? row.status : "failed",
    mode: row.mode === "live" ? "live" : "mock",
    pageCap: row.pageCap,
    pagesCrawled: row.pagesCrawled,
    issueCount: row.issueCount,
    coverage: row.coverage === "partial" ? "partial" : "complete",
    passIndex: row.passIndex,
    continuesFrom: row.continuesFrom,
    // Runs saved before error cleanup can hold a whole failed insert, page HTML included.
    error: row.error ? storedErrorMessage(row.error.slice(0, 20_000)) : null,
    startedAt: row.startedAt,
    finishedAt: row.finishedAt,
    fetchedUrls: fetchedUrlList(row.fetchedUrls),
  };
}

function missingRelation(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const code = "code" in error ? String((error as { code?: unknown }).code) : "";
  if (code === "42P01") return true;
  const message = error instanceof Error ? error.message : "";
  return message.includes("does not exist");
}

function asViewport(value: string | undefined): RenderViewport {
  if (value === "mobile" || value === "both") return value;
  return "desktop";
}

function asRenderState(value: string): RenderState {
  if (value === "rendered" || value === "render_failed" || value === "not_needed" || value === "raw") return value;
  return "raw";
}

function mapRetrieval(row: typeof aeoSiteRetrievals.$inferSelect) {
  const trace = row.trace ?? {};
  const steps = Array.isArray(trace.steps) ? (trace.steps as RetrievalStep[]) : [];
  const note = typeof trace.note === "string" ? trace.note : null;
  const state: RetrievalPromptState =
    row.state === "answered" || row.state === "not_observed" || row.state === "unknown" || row.state === "error" ? row.state : "unknown";
  return {
    id: row.id,
    projectId: row.projectId,
    runId: row.runId,
    promptText: row.promptText,
    methodId: row.methodId,
    state,
    trace: { steps, note },
    createdAt: row.createdAt,
  };
}

function fetchedUrlList(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null;
  return value.filter((item): item is string => typeof item === "string");
}

function mapIssue(row: typeof auditIssues.$inferSelect): StoredAuditIssue {
  return {
    id: row.id,
    projectId: row.projectId,
    runId: row.runId,
    url: row.url,
    category: row.category === "technical" || row.category === "on_page" || row.category === "aeo" ? row.category : "technical",
    severity: row.severity === "high" || row.severity === "medium" || row.severity === "low" ? row.severity : "low",
    code: row.code,
    message: row.message,
    evidence: row.evidence,
    priority: row.priority,
    status: row.status === "resolved" || row.status === "ignored" || row.status === "open" ? row.status : "open",
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function mapFix(row: typeof cmsFixes.$inferSelect): CmsFix {
  return {
    id: row.id,
    projectId: row.projectId,
    issueId: row.issueId,
    provider: asProvider(row.provider),
    field: row.field === "meta_description" ? "meta_description" : "title",
    proposedValue: row.proposedValue,
    preview: row.preview,
    status: asFixStatus(row.status),
    connectorMode: row.connectorMode === "live" ? "live" : "mock",
    published: row.published,
    wrote: row.wrote,
    externalId: row.externalId,
    // Runs saved before error cleanup can hold a whole failed insert, page HTML included.
    error: row.error ? storedErrorMessage(row.error.slice(0, 20_000)) : null,
    approvedAt: row.approvedAt,
    appliedAt: row.appliedAt,
    createdAt: row.createdAt,
  };
}

function mapExport(row: typeof asanaExports.$inferSelect): AsanaExportRecord {
  return {
    id: row.id,
    projectId: row.projectId,
    issueId: row.issueId,
    mode: row.mode === "live" ? "live" : "stub",
    taskGid: row.taskGid,
    taskUrl: row.taskUrl,
    createdAt: row.createdAt,
  };
}

function asProvider(value: string): CmsProvider {
  if (value === "wordpress" || value === "shopify" || value === "webflow") return value;
  return "wordpress";
}

function asFixStatus(value: string): CmsFixStatus {
  if (value === "draft" || value === "approved" || value === "applied" || value === "failed") return value;
  return "failed";
}
