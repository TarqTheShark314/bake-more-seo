import type { GscSnapshotDraft } from "@/lib/store/types";

export type GscFetch = (input: string, init?: RequestInit) => Promise<Response>;

export type GscWindow = {
  period: string;
  startDate: string;
  endDate: string;
  dataState: "final" | "all";
};

/** Google Search Analytics allows 25,000 rows per request. The pull never asks for more, and never keeps more. */
const SEARCH_ANALYTICS_ROW_LIMIT = 25_000;
const SEARCH_ANALYTICS_MAX_ROWS = 25_000;
/** A full page that never ends still stops. 25 pages is the whole 25,000-row cap at 1,000 rows per page, and one page at the API maximum. */
const SEARCH_ANALYTICS_MAX_PAGES = 25;

export { SEARCH_ANALYTICS_MAX_PAGES, SEARCH_ANALYTICS_MAX_ROWS, SEARCH_ANALYTICS_ROW_LIMIT };

function boundedCount(requested: number, cap: number, fallback: number): number {
  if (!Number.isFinite(requested) || requested < 1) return fallback;
  return Math.min(Math.floor(requested), cap);
}

function pad(value: number): string {
  return String(value).padStart(2, "0");
}

function formatIso(date: Date): string {
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
}

/** Last full UTC calendar month, plus the 28 days ending three days ago. */
export function gscReportWindows(now: Date): { month: GscWindow; recent: GscWindow } {
  const monthEnd = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 0));
  const monthStart = new Date(Date.UTC(monthEnd.getUTCFullYear(), monthEnd.getUTCMonth(), 1));
  const recentEnd = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - 3));
  const recentStart = new Date(Date.UTC(recentEnd.getUTCFullYear(), recentEnd.getUTCMonth(), recentEnd.getUTCDate() - 27));
  return {
    month: {
      period: formatIso(monthStart).slice(0, 7),
      startDate: formatIso(monthStart),
      endDate: formatIso(monthEnd),
      dataState: "final",
    },
    recent: {
      period: formatIso(recentEnd),
      startDate: formatIso(recentStart),
      endDate: formatIso(recentEnd),
      dataState: "all",
    },
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function clampUnit(value: number): number {
  if (value < 0) return 0;
  if (value > 1) return 1;
  return value;
}

export function parseSearchAnalytics(body: unknown): GscSnapshotDraft[] {
  if (!isRecord(body) || !Array.isArray(body.rows)) return [];
  const rows: GscSnapshotDraft[] = [];
  for (const entry of body.rows) {
    if (!isRecord(entry) || !Array.isArray(entry.keys)) continue;
    const query = typeof entry.keys[0] === "string" ? entry.keys[0].trim() : "";
    if (query.length < 1 || query.length > 500) continue;
    const pageRaw = entry.keys[1];
    const page = typeof pageRaw === "string" && pageRaw.trim() !== "" ? pageRaw.trim().slice(0, 2000) : null;
    const clicks = typeof entry.clicks === "number" && Number.isFinite(entry.clicks) ? Math.round(entry.clicks) : null;
    const impressions = typeof entry.impressions === "number" && Number.isFinite(entry.impressions) ? Math.round(entry.impressions) : null;
    const ctr = typeof entry.ctr === "number" && Number.isFinite(entry.ctr) ? clampUnit(entry.ctr) : null;
    const position = typeof entry.position === "number" && Number.isFinite(entry.position) ? entry.position : null;
    if (clicks === null || impressions === null || ctr === null || position === null) continue;
    if (clicks < 0 || impressions < 0 || position <= 0) continue;
    rows.push({ query, page, clicks, impressions, ctr, position, source: "live" });
  }
  return rows;
}

export function searchAnalyticsUrl(siteUrl: string): string {
  return `https://www.googleapis.com/webmasters/v3/sites/${encodeURIComponent(siteUrl)}/searchAnalytics/query`;
}

async function fetchSearchAnalyticsPage(input: {
  accessToken: string;
  siteUrl: string;
  window: GscWindow;
  fetchImpl: GscFetch;
  rowLimit: number;
  startRow: number;
}): Promise<{ ok: true; rows: GscSnapshotDraft[] } | { ok: false; status: number; code: string | null }> {
  let response: Response;
  try {
    response = await input.fetchImpl(searchAnalyticsUrl(input.siteUrl), {
      method: "POST",
      headers: {
        Authorization: `Bearer ${input.accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        startDate: input.window.startDate,
        endDate: input.window.endDate,
        dimensions: ["query", "page"],
        rowLimit: input.rowLimit,
        startRow: input.startRow,
        dataState: input.window.dataState,
        type: "web",
      }),
      signal: AbortSignal.timeout(20_000),
      cache: "no-store",
    });
  } catch {
    return { ok: false, status: 0, code: null };
  }
  if (!response.ok) return { ok: false, status: response.status, code: await readSafeGoogleErrorCode(response) };
  try {
    return { ok: true, rows: parseSearchAnalytics(await response.json()) };
  } catch {
    return { ok: false, status: response.status, code: null };
  }
}

export async function fetchSearchAnalytics(input: {
  accessToken: string;
  siteUrl: string;
  window: GscWindow;
  fetchImpl: GscFetch;
  /** Defaults to the Search Analytics per-request maximum. Tests pass a smaller page to prove startRow paging. */
  rowLimit?: number;
  /** Stop after this many rows. Defaults to 25,000. */
  maxRows?: number;
}): Promise<{ ok: true; rows: GscSnapshotDraft[] } | { ok: false; status: number; code: string | null }> {
  const rowLimit = boundedCount(input.rowLimit ?? SEARCH_ANALYTICS_ROW_LIMIT, SEARCH_ANALYTICS_ROW_LIMIT, SEARCH_ANALYTICS_ROW_LIMIT);
  const maxRows = boundedCount(input.maxRows ?? SEARCH_ANALYTICS_MAX_ROWS, SEARCH_ANALYTICS_MAX_ROWS, SEARCH_ANALYTICS_MAX_ROWS);
  const rows: GscSnapshotDraft[] = [];
  let startRow = 0;
  let pages = 0;
  while (rows.length < maxRows && pages < SEARCH_ANALYTICS_MAX_PAGES && startRow < maxRows) {
    const pageStart = startRow;
    pages += 1;
    const page = await fetchSearchAnalyticsPage({ ...input, rowLimit, startRow });
    if (!page.ok) return page;
    if (page.rows.length === 0) break;
    rows.push(...page.rows);
    if (page.rows.length < rowLimit) break;
    startRow += page.rows.length;
    if (startRow <= pageStart) break;
  }
  return { ok: true, rows: rows.slice(0, maxRows) };
}

export async function refreshGscAccessToken(input: {
  clientId: string;
  clientSecret: string;
  refreshToken: string;
  fetchImpl: GscFetch;
}): Promise<{ ok: true; accessToken: string; refreshToken: string | null } | { ok: false; status: number; code: string | null }> {
  let response: Response;
  try {
    response = await input.fetchImpl("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: input.clientId,
        client_secret: input.clientSecret,
        refresh_token: input.refreshToken,
        grant_type: "refresh_token",
      }),
      signal: AbortSignal.timeout(15_000),
      cache: "no-store",
    });
  } catch {
    return { ok: false, status: 0, code: null };
  }
  if (!response.ok) return { ok: false, status: response.status, code: await readSafeGoogleErrorCode(response) };
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    return { ok: false, status: response.status, code: null };
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) return { ok: false, status: response.status, code: null };
  const record = body as Record<string, unknown>;
  const accessToken = typeof record.access_token === "string" ? record.access_token : "";
  if (!accessToken) return { ok: false, status: response.status, code: null };
  const refreshToken = typeof record.refresh_token === "string" && record.refresh_token.length > 0 ? record.refresh_token : null;
  return { ok: true, accessToken, refreshToken };
}

function safeGoogleCode(value: string): string | null {
  const trimmed = value.trim();
  return /^[A-Za-z0-9_]{1,64}$/.test(trimmed) ? trimmed : null;
}

/** OAuth `error` or a Search Console `errors[].reason` / `error.status`. Descriptions and tokens are dropped. */
export async function readSafeGoogleErrorCode(response: Response): Promise<string | null> {
  try {
    const body: unknown = await response.json();
    if (!isRecord(body)) return null;
    if (typeof body.error === "string") return safeGoogleCode(body.error);
    if (!isRecord(body.error)) return null;
    const errors = body.error.errors;
    if (Array.isArray(errors) && isRecord(errors[0]) && typeof errors[0].reason === "string") {
      const reason = safeGoogleCode(errors[0].reason);
      if (reason) return reason;
    }
    if (typeof body.error.status === "string") return safeGoogleCode(body.error.status);
    return null;
  } catch {
    return null;
  }
}

export function gscSyncError(status: number): string {
  if (status === 401 || status === 403) return "Google refused this Search Console read. Connect the account again.";
  return "Search Console did not return data. Connect again.";
}
