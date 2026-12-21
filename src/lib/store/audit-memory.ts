import { randomUUID } from "node:crypto";
import type { AgentTrace } from "@/lib/audits/agent";
import type { RetrievalObservation } from "@/lib/aeo/site-retrieval";
import { decideAuditClaim, staleAuditRunMessage, type AuditClaimInput, type AuditClaimResult } from "@/lib/audits/claim";
import { isCrawlCheckpoint, type CrawlCheckpoint } from "@/lib/audits/checkpoint";
import { captureSlot, dedupeCaptures } from "@/lib/audits/captures";
import { DEFAULT_CRAWL_PAGE_CAP } from "@/lib/audits/constants";
import type { AuditStore, AuditIssueInsert, AuditRunPatch, CmsFixDraft, CmsFixPatch, PageCapture, PageCaptureDraft, Project, ProjectDraft, RenderPageRow, RenderViewport, SiteRetrievalRow } from "@/lib/store/types";
import type { AsanaExportRecord, AuditRun, CmsFix, StoredAuditIssue } from "@/lib/audits/types";

export function withCrawlDefaults(draft: ProjectDraft, current?: Project): Pick<Project, "crawlPageCap" | "cmsProvider"> {
  return {
    crawlPageCap: draft.crawlPageCap ?? current?.crawlPageCap ?? DEFAULT_CRAWL_PAGE_CAP,
    cmsProvider: draft.cmsProvider === undefined ? (current?.cmsProvider ?? null) : draft.cmsProvider,
  };
}

