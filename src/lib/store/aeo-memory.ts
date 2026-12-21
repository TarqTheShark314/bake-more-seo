import { randomUUID } from "node:crypto";
import { classifyExistingClaim } from "@/lib/aeo/call-window";
import { AEO_ENGINES } from "@/lib/aeo/types";
import { parseAeoPrompts } from "@/lib/aeo/prompts";
import type {
  AeoCheck,
  AeoCheckPatch,
  AeoMentionSnapshot,
  AeoMentionSnapshotDraft,
  AeoPrompt,
  AeoResult,
  AeoResultDraft,
  AeoStore,
  AeoSurfaceRun,
  AeoSurfaceRunDraft,
} from "@/lib/store/types";

function promptKey(text: string): string {
  return text.toLowerCase();
}

function byCreated(a: AeoPrompt, b: AeoPrompt): number {
  return a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id);
}

function engineIndex(engine: string): number {
  const index = AEO_ENGINES.indexOf(engine as (typeof AEO_ENGINES)[number]);
  return index === -1 ? AEO_ENGINES.length : index;
}

function byPromptEngine(a: { prompt: string; engine: string }, b: { prompt: string; engine: string }): number {
  return a.prompt.localeCompare(b.prompt) || engineIndex(a.engine) - engineIndex(b.engine);
}

function newestCompleted(rows: AeoCheck[]): AeoCheck | null {
  return rows.sort((a, b) => b.startedAt.getTime() - a.startedAt.getTime())[0] ?? null;
}

