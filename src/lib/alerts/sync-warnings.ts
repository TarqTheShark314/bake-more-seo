import { MAX_ATTEMPTS } from "@/lib/schedule/attempts";
import type { AlertStore, Notification, NotificationDraft } from "@/lib/store/types";

/** One stable fingerprint per Search Console failure. A later success deletes every one of these. */
export const GSC_SYNC_REASONS = ["token_revoked", "permission", "quota", "network", "missing_property", "property_not_found", "not_connected", "not_configured", "token_unreadable", "api_error"] as const;

export type GscSyncReason = (typeof GSC_SYNC_REASONS)[number];

export const RANK_WEEKLY_INCOMPLETE_FINGERPRINT = "rank-weekly:incomplete";
/** Notices the daily alert job used to open with a new timestamp every failed sync. */
export const LEGACY_GSC_JOB_FINGERPRINT_PREFIX = "job:gsc:";

const GSC_COPY: Record<GscSyncReason, string> = {
  token_revoked: "Google access expired or revoked — reconnect Search Console",
  permission: "Google denied permission for this Search Console property. Reconnect Search Console or grant access.",
  quota: "Google Search Console quota was reached. Try again later.",
  network: "Search Console could not be reached. Try again.",
  missing_property: "Search Console sync failed because no Search Console property is selected. Pick a property, then sync again.",
  property_not_found: "Google can't find that Search Console property. Check the property, or reconnect if you still have access.",
  not_connected: "Search Console sync failed because Search Console is not connected. Reconnect Search Console.",
  not_configured: "Search Console sync failed because Google sign-in is not configured. Add the client id and secret, then reconnect Search Console.",
  token_unreadable: "Search Console sync failed because the saved Google access could not be read. Reconnect Search Console.",
  api_error: "Search Console returned an error. Try again.",
};

export function gscSyncFingerprint(reason: GscSyncReason): string {
  return `gsc-sync:${reason}`;
}

const STORED_REASON_PREFIX = "gsc-reason:";

export function isGscSyncReason(value: string): value is GscSyncReason {
  return (GSC_SYNC_REASONS as readonly string[]).includes(value);
}

const LOADING_PREFIX = "gsc-loading";

/** In-flight marker. lastSyncAt stays the last success, so the lock reads this attempt time. */
export function encodeGscLoading(attempt: Date): string {
  return `${LOADING_PREFIX}\nattempt:${attempt.toISOString()}`;
}

/** Persists the classified reason, the provider code, the attempt time, and the human sentence. */
export function encodeGscSyncError(
  reason: GscSyncReason,
  message: string,
  extra?: { code?: string | null; attempt?: Date | null },
): string {
  const lines = [`${STORED_REASON_PREFIX}${reason}`];
  const code = extra?.code?.trim() ?? "";
  if (/^[A-Za-z0-9_]{1,64}$/.test(code)) lines.push(`code:${code}`);
  if (extra?.attempt && !Number.isNaN(extra.attempt.getTime())) lines.push(`attempt:${extra.attempt.toISOString()}`);
  lines.push(message);
  return lines.join("\n");
}

export type StoredGscError = {
  reason: GscSyncReason | null;
  message: string;
  code: string | null;
  attempt: Date | null;
};

function attemptFromLine(line: string): Date | null {
  if (!line.startsWith("attempt:")) return null;
  const date = new Date(line.slice("attempt:".length));
  return Number.isNaN(date.getTime()) ? null : date;
}

/** The sentence is what the page shows. code and attempt stay out of that sentence. */
export function readStoredGscReason(stored: string | null | undefined): StoredGscError {
  const empty: StoredGscError = { reason: null, message: "", code: null, attempt: null };
  if (!stored) return empty;
  const lines = stored.split("\n");
  if (lines[0] === LOADING_PREFIX) {
    return { ...empty, attempt: lines.map(attemptFromLine).find((value): value is Date => value !== null) ?? null };
  }
  if (lines[0]?.startsWith(STORED_REASON_PREFIX)) {
    const reasonCode = lines[0].slice(STORED_REASON_PREFIX.length);
    const reason = isGscSyncReason(reasonCode) ? reasonCode : null;
    let code: string | null = null;
    let attempt: Date | null = null;
    const message: string[] = [];
    for (const line of lines.slice(1)) {
      if (line.startsWith("code:") && /^[A-Za-z0-9_]{1,64}$/.test(line.slice(5))) {
        code = line.slice(5);
        continue;
      }
      const parsedAttempt = attemptFromLine(line);
      if (parsedAttempt) {
        attempt = parsedAttempt;
        continue;
      }
      message.push(line);
    }
    if (reason) return { reason, message: message.join("\n"), code, attempt };
  }
  return { ...empty, message: stored };
}

