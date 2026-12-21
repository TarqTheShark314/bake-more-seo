import { applyRankScheduleWarning, classifyGscSyncFailure, logScheduleWarningFailure, readStoredGscReason, recordGscSyncWarning } from "@/lib/alerts/sync-warnings";
import type { DataForSeoClient } from "@/lib/dataforseo/client";
import { authorizeSchedule } from "@/lib/schedule/auth";
import { probeScheduledAudits, runScheduledAuditBatch } from "@/lib/schedule/audits";
import { parseScheduleBody, selectScheduleProjects } from "@/lib/schedule/batch";
import { aeoScheduleDeadline } from "@/lib/aeo/call-window";
import { runScheduledAeoBatch } from "@/lib/aeo/run";
import { rankQueueEnabled, runQueuedRankBatch } from "@/lib/ranks/queue";
import { runScheduledRankBatch } from "@/lib/ranks/run";
import { refreshResearchBatch } from "@/lib/schedule/refresh";
import { parseGscBody } from "@/lib/gsc/ingest";
import { handleGscSync } from "@/lib/gsc/sync";
import { clientProjects } from "@/lib/projects/system";
import type { Stores } from "@/lib/store/types";

type ScheduleDeps = {
  env: NodeJS.ProcessEnv;
  authorization: string | null;
  body: unknown;
  stores: Stores;
  now?: Date;
};

function unauthorized(env: NodeJS.ProcessEnv, authorization: string | null) {
  const auth = authorizeSchedule(env, authorization);
  if (!auth.ok) return { status: auth.status, body: { ok: false, error: auth.message } };
  return null;
}

export async function handleResearchSchedule(
  input: ScheduleDeps & { client: DataForSeoClient; budgetSource: "live" | "mock" },
): Promise<{ status: number; body: Record<string, unknown> }> {
  const denied = unauthorized(input.env, input.authorization);
  if (denied) return denied;
  const parsed = parseScheduleBody(input.body);
  if (!parsed.ok) return { status: 400, body: { ok: false, error: parsed.message } };
  if (input.budgetSource === "live" && parsed.value.force) {
    return {
      status: 400,
      body: {
        ok: false,
        error: "force is refused while DataForSEO is live. Wait for the cache TTL or raise it only after a one-project check. The scheduled workflow stays cache-first.",
      },
    };
  }

  const projects = clientProjects(await input.stores.projects.list());
  const selected = selectScheduleProjects(projects, parsed.value);
  if (!selected.ok) return { status: selected.status, body: { ok: false, error: selected.message } };

  const batch = await refreshResearchBatch(
    {
      stores: input.stores,
      client: input.client,
      budgetSource: input.budgetSource,
      now: input.now,
    },
    selected.value.selected,
    { now: input.now, force: parsed.value.force },
  );

  return {
    status: 200,
    body: {
      ok: true,
      mode: input.budgetSource,
      force: parsed.value.force,
      batch: {
        offset: selected.value.offset,
        limit: selected.value.limit,
        processed: batch.projects.length,
        totalProjects: selected.value.total,
        nextOffset: selected.value.nextOffset,
        done: selected.value.done,
      },
      queries: batch.queries,
      cacheHits: batch.cacheHits,
      cacheMisses: batch.cacheMisses,
      vendorCalls: batch.vendorCalls,
      budgetStops: batch.budgetStops,
      errors: batch.errors,
      costUsd: batch.costUsd,
      durationMs: batch.durationMs,
      projects: batch.projects,
    },
  };
}