export function createMemoryAuditStore() {
  const runs: AuditRun[] = [];
  const issues: StoredAuditIssue[] = [];
  const fixes: CmsFix[] = [];
  const exports: AsanaExportRecord[] = [];
  const checkpoints = new Map<string, CrawlCheckpoint>();
  const captures: PageCapture[] = [];
  const agentTraces: Array<{ projectId: string; runId: string; trace: AgentTrace }> = [];
  const probes: Array<{ projectId: string; runId: string; token: string; outcome: string; status: number | null }> = [];
  const renderSettings = new Map<string, { optIn: boolean; viewport: RenderViewport }>();
  const renderPages: Array<{ projectId: string; runId: string } & RenderPageRow> = [];
  const retrievals: SiteRetrievalRow[] = [];
  const claimTails = new Map<string, Promise<void>>();

  function lockProject<T>(projectId: string, fn: () => Promise<T>): Promise<T> {
    const prev = claimTails.get(projectId) ?? Promise.resolve();
    let release = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    claimTails.set(
      projectId,
      prev.then(() => gate),
    );
    return prev.then(fn, fn).finally(() => release());
  }

  const store: AuditStore = {
    async createRun(draft) {
      const run: AuditRun = {
        id: randomUUID(),
        projectId: draft.projectId,
        status: "running",
        mode: draft.mode,
        pageCap: draft.pageCap,
        pagesCrawled: 0,
        issueCount: 0,
        coverage: "complete",
        passIndex: draft.passIndex ?? 1,
        continuesFrom: draft.continuesFrom ?? null,
        error: null,
        startedAt: draft.startedAt,
        finishedAt: null,
        fetchedUrls: null,
      };
      runs.push(run);
      return run;
    },
    async claimAuditRun(input: AuditClaimInput) {
      return lockProject(input.projectId, async () => applyMemoryClaim(input, runs, checkpoints));
    },
    async finishRun(projectId, runId, patch: AuditRunPatch) {
      const run = runs.find((item) => item.id === runId && item.projectId === projectId);
      if (!run) return null;
      run.status = patch.status;
      run.pagesCrawled = patch.pagesCrawled;
      run.issueCount = patch.issueCount;
      run.error = patch.error;
      run.finishedAt = patch.finishedAt;
      if (patch.coverage) run.coverage = patch.coverage;
      if (patch.fetchedUrls !== undefined) run.fetchedUrls = patch.fetchedUrls;
      return run;
    },
    async latestRun(projectId) {
      return newest(runs.filter((run) => run.projectId === projectId));
    },
    async latestCompleted(projectId) {
      return newest(runs.filter((run) => run.projectId === projectId && run.status === "completed"));
    },
    async listRuns(projectId, limit) {
      return runs
        .filter((run) => run.projectId === projectId)
        .sort((a, b) => b.startedAt.getTime() - a.startedAt.getTime())
        .slice(0, limit)
        .map(({ fetchedUrls: _unused, ...summary }) => summary);
    },
    async getRun(projectId, runId) {
      return runs.find((run) => run.id === runId && run.projectId === projectId) ?? null;
    },
    async insertIssues(projectId, drafts: AuditIssueInsert[]) {
      const saved: StoredAuditIssue[] = [];
      const now = new Date();
      for (const draft of drafts) {
        if (draft.projectId !== projectId) throw new Error("Issue project does not match the audit.");
        const run = runs.find((item) => item.id === draft.runId && item.projectId === projectId);
        if (!run) throw new Error("Audit run not found for this project.");
        const issue: StoredAuditIssue = { ...draft, id: randomUUID(), createdAt: now, updatedAt: now };
        issues.push(issue);
        saved.push(issue);
      }
      return saved;
    },
    async listIssues(projectId, runId) {
      return issues
        .filter((issue) => issue.projectId === projectId && issue.runId === runId)
        .sort((a, b) => b.priority - a.priority || a.url.localeCompare(b.url));
    },
    async completedRunsForProjects(projectIds) {
      const ids = new Set(projectIds);
      return runs
        .filter((run) => ids.has(run.projectId) && run.status === "completed")
        .map((run) => ({
          id: run.id,
          projectId: run.projectId,
          status: run.status,
          pagesCrawled: run.pagesCrawled,
          pageCap: run.pageCap,
          coverage: run.coverage,
          startedAt: run.startedAt,
        }));
    },
    async issueFlagsForRuns(runIds) {
      const ids = new Set(runIds);
      return issues
        .filter((issue) => ids.has(issue.runId))
        .map((issue) => ({ projectId: issue.projectId, runId: issue.runId, code: issue.code, severity: issue.severity, status: issue.status }));
    },
    async getIssue(projectId, issueId) {
      return issues.find((issue) => issue.id === issueId && issue.projectId === projectId) ?? null;
    },
    async setIssueStatus(projectId, issueId, status, updatedAt) {
      const issue = issues.find((item) => item.id === issueId && item.projectId === projectId);
      if (!issue) return null;
      issue.status = status;
      issue.updatedAt = updatedAt;
      return issue;
    },
    async createFix(draft: CmsFixDraft) {
      const issue = issues.find((item) => item.id === draft.issueId && item.projectId === draft.projectId);
      if (!issue) throw new Error("Issue not found for this project.");
      const fix: CmsFix = { ...draft, id: randomUUID(), createdAt: new Date() };
      fixes.push(fix);
      return fix;
    },
    async listFixes(projectId) {
      return fixes.filter((fix) => fix.projectId === projectId).sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    },
    async getFix(projectId, fixId) {
      return fixes.find((fix) => fix.id === fixId && fix.projectId === projectId) ?? null;
    },
    async updateFix(projectId, fixId, patch: CmsFixPatch) {
      const fix = fixes.find((item) => item.id === fixId && item.projectId === projectId);
      if (!fix) return null;
      Object.assign(fix, patch);
      return fix;
    },
    async recordExport(draft) {
      const issue = issues.find((item) => item.id === draft.issueId && item.projectId === draft.projectId);
      if (!issue) throw new Error("Issue not found for this project.");
      const record: AsanaExportRecord = { ...draft, id: randomUUID() };
      exports.push(record);
      return record;
    },
    async listExports(projectId) {
      return exports.filter((item) => item.projectId === projectId).sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    },
    async saveCaptures(projectId, runId, rows: PageCaptureDraft[]) {
      const run = runs.find((item) => item.id === runId && item.projectId === projectId);
      if (!run) throw new Error("Audit run not found for this project.");
      const taken = new Set(captures.filter((row) => row.runId === runId).map(captureSlot));
      const saved = dedupeCaptures(rows)
        .filter((row) => !taken.has(captureSlot(row)))
        .map((row) => ({ ...row, id: randomUUID(), projectId, runId, createdAt: new Date() }));
      captures.push(...saved);
      return saved;
    },
    async listCaptures(projectId, runId) {
      return captures.filter((row) => row.projectId === projectId && row.runId === runId);
    },
    async saveAgentTraces(projectId, runId, traces: AgentTrace[]) {
      const run = runs.find((item) => item.id === runId && item.projectId === projectId);
      if (!run) throw new Error("Audit run not found for this project.");
      agentTraces.push(...traces.map((trace) => ({ projectId, runId, trace })));
    },
    async listAgentTraces(projectId, runId) {
      return agentTraces.filter((row) => row.projectId === projectId && row.runId === runId).map((row) => row.trace);
    },
    async saveProbes(projectId, runId, rows) {
      const run = runs.find((item) => item.id === runId && item.projectId === projectId);
      if (!run) throw new Error("Audit run not found for this project.");
      probes.push(...rows.map((row) => ({ projectId, runId, ...row })));
    },
    async listProbes(projectId, runId) {
      return probes
        .filter((row) => row.projectId === projectId && row.runId === runId)
        .map(({ token, outcome, status }) => ({ token, outcome, status }));
    },
    async getRenderSettings(projectId) {
      const saved = renderSettings.get(projectId);
      return { optIn: saved?.optIn ?? false, viewport: saved?.viewport ?? "desktop", stored: true };
    },
    async saveRenderSettings(projectId, settings) {
      renderSettings.set(projectId, { optIn: settings.optIn, viewport: settings.viewport });
      return { ok: true };
    },
    async saveRenderPages(projectId, runId, rows) {
      const run = runs.find((item) => item.id === runId && item.projectId === projectId);
      if (!run) throw new Error("Audit run not found for this project.");
      for (const row of rows) {
        const existing = renderPages.find((item) => item.projectId === projectId && item.runId === runId && item.url === row.url);
        if (existing) {
          existing.renderState = row.renderState;
          existing.detail = row.detail;
        } else renderPages.push({ projectId, runId, url: row.url, renderState: row.renderState, detail: row.detail });
      }
    },
    async listRenderPages(projectId, runId) {
      return {
        available: true,
        rows: renderPages
          .filter((row) => row.projectId === projectId && row.runId === runId)
          .map(({ url, renderState, detail }) => ({ url, renderState, detail })),
      };
    },
    async saveSiteRetrievals(projectId, runId, observation: RetrievalObservation) {
      const run = runs.find((item) => item.id === runId && item.projectId === projectId);
      if (!run) throw new Error("Audit run not found for this project.");
      for (const prompt of observation.prompts) {
        retrievals.push({
          id: randomUUID(),
          projectId,
          runId,
          promptText: prompt.prompt,
          methodId: prompt.methodId,
          state: prompt.state,
          trace: { steps: prompt.steps, note: observation.note },
          createdAt: new Date(),
        });
      }
    },
    async listSiteRetrievals(projectId, runId) {
      return { available: true, rows: retrievals.filter((row) => row.projectId === projectId && row.runId === runId) };
    },
    async saveCheckpoint(projectId, runId, checkpoint) {
      const run = runs.find((item) => item.id === runId && item.projectId === projectId);
      if (!run) throw new Error("Audit run not found for this project.");
      checkpoints.set(checkpointKey(projectId, runId), checkpoint);
    },
    async getCheckpoint(projectId, runId) {
      return checkpoints.get(checkpointKey(projectId, runId)) ?? null;
    },
    async deleteCheckpoint(projectId, runId) {
      checkpoints.delete(checkpointKey(projectId, runId));
    },
    async deleteProjectCheckpoints(projectId) {
      for (const key of [...checkpoints.keys()]) {
        if (key.startsWith(`${projectId}:`)) checkpoints.delete(key);
      }
    },
  };

  return {
    store,
    drop(projectId: string) {
      const issueIds = new Set(issues.filter((issue) => issue.projectId === projectId).map((issue) => issue.id));
      removeWhere(runs, (run) => run.projectId === projectId);
      removeWhere(issues, (issue) => issue.projectId === projectId);
      removeWhere(fixes, (fix) => fix.projectId === projectId || issueIds.has(fix.issueId));
      removeWhere(exports, (item) => item.projectId === projectId || issueIds.has(item.issueId));
      for (const key of checkpoints.keys()) {
        if (key.startsWith(`${projectId}:`)) checkpoints.delete(key);
      }
      removeWhere(captures, (row) => row.projectId === projectId);
    },
  };
}