export function createMemoryAeoStore() {
  const prompts: AeoPrompt[] = [];
  const checks: AeoCheck[] = [];
  const results: AeoResult[] = [];
  const snapshots: AeoMentionSnapshot[] = [];
  const surfaces: AeoSurfaceRun[] = [];
  const claims = new Map<string, { checkId: string | null; createdAt: Date }>();

  const store: AeoStore = {
    async listPrompts(projectId) {
      return prompts.filter((row) => row.projectId === projectId).sort(byCreated);
    },
    async replacePrompts(projectId, rows) {
      const parsed = parseAeoPrompts(rows);
      const now = new Date();
      const existing = new Map(prompts.filter((row) => row.projectId === projectId).map((row) => [promptKey(row.text), row]));
      const next: AeoPrompt[] = parsed.map((draft, index) => {
        const kept = existing.get(promptKey(draft.text));
        if (kept) {
          kept.text = draft.text;
          kept.intent = draft.intent;
          kept.active = draft.active;
          return kept;
        }
        return {
          id: randomUUID(),
          projectId,
          text: draft.text,
          intent: draft.intent,
          active: draft.active,
          createdAt: new Date(now.getTime() + index),
        };
      });
      for (let i = prompts.length - 1; i >= 0; i -= 1) {
        if (prompts[i]?.projectId === projectId) prompts.splice(i, 1);
      }
      prompts.push(...next);
      const live = new Set(next.map((row) => row.id));
      for (const result of results) {
        if (result.projectId === projectId && result.promptId && !live.has(result.promptId)) result.promptId = null;
      }
      return store.listPrompts(projectId);
    },
    async createCheck(draft) {
      const check: AeoCheck = {
        id: randomUUID(),
        projectId: draft.projectId,
        status: "running",
        mode: draft.mode,
        promptCount: 0,
        costUsd: 0,
        error: null,
        startedAt: draft.startedAt,
        finishedAt: null,
      };
      checks.push(check);
      return check;
    },
    async finishCheck(projectId, checkId, patch: AeoCheckPatch) {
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
    async insertResults(projectId, rows: AeoResultDraft[]) {
      assertOwned(projectId, rows, checks, "AEO result project does not match.");
      const saved: AeoResult[] = [];
      for (const draft of rows) {
        const existing = results.find(
          (row) => row.checkId === draft.checkId && row.engine === draft.engine && row.prompt.trim().toLowerCase() === draft.prompt.trim().toLowerCase(),
        );
        if (existing) {
          saved.push(existing);
          continue;
        }
        const result: AeoResult = { ...draft, id: randomUUID() };
        results.push(result);
        saved.push(result);
      }
      return saved;
    },
    async claimEngine(projectId, checkId, promptKey, engine) {
      const key = `${projectId}\u0000${promptKey}\u0000${engine}`;
      const existing = claims.get(key);
      if (!existing) {
        claims.set(key, { checkId, createdAt: new Date() });
        return "claimed";
      }
      return classifyExistingClaim({
        existingCheckId: existing.checkId,
        existingCreatedAt: existing.createdAt,
        checkId,
        now: Date.now(),
      });
    },
    async releaseClaims(checkId) {
      for (const [key, claim] of claims) {
        if (claim.checkId === checkId) claims.delete(key);
      }
    },
    async releaseStaleClaims(projectId, before) {
      for (const [key, claim] of claims) {
        if (!key.startsWith(`${projectId}\u0000`)) continue;
        if (claim.checkId !== null && claim.createdAt.getTime() < before.getTime()) claims.delete(key);
      }
    },
    async releaseSurfaceClaimsBefore(projectId, before) {
      for (const [key, claim] of claims) {
        if (!key.startsWith(`${projectId}\u0000`)) continue;
        if (claim.checkId === null && claim.createdAt.getTime() < before.getTime()) claims.delete(key);
      }
    },
    async listResults(projectId, checkId) {
      return results.filter((row) => row.projectId === projectId && row.checkId === checkId).sort(byPromptEngine);
    },
    async insertSnapshots(projectId, rows: AeoMentionSnapshotDraft[]) {
      assertOwned(projectId, rows, checks, "AEO snapshot project does not match.");
      const saved: AeoMentionSnapshot[] = [];
      for (const draft of rows) {
        const existing = snapshots.find((row) => row.checkId === draft.checkId && row.engine === draft.engine);
        if (existing) {
          existing.origin = draft.origin;
          existing.mentionCount = draft.mentionCount;
          existing.competitors = draft.competitors;
          saved.push(existing);
          continue;
        }
        const snapshot: AeoMentionSnapshot = { ...draft, id: randomUUID() };
        snapshots.push(snapshot);
        saved.push(snapshot);
      }
      return saved;
    },
    async updateSnapshots(projectId, checkId, rows) {
      for (const row of rows) {
        const found = snapshots.find((item) => item.projectId === projectId && item.checkId === checkId && item.engine === row.engine);
        if (!found) continue;
        found.origin = row.origin;
        found.mentionCount = row.mentionCount;
        found.competitors = row.competitors;
      }
    },
    async listSnapshots(projectId, checkId) {
      return snapshots
        .filter((row) => row.projectId === projectId && row.checkId === checkId)
        .sort((a, b) => engineIndex(a.engine) - engineIndex(b.engine));
    },
    async completedChecksForProjects(projectIds) {
      const ids = new Set(projectIds);
      return checks.filter((check) => ids.has(check.projectId) && check.status === "completed");
    },
    async resultsForChecks(checkIds) {
      const ids = new Set(checkIds);
      return results.filter((row) => ids.has(row.checkId)).map((row) => ({ ...row, excerpt: null }));
    },
    async snapshotsForChecks(checkIds) {
      const ids = new Set(checkIds);
      return snapshots.filter((row) => ids.has(row.checkId));
    },
    async insertSurfaceRuns(projectId, rows: AeoSurfaceRunDraft[]) {
      for (const draft of rows) {
        if (draft.projectId !== projectId) throw new Error("AEO surface project does not match.");
      }
      const saved = rows.map((draft) => {
        const row: AeoSurfaceRun = { ...draft, id: randomUUID() };
        surfaces.push(row);
        return row;
      });
      return saved;
    },
    async listSurfaceRuns(projectId, limit) {
      return surfaces
        .filter((row) => row.projectId === projectId)
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || b.id.localeCompare(a.id))
        .slice(0, limit);
    },
    async listSurfaceRunsSince(projectId, since, kinds) {
      const wanted = new Set(kinds);
      return surfaces
        .filter((row) => row.projectId === projectId && wanted.has(row.kind) && row.createdAt.getTime() >= since.getTime())
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || b.id.localeCompare(a.id));
    },
  };

  return {
    store,
    drop(projectId: string) {
      for (let i = prompts.length - 1; i >= 0; i -= 1) if (prompts[i]?.projectId === projectId) prompts.splice(i, 1);
      for (let i = checks.length - 1; i >= 0; i -= 1) if (checks[i]?.projectId === projectId) checks.splice(i, 1);
      for (let i = results.length - 1; i >= 0; i -= 1) if (results[i]?.projectId === projectId) results.splice(i, 1);
      for (let i = snapshots.length - 1; i >= 0; i -= 1) if (snapshots[i]?.projectId === projectId) snapshots.splice(i, 1);
      for (let i = surfaces.length - 1; i >= 0; i -= 1) if (surfaces[i]?.projectId === projectId) surfaces.splice(i, 1);
    },
  };
}

function assertOwned(
  projectId: string,
  rows: Array<{ projectId: string; checkId: string }>,
  checks: AeoCheck[],
  projectMessage: string,
) {
  for (const draft of rows) {
    if (draft.projectId !== projectId) throw new Error(projectMessage);
    const check = checks.find((item) => item.id === draft.checkId && item.projectId === projectId);
    if (!check) throw new Error("AEO check not found for this project.");
  }
}