export async function handleAuditSchedule(input: ScheduleDeps): Promise<{ status: number; body: Record<string, unknown> }> {
  const denied = unauthorized(input.env, input.authorization);
  if (denied) return denied;
  const parsed = parseScheduleBody(input.body);
  if (!parsed.ok) return { status: 400, body: { ok: false, error: parsed.message } };

  const projects = clientProjects(await input.stores.projects.list());
  const selected = selectScheduleProjects(projects, parsed.value);
  if (!selected.ok) return { status: selected.status, body: { ok: false, error: selected.message } };

  if (parsed.value.probe) {
    const probed = await probeScheduledAudits({ projects: selected.value.selected, stores: input.stores });
    return {
      status: 200,
      body: {
        ok: true,
        probe: true,
        force: parsed.value.force,
        batch: {
          offset: selected.value.offset,
          limit: selected.value.limit,
          processed: probed.projects.length,
          totalProjects: selected.value.total,
          nextOffset: selected.value.nextOffset,
          done: selected.value.done,
        },
        ran: probed.projects.filter((item) => item.needsAnotherPass).length,
        skipped: probed.projects.filter((item) => !item.needsAnotherPass).length,
        failed: 0,
        needsAnotherPass: probed.needsAnotherPass,
        issueCount: probed.projects.reduce((sum, item) => sum + item.issueCount, 0),
        durationMs: 0,
        projects: probed.projects,
      },
    };
  }

  const batch = await runScheduledAuditBatch({
    projects: selected.value.selected,
    stores: input.stores,
    env: input.env,
    now: input.now,
    force: parsed.value.force,
  });

  return {
    status: 200,
    body: {
      ok: true,
      probe: false,
      force: parsed.value.force,
      batch: {
        offset: selected.value.offset,
        limit: selected.value.limit,
        processed: batch.projects.length,
        totalProjects: selected.value.total,
        nextOffset: selected.value.nextOffset,
        done: selected.value.done,
      },
      ran: batch.ran,
      skipped: batch.skipped,
      failed: batch.failed,
      needsAnotherPass: batch.needsAnotherPass,
      issueCount: batch.issueCount,
      durationMs: batch.durationMs,
      projects: batch.projects,
    },
  };
}

function rankPhase(body: unknown): "post" | "collect" {
  if (!body || typeof body !== "object" || Array.isArray(body)) return "post";
  return (body as { phase?: unknown }).phase === "collect" ? "collect" : "post";
}

function scheduleAttempt(body: unknown): number {
  if (!body || typeof body !== "object" || Array.isArray(body)) return 1;
  const attempt = (body as { attempt?: unknown }).attempt;
  if (typeof attempt !== "number" || !Number.isInteger(attempt) || attempt < 1 || attempt > 100) return 1;
  return attempt;
}

export async function handleRankSchedule(
  input: ScheduleDeps & { client: DataForSeoClient; budgetSource: "live" | "mock"; budgetMs?: number },
): Promise<{ status: number; body: Record<string, unknown> }> {
  const denied = unauthorized(input.env, input.authorization);
  if (denied) return denied;
  const parsed = parseScheduleBody(input.body);
  if (!parsed.ok) return { status: 400, body: { ok: false, error: parsed.message } };
  if (input.budgetSource === "live" && parsed.value.force) {
    return {
      status: 400,
      body: {
        ok: false,
        error: "force is refused while DataForSEO is live. The weekly rank job waits seven days so a cron cannot pull the same SERPs twice.",
      },
    };
  }

  const projects = clientProjects(await input.stores.projects.list());
  const selected = selectScheduleProjects(projects, parsed.value);
  if (!selected.ok) return { status: selected.status, body: { ok: false, error: selected.message } };

  const phase = rankPhase(input.body);
  const batch = rankQueueEnabled(input.env)
    ? await runQueuedRankBatch({
        projects: selected.value.selected,
        stores: input.stores,
        client: input.client,
        env: input.env,
        now: input.now,
        phase,
      })
    : await runScheduledRankBatch({
        projects: selected.value.selected,
        stores: input.stores,
        client: input.client,
        env: input.env,
        now: input.now,
        force: parsed.value.force,
        budgetMs: input.budgetMs,
      });
  const now = input.now ?? new Date();
  const attempt = scheduleAttempt(input.body);
  for (const project of batch.projects) {
    try {
      await applyRankScheduleWarning({
        alerts: input.stores.alerts,
        projectId: project.projectId,
        projectName: project.name,
        attempt,
        incomplete: project.incomplete,
        uncheckedCount: project.uncheckedCount,
        keywordCount: project.keywordCount,
        now,
      });
    } catch (error) {
      logScheduleWarningFailure("ranks", error);
    }
  }
  const keywordsLeft = batch.projects.some((item) => item.incomplete);

  return {
    status: keywordsLeft ? 202 : 200,
    body: {
      ok: true,
      done: !keywordsLeft,
      mode: input.budgetSource,
      force: parsed.value.force,
      attempt,
      batch: {
        offset: selected.value.offset,
        limit: selected.value.limit,
        processed: batch.projects.length,
        totalProjects: selected.value.total,
        nextOffset: keywordsLeft ? selected.value.offset : selected.value.nextOffset,
        done: keywordsLeft ? false : selected.value.done,
      },
      ran: batch.ran,
      skipped: batch.skipped,
      failed: batch.failed,
      keywordCount: batch.keywordCount,
      costUsd: batch.costUsd,
      durationMs: batch.durationMs,
      projects: batch.projects,
    },
  };
}

