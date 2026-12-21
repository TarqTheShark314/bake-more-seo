import { encodeGscLoading, encodeGscSyncError, gscFailureMessage, classifyGscSyncFailure, logScheduleWarningFailure, readStoredGscReason, recordGscSyncWarning, resolveGscSyncWarnings } from "@/lib/alerts/sync-warnings";
import { fetchSearchAnalytics, gscReportWindows, refreshGscAccessToken, type GscFetch } from "@/lib/gsc/analytics";
import { assignGscProperty } from "@/lib/gsc/assign";
import { isSeededDemoSnapshot } from "@/lib/gsc/demo";
import { gscUsesLiveData } from "@/lib/gsc/mode";
import { persistGscRefreshToken, readStoredGscRefreshToken } from "@/lib/gsc/token";
import type { GscSnapshotDraft, Stores } from "@/lib/store/types";

const CONNECT_AGAIN = "Connect Search Console again to load queries for this property.";
const UNREADABLE = "Saved Google access could not be read. Connect Search Console again.";
const NOT_CONFIGURED = "Google sign-in is not configured. Set the client id and secret, then connect again.";

async function removeSeededDemo(stores: Stores, projectId: string): Promise<void> {
  const rows = await stores.gsc.listProject(projectId);
  const ids = rows.filter((row) => isSeededDemoSnapshot(row)).map((row) => row.id);
  if (ids.length === 0) return;
  await stores.gsc.deleteRows(projectId, ids);
}

type GscSyncFailure = { ok: false; message: string; providerStatus: number | null; providerCode: string | null };

function syncFailure(message: string, providerStatus: number | null = null, providerCode: string | null = null): GscSyncFailure {
  return { ok: false, message, providerStatus, providerCode };
}

async function failSync(
  stores: Stores,
  projectId: string,
  message: string,
  now: Date,
  signal: { status?: number | null; code?: string | null } = {},
): Promise<{ ok: false; message: string }> {
  await removeSeededDemo(stores, projectId);
  const signalFields = { message, status: signal.status ?? null, code: signal.code ?? null };
  const reason = classifyGscSyncFailure(signalFields);
  const sentence = gscFailureMessage(signalFields);
  await stores.gsc.saveSync(projectId, "error", encodeGscSyncError(reason, sentence, { code: signal.code, attempt: now }), null);
  await warnGscSync(stores, projectId, sentence, signalFields, now);
  return { ok: false, message: sentence };
}

async function warnGscSync(
  stores: Stores,
  projectId: string,
  message: string,
  signal: { status?: number | null; code?: string | null },
  now: Date,
): Promise<void> {
  const project = await stores.projects.get(projectId);
  if (!project) return;
  try {
    await recordGscSyncWarning(stores.alerts, {
      projectId,
      projectName: project.name,
      message,
      status: signal.status,
      code: signal.code,
      now,
    });
  } catch (error) {
    logScheduleWarningFailure("gsc-sync", error);
  }
}

export async function syncGscProject(input: {
  stores: Stores;
  projectId: string;
  env: Record<string, string | undefined>;
  now?: Date;
  fetchImpl?: GscFetch;
  accessToken?: string;
}): Promise<{ ok: true; status: "ok" | "empty" } | GscSyncFailure> {
  const now = input.now ?? new Date();
  const fetchImpl = input.fetchImpl ?? fetch;
  const project = await input.stores.projects.get(input.projectId);
  if (!project?.gscProperty) {
    const connection = await input.stores.gsc.getConnection(input.projectId);
    if (connection) {
      const failed = await failSync(input.stores, input.projectId, "Pick a Search Console property first.", now);
      return syncFailure(failed.message);
    }
    return syncFailure("Pick a Search Console property first.");
  }
  if (input.accessToken) return writeSearchAnalytics(input, project.gscProperty, input.accessToken, now, fetchImpl);
  const connection = await input.stores.gsc.getConnection(input.projectId);
  if (!connection) {
    await removeSeededDemo(input.stores, input.projectId);
    return syncFailure(CONNECT_AGAIN);
  }
  const clientId = input.env.GOOGLE_CLIENT_ID?.trim() ?? "";
  const clientSecret = input.env.GOOGLE_CLIENT_SECRET?.trim() ?? "";
  if (!clientId || !clientSecret) {
    const failed = await failSync(input.stores, input.projectId, NOT_CONFIGURED, now);
    return syncFailure(failed.message);
  }
  const refreshToken = readStoredGscRefreshToken(connection.refreshToken, input.env);
  if (!refreshToken) {
    const failed = await failSync(input.stores, input.projectId, UNREADABLE, now);
    return syncFailure(failed.message);
  }
  const refreshed = await refreshGscAccessToken({ clientId, clientSecret, refreshToken, fetchImpl });
  if (!refreshed.ok) {
    const failed = await failSync(input.stores, input.projectId, "", now, { status: refreshed.status, code: refreshed.code });
    return syncFailure(failed.message, refreshed.status, refreshed.code);
  }
  if (refreshed.refreshToken && refreshed.refreshToken !== refreshToken) {
    const saved = await persistGscRefreshToken(input.stores, input.env, input.projectId, refreshed.refreshToken, now);
    if (!saved.ok) {
      const failed = await failSync(input.stores, input.projectId, UNREADABLE, now);
      return syncFailure(failed.message);
    }
  }
  return writeSearchAnalytics(input, project.gscProperty, refreshed.accessToken, now, fetchImpl);
}