function applyMemoryClaim(input: AuditClaimInput, runs: AuditRun[], checkpoints: Map<string, CrawlCheckpoint>): AuditClaimResult {
  const latest = newest(runs.filter((run) => run.projectId === input.projectId));
  const completed = newest(runs.filter((run) => run.projectId === input.projectId && run.status === "completed"));
  const decision = decideAuditClaim({
    now: input.now,
    leaseMs: input.leaseMs,
    mode: input.mode,
    pageCap: input.pageCap,
    domain: input.domain,
    token: input.token,
    latest,
    latestCheckpoint: readCheckpoint(checkpoints, input.projectId, latest?.id ?? null),
    latestCompleted: completed,
    completedCheckpoint: readCheckpoint(checkpoints, input.projectId, completed?.id ?? null),
  });
  if (decision.type === "busy") return { outcome: "busy", run: decision.run };
  if (decision.type === "resume") {
    decision.run.startedAt = input.now;
    decision.run.pagesCrawled = decision.pagesCrawled;
    decision.run.error = decision.error;
    checkpoints.set(checkpointKey(input.projectId, decision.run.id), decision.checkpoint);
    return { outcome: "ready", run: decision.run, prior: { run: decision.run, checkpoint: decision.checkpoint }, resumedSameRun: true };
  }
  if (decision.fail) {
    decision.fail.status = "failed";
    decision.fail.pagesCrawled = decision.fail.pagesCrawled;
    decision.fail.issueCount = decision.fail.issueCount;
    decision.fail.error = staleAuditRunMessage(input.leaseMs);
    decision.fail.finishedAt = input.now;
  }
  input.beforeCreate?.();
  const run: AuditRun = {
    id: randomUUID(),
    projectId: input.projectId,
    status: "running",
    mode: input.mode,
    pageCap: input.pageCap,
    pagesCrawled: decision.pagesCrawled,
    issueCount: 0,
    coverage: "complete",
    passIndex: decision.passIndex,
    continuesFrom: decision.continuesFrom,
    error: decision.error,
    startedAt: input.now,
    finishedAt: null,
    fetchedUrls: null,
  };
  runs.push(run);
  if (decision.seed) checkpoints.set(checkpointKey(input.projectId, run.id), decision.seed);
  return { outcome: "ready", run, prior: decision.prior, resumedSameRun: false };
}

function readCheckpoint(checkpoints: Map<string, CrawlCheckpoint>, projectId: string, runId: string | null): CrawlCheckpoint | null {
  if (!runId) return null;
  const stored = checkpoints.get(checkpointKey(projectId, runId)) ?? null;
  return stored && isCrawlCheckpoint(stored) ? stored : null;
}

function checkpointKey(projectId: string, runId: string): string {
  return `${projectId}:${runId}`;
}

function newest(runs: AuditRun[]): AuditRun | null {
  return [...runs].sort((a, b) => b.startedAt.getTime() - a.startedAt.getTime())[0] ?? null;
}

function removeWhere<T>(items: T[], predicate: (item: T) => boolean) {
  for (let index = items.length - 1; index >= 0; index -= 1) {
    if (predicate(items[index] as T)) items.splice(index, 1);
  }
}