export async function handleAeoSchedule(
  input: ScheduleDeps & { client: DataForSeoClient; budgetSource: "live" | "mock" },
): Promise<{ status: number; body: Record<string, unknown> }> {
  const denied = unauthorized(input.env, input.authorization);
  if (denied) return denied;
  const parsed = parseScheduleBody(input.body);
  if (!parsed.ok) return { status: 400, body: { ok: false, error: parsed.message } };
  if (input.budgetSource === "live" && parsed.value.force) {
    return {
      status: 400,
      body: {
        ok: false,
        error: "force is refused while DataForSEO is live. The monthly AEO job waits 30 days so a cron cannot pull the same prompts twice.",
      },
    };
  }

  const projects = clientProjects(await input.stores.projects.list());
  const selected = selectScheduleProjects(projects, parsed.value);
  if (!selected.ok) return { status: selected.status, body: { ok: false, error: selected.message } };

  const startedAt = input.now?.getTime() ?? Date.now();
  const batch = await runScheduledAeoBatch({
    projects: selected.value.selected,
    stores: input.stores,
    client: input.client,
    env: input.env,
    now: input.now,
    force: parsed.value.force,
    deadlineAt: aeoScheduleDeadline(startedAt),
  });

  return {
    status: 200,
    body: {
      ok: true,
      mode: input.budgetSource,
      force: parsed.value.force,
      batch: {
        offset: selected.value.offset,
        limit: selected.value.limit,
        processed: batch.projects.length,
        totalProjects: selected.value.total,
        nextOffset: selected.value.nextOffset,
        done: selected.value.done,
      },
      ran: batch.ran,
      skipped: batch.skipped,
      failed: batch.failed,
      promptCount: batch.promptCount,
      costUsd: batch.costUsd,
      durationMs: batch.durationMs,
      projects: batch.projects,
    },
  };
}

export async function handleGscSchedule(input: {
  env: NodeJS.ProcessEnv;
  authorization: string | null;
  body: unknown;
  stores: Stores;
}): Promise<{ status: number; body: Record<string, unknown> }> {
  const denied = unauthorized(input.env, input.authorization);
  if (denied) return denied;
  const parsed = parseGscBody(input.body);
  if (!parsed.ok) return { status: 400, body: { ok: false, error: parsed.message } };
  const project = parsed.value.projectId
    ? await input.stores.projects.get(parsed.value.projectId)
    : await input.stores.projects.getByGscProperty(parsed.value.gscProperty ?? "");
  if (!project) return { status: 404, body: { ok: false, error: "Project not found." } };
  if (project.systemKey !== null) {
    return { status: 400, body: { ok: false, error: "The Prospects project does not accept Search Console rows." } };
  }
  const upserted = await input.stores.gsc.upsertRows(project.id, parsed.value.period, parsed.value.rows);
  return { status: 200, body: { ok: true, projectId: project.id, period: parsed.value.period, upserted } };
}