async function writeSearchAnalytics(
  input: { stores: Stores; projectId: string },
  siteUrl: string,
  accessToken: string,
  now: Date,
  fetchImpl: GscFetch,
): Promise<{ ok: true; status: "ok" | "empty" } | GscSyncFailure> {
  const windows = gscReportWindows(now);
  const [month, recent] = await Promise.all([
    fetchSearchAnalytics({ accessToken, siteUrl, window: windows.month, fetchImpl }),
    fetchSearchAnalytics({ accessToken, siteUrl, window: windows.recent, fetchImpl }),
  ]);
  if (!month.ok) {
    const failed = await failSync(input.stores, input.projectId, "", now, { status: month.status, code: month.code });
    return syncFailure(failed.message, month.status, month.code);
  }
  if (!recent.ok) {
    const failed = await failSync(input.stores, input.projectId, "", now, { status: recent.status, code: recent.code });
    return syncFailure(failed.message, recent.status, recent.code);
  }
  const batches = [windows.month, windows.recent].map((window, index) => ({
    period: window.period,
    rows: (index === 0 ? month.rows : recent.rows).map((row): GscSnapshotDraft => ({ ...row, source: "live" })),
  }));
  await input.stores.gsc.replaceRows(input.projectId, batches);
  const status = month.rows.length + recent.rows.length === 0 ? "empty" : "ok";
  await input.stores.gsc.saveSync(input.projectId, status, null, now);
  return { ok: true, status };
}

export async function assignGscPropertyAndSync(input: {
  stores: Stores;
  projectId: string;
  property: string;
  allowed?: readonly string[];
  env: Record<string, string | undefined>;
  now?: Date;
  fetchImpl?: GscFetch;
}): Promise<{ error: string | null }> {
  const assigned = await assignGscProperty(input.stores, {
    projectId: input.projectId,
    property: input.property,
    allowed: input.allowed,
  });
  if (assigned.error) return assigned;
  if (!gscUsesLiveData(input.env)) return { error: null };
  await syncGscProject(input);
  return { error: null };
}

/** A fresh `loading` row is an in-flight sync. Older than this, it is stale. */
export const GSC_SYNC_LOCK_MS = 70_000;

/** Loading stores its start on the error row so lastSyncAt can stay the last success. */
export function gscLockStartedAt(connection: { lastSyncAt: Date | null; lastSyncError: string | null }): number {
  const attempt = readStoredGscReason(connection.lastSyncError).attempt;
  return attempt?.getTime() ?? connection.lastSyncAt?.getTime() ?? 0;
}

export async function handleGscSync(input: {
  stores: Stores;
  projectId: string;
  env: Record<string, string | undefined>;
  now?: Date;
  fetchImpl?: GscFetch;
  force?: boolean;
}): Promise<{ status: number; body: { ok: boolean; status?: string; error?: string; providerStatus?: number | null; providerCode?: string | null } }> {
  const project = await input.stores.projects.get(input.projectId);
  if (!project) return { status: 404, body: { ok: false, error: "Project not found." } };
  const connection = await input.stores.gsc.getConnection(input.projectId);
  if (!connection) return { status: 409, body: { ok: false, error: "Connect Search Console first." } };
  const now = input.now ?? new Date();
  const started = gscLockStartedAt(connection);
  if (!input.force && connection.lastSyncStatus === "loading" && now.getTime() - started < GSC_SYNC_LOCK_MS) {
    return { status: 202, body: { ok: true, status: "loading" } };
  }
  await input.stores.gsc.saveSync(input.projectId, "loading", encodeGscLoading(now), null);
  let failure = gscFailureMessage({ status: 0, code: "network" });
  let providerStatus: number | null = null;
  let providerCode: string | null = null;
  let outcome: { status: number; body: { ok: boolean; status?: string; error?: string; providerStatus?: number | null; providerCode?: string | null } } = {
    status: 200,
    body: { ok: false, status: "error", error: failure, providerStatus, providerCode },
  };
  try {
    const result = await syncGscProject({ stores: input.stores, projectId: input.projectId, env: input.env, now, fetchImpl: input.fetchImpl });
    if (!result.ok) {
      failure = result.message;
      providerStatus = result.providerStatus;
      providerCode = result.providerCode;
      outcome = { status: 200, body: { ok: false, status: "error", error: result.message, providerStatus, providerCode } };
    } else {
      outcome = { status: 200, body: { ok: true, status: result.status } };
    }
  } catch {
    failure = gscFailureMessage({ status: 0, code: "network" });
    providerStatus = 0;
    providerCode = "network";
    outcome = { status: 200, body: { ok: false, status: "error", error: failure, providerStatus, providerCode } };
  } finally {
    const current = await input.stores.gsc.getConnection(input.projectId);
    if (current?.lastSyncStatus === "loading") {
      const sentence = gscFailureMessage({ status: providerStatus, code: providerCode, message: failure });
      await input.stores.gsc.saveSync(
        input.projectId,
        "error",
        encodeGscSyncError(classifyGscSyncFailure({ status: providerStatus, code: providerCode, message: sentence }), sentence, {
          code: providerCode,
          attempt: now,
        }),
        null,
      );
      await warnGscSync(input.stores, input.projectId, sentence, { status: providerStatus, code: providerCode }, now);
      outcome = { status: 200, body: { ok: false, status: "error", error: sentence, providerStatus, providerCode } };
    }
  }
  if (outcome.body.ok === true && (outcome.body.status === "ok" || outcome.body.status === "empty")) {
    try {
      await resolveGscSyncWarnings(input.stores.alerts, input.projectId);
    } catch (error) {
      logScheduleWarningFailure("gsc-sync", error);
    }
  }
  return outcome;
}