/** Reason already chosen by a sync, or still open on the client. Daily evaluation must not invent a new one. */
export function reuseGscSyncReason(storedError: string | null | undefined, openFingerprints: readonly string[]): GscSyncReason | null {
  const stored = readStoredGscReason(storedError).reason;
  if (stored) return stored;
  for (const fingerprint of openFingerprints) {
    if (!fingerprint.startsWith("gsc-sync:")) continue;
    const code = fingerprint.slice("gsc-sync:".length);
    if (isGscSyncReason(code)) return code;
  }
  return null;
}

export function syncWarningFingerprints(): string[] {
  return [...GSC_SYNC_REASONS.map(gscSyncFingerprint), RANK_WEEKLY_INCOMPLETE_FINGERPRINT];
}

export function isSyncWarning(notice: Pick<Notification, "fingerprint">): boolean {
  return notice.fingerprint.startsWith("gsc-sync:") || notice.fingerprint === RANK_WEEKLY_INCOMPLETE_FINGERPRINT;
}

export type GscFailureSignal = {
  message?: string | null;
  /** HTTP status from Google. Wins over the sentence when it is present. */
  status?: number | null;
  /** OAuth `error` or Search Console `errors[].reason`. Wins over status and the sentence. */
  code?: string | null;
};

const TOKEN_CODES = new Set(["invalid_grant", "invalid_token", "invalid_rapt", "unauthorized", "access_denied"]);
const PERMISSION_CODES = new Set(["insufficientPermissions", "forbidden", "PERMISSION_DENIED", "authError", "ACCESS_TOKEN_SCOPE_INSUFFICIENT"]);
const QUOTA_CODES = new Set(["quotaExceeded", "rateLimitExceeded", "dailyLimitExceeded", "userRateLimitExceeded"]);
const CONFIG_CODES = new Set(["invalid_client", "unauthorized_client"]);
const MISSING_CODES = new Set(["notFound", "NOT_FOUND", "siteNotFound"]);

function classifyGscMessage(message: string): GscSyncReason {
  const text = message.toLowerCase();
  if (text.includes("pick a search console property") || text.includes("no search console property")) return "missing_property";
  if (text.includes("not configured") || text.includes("client id")) return "not_configured";
  if (text.includes("could not be read")) return "token_unreadable";
  if (text.includes("connect search console first") || text.includes("connect search console again to load")) return "not_connected";
  if (text.includes("quota")) return "quota";
  if (text.includes("could not be reached")) return "network";
  if (text.includes("denied permission")) return "permission";
  if (text.includes("can't find that search console property") || text.includes("can't find or access that property")) return "property_not_found";
  if (text.includes("refused") || text.includes("expired") || text.includes("revoked") || text.includes("invalid_grant") || text.includes("connect the account again")) {
    return "token_revoked";
  }
  return "api_error";
}

/** Page and alert sentence for a Google token or API failure. The provider code is stored separately. */
export function gscFailureMessage(input: GscFailureSignal): string {
  return GSC_COPY[classifyGscSyncFailure(input)];
}

/** Known API codes and HTTP statuses win. The sentence is only used when neither is present. */
export function classifyGscSyncFailure(input: string | GscFailureSignal): GscSyncReason {
  const signal: GscFailureSignal = typeof input === "string" ? { message: input } : input;
  const code = signal.code?.trim() ?? "";
  if (TOKEN_CODES.has(code)) return "token_revoked";
  if (PERMISSION_CODES.has(code)) return "permission";
  if (QUOTA_CODES.has(code)) return "quota";
  if (CONFIG_CODES.has(code)) return "not_configured";
  if (MISSING_CODES.has(code)) return "property_not_found";
  if (code === "network") return "network";
  const status = signal.status;
  if (typeof status === "number" && Number.isFinite(status)) {
    if (status === 0) return "network";
    if (status === 401) return "token_revoked";
    if (status === 403) return "permission";
    if (status === 404) return "property_not_found";
    if (status === 429) return "quota";
    return "api_error";
  }
  return classifyGscMessage(signal.message ?? "");
}

export function logScheduleWarningFailure(scope: "gsc-sync" | "ranks", error: unknown): void {
  const detail = error instanceof Error ? error.message : "unknown error";
  console.error(`schedule warning write failed (${scope}): ${detail}`);
}