const GSC_RUN_WINDOW_MS = 12 * 60 * 60 * 1000;

/**
 * A page that is not the last one stays 2xx so n8n keeps paging.
 * The completed batch is 502 when this page or an earlier page in the run failed.
 */
async function gscBatchFailed(
  stores: Stores,
  projects: Array<{ id: string }>,
  pageFailed: boolean,
  done: boolean,
  now: Date,
): Promise<boolean> {
  if (!done) return false;
  if (pageFailed) return true;
  for (const project of projects) {
    const connection = await stores.gsc.getConnection(project.id);
    if (connection?.lastSyncStatus !== "error") continue;
    const stored = readStoredGscReason(connection.lastSyncError);
    const attempt = stored.attempt ?? connection.lastSyncAt;
    if (attempt && now.getTime() - attempt.getTime() >= 0 && now.getTime() - attempt.getTime() < GSC_RUN_WINDOW_MS) return true;
  }
  return false;
}

/** Re-read Search Console for connected projects. Uses the same lock as a manual refresh. */
export async function handleGscRefreshSchedule(
  input: ScheduleDeps & { fetchImpl?: (input: string, init?: RequestInit) => Promise<Response> },
): Promise<{ status: number; body: Record<string, unknown> }> {
  const denied = unauthorized(input.env, input.authorization);
  if (denied) return denied;
  const parsed = parseScheduleBody(input.body);
  if (!parsed.ok) return { status: 400, body: { ok: false, error: parsed.message } };

  const connections = await input.stores.gsc.listConnections();
  const connectedIds = new Set(connections.map((connection) => connection.projectId));
  const projects = clientProjects(await input.stores.projects.list()).filter(
    (project) => project.gscProperty !== null && connectedIds.has(project.id),
  );
  const selected = selectScheduleProjects(projects, parsed.value);
  if (!selected.ok) return { status: selected.status, body: { ok: false, error: selected.message } };

  const now = input.now ?? new Date();
  const results: Array<{ projectId: string; name: string; status: number; ok: boolean; sync: string | null; error: string | null }> = [];
  const failures: Array<{ projectId: string; reason: string }> = [];
  for (const project of selected.value.selected) {
    const result = await handleGscSync({
      stores: input.stores,
      projectId: project.id,
      env: input.env,
      now,
      fetchImpl: input.fetchImpl,
    });
    const reason = result.body.ok
      ? null
      : classifyGscSyncFailure({ message: result.body.error, status: result.body.providerStatus, code: result.body.providerCode });
    results.push({
      projectId: project.id,
      name: project.name,
      status: result.status,
      ok: result.body.ok,
      sync: result.body.status ?? null,
      error: reason,
    });
    if (reason) {
      failures.push({ projectId: project.id, reason });
      try {
        await recordGscSyncWarning(input.stores.alerts, {
          projectId: project.id,
          projectName: project.name,
          message: result.body.error,
          status: result.body.providerStatus,
          code: result.body.providerCode,
          reason,
          now,
        });
      } catch (error) {
        logScheduleWarningFailure("gsc-sync", error);
      }
    }
  }

  const runFailed = await gscBatchFailed(input.stores, projects, failures.length > 0, selected.value.done, now);
  return {
    status: runFailed ? 502 : 200,
    body: {
      ok: !runFailed,
      done: selected.value.done,
      batch: {
        offset: selected.value.offset,
        limit: selected.value.limit,
        processed: results.length,
        totalProjects: selected.value.total,
        nextOffset: selected.value.nextOffset,
        done: selected.value.done,
      },
      failures,
      projects: results,
    },
  };
}