function weekDate(now: Date): string {
  return now.toISOString().slice(0, 10);
}

async function upsertOpenWarning(alerts: AlertStore, draft: NotificationDraft): Promise<{ created: boolean; notice: Notification }> {
  const createdAt = draft.createdAt ?? new Date();
  const existing = await alerts.findByFingerprint(draft.projectId, draft.fingerprint);
  if (existing) {
    const textChanged = existing.title !== draft.title || existing.body !== draft.body;
    const updated = await alerts.updateByFingerprint(draft.projectId, draft.fingerprint, {
      title: draft.title,
      body: draft.body,
      createdAt,
      readAt: textChanged ? null : existing.readAt,
    });
    return { created: false, notice: updated ?? existing };
  }
  const created = await alerts.insertNotification(draft);
  if (created) return { created: true, notice: created };
  const raced = await alerts.findByFingerprint(draft.projectId, draft.fingerprint);
  if (raced) return { created: false, notice: raced };
  throw new Error("Could not save the in-app warning.");
}

export async function recordGscSyncWarning(
  alerts: AlertStore,
  input: { projectId: string; projectName: string; message?: string | null; status?: number | null; code?: string | null; reason?: GscSyncReason; now: Date },
): Promise<{ created: boolean; notice: Notification; reason: GscSyncReason }> {
  const reason = input.reason ?? classifyGscSyncFailure({ message: input.message, status: input.status, code: input.code });
  for (const other of GSC_SYNC_REASONS) {
    if (other === reason) continue;
    await alerts.deleteByFingerprint(input.projectId, gscSyncFingerprint(other));
  }
  const saved = await upsertOpenWarning(alerts, {
    projectId: input.projectId,
    kind: "gsc_sync",
    fingerprint: gscSyncFingerprint(reason),
    title: `${input.projectName}: Search Console sync failed`,
    body: GSC_COPY[reason],
    createdAt: input.now,
  });
  return { ...saved, reason };
}

export async function resolveGscSyncWarnings(alerts: AlertStore, projectId: string): Promise<void> {
  for (const reason of GSC_SYNC_REASONS) {
    await alerts.deleteByFingerprint(projectId, gscSyncFingerprint(reason));
  }
  await alerts.deleteByFingerprintPrefix(projectId, LEGACY_GSC_JOB_FINGERPRINT_PREFIX);
}

export function rankWeeklyIncompleteBody(unchecked: number, total: number, now: Date): string {
  return `Weekly rank check incomplete: ${unchecked} of ${total} keywords not checked this week (${weekDate(now)}).`;
}

export async function recordRankWeeklyWarning(
  alerts: AlertStore,
  input: { projectId: string; projectName: string; unchecked: number; total: number; now: Date },
): Promise<{ created: boolean; notice: Notification }> {
  const total = Math.max(input.total, input.unchecked);
  return upsertOpenWarning(alerts, {
    projectId: input.projectId,
    kind: "rank_incomplete",
    fingerprint: RANK_WEEKLY_INCOMPLETE_FINGERPRINT,
    title: `${input.projectName}: Weekly rank check incomplete`,
    body: rankWeeklyIncompleteBody(input.unchecked, total, input.now),
    createdAt: input.now,
  });
}

export async function resolveRankWeeklyWarning(alerts: AlertStore, projectId: string): Promise<void> {
  await alerts.deleteByFingerprint(projectId, RANK_WEEKLY_INCOMPLETE_FINGERPRINT);
}

/**
 * Records or clears the weekly rank warning from a pass that already ran.
 * Does not start another rank check.
 */
export async function applyRankScheduleWarning(input: {
  alerts: AlertStore;
  projectId: string;
  projectName: string;
  attempt: number;
  /** True when this pass stopped for time and n8n will send the project again. */
  incomplete: boolean;
  uncheckedCount: number | null;
  keywordCount: number;
  now: Date;
}): Promise<void> {
  if (input.uncheckedCount === 0) {
    await resolveRankWeeklyWarning(input.alerts, input.projectId);
    return;
  }
  if (input.uncheckedCount === null || input.uncheckedCount <= 0) return;
  const runEnded = !input.incomplete || input.attempt >= MAX_ATTEMPTS;
  if (!runEnded) return;
  await recordRankWeeklyWarning(input.alerts, {
    projectId: input.projectId,
    projectName: input.projectName,
    unchecked: input.uncheckedCount,
    total: input.keywordCount,
    now: input.now,
  });
}
