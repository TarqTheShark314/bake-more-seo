import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { GSC_TOKEN_ENCRYPTION_KEY, gscEncryptionSecret } from "@/lib/gsc/crypto";
import { parseGscProperty } from "@/lib/gsc/property";
import { persistGscRefreshToken } from "@/lib/gsc/token";
import type { Stores } from "@/lib/store/types";

const STATE_MS = 10 * 60 * 1000;
const CHOICES_MS = 15 * 60 * 1000;
const GSC_SCOPE = "https://www.googleapis.com/auth/webmasters.readonly";

export const GSC_CHOICES_COOKIE = "gsc_property_choices";

export type GscOauthView = {
  ready: boolean;
  missing: string[];
  redirectHint: string;
};

type OauthConfig = { clientId: string; clientSecret: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function oauthConfig(env: Record<string, string | undefined>): OauthConfig | null {
  const clientId = env.GOOGLE_CLIENT_ID?.trim() ?? "";
  const clientSecret = env.GOOGLE_CLIENT_SECRET?.trim() ?? "";
  if (!clientId || !clientSecret) return null;
  return { clientId, clientSecret };
}

export function gscMissingOauth(env: Record<string, string | undefined>): string[] {
  const missing: string[] = [];
  if (!env.GOOGLE_CLIENT_ID?.trim()) missing.push("GOOGLE_CLIENT_ID");
  if (!env.GOOGLE_CLIENT_SECRET?.trim()) missing.push("GOOGLE_CLIENT_SECRET");
  if (!gscEncryptionSecret(env)) missing.push(GSC_TOKEN_ENCRYPTION_KEY);
  return missing;
}

export function gscRedirectUri(origin: string, env: Record<string, string | undefined>): string {
  const override = env.GOOGLE_OAUTH_REDIRECT_URI?.trim();
  if (override) return override;
  return `${origin.replace(/\/$/, "")}/api/gsc/callback`;
}

export function gscOauthView(env: Record<string, string | undefined>): GscOauthView {
  const missing = gscMissingOauth(env);
  const override = env.GOOGLE_OAUTH_REDIRECT_URI?.trim();
  return { ready: missing.length === 0, missing, redirectHint: override || "/api/gsc/callback" };
}

function signPayload(payload: unknown, secret: string): string {
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const sig = createHmac("sha256", secret).update(body).digest("base64url");
  return `${body}.${sig}`;
}

function readPayload(token: string, secret: string): unknown | null {
  const dot = token.indexOf(".");
  if (dot <= 0) return null;
  const body = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  const expected = createHmac("sha256", secret).update(body).digest("base64url");
  const left = Buffer.from(sig);
  const right = Buffer.from(expected);
  if (left.length !== right.length || !timingSafeEqual(left, right)) return null;
  try {
    return JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as unknown;
  } catch {
    return null;
  }
}

export function readGscState(token: string, secret: string, now: Date): { projectId: string } | null {
  const payload = readPayload(token, secret);
  if (!isRecord(payload) || typeof payload.projectId !== "string" || typeof payload.exp !== "number") return null;
  if (payload.exp <= now.getTime()) return null;
  return { projectId: payload.projectId };
}

export function readGscChoices(token: string, secret: string, projectId: string, now: Date): { projectId: string; sites: string[] } | null {
  const payload = readPayload(token, secret);
  if (!isRecord(payload) || payload.projectId !== projectId || typeof payload.exp !== "number" || !Array.isArray(payload.sites)) return null;
  if (payload.exp <= now.getTime()) return null;
  if (!payload.sites.every((site) => typeof site === "string")) return null;
  return { projectId, sites: payload.sites };
}

export function readGscChoicesForProject(
  cookie: string,
  env: Record<string, string | undefined>,
  projectId: string,
  now = new Date(),
): { projectId: string; sites: string[] } | null {
  const config = oauthConfig(env);
  if (!config || !cookie) return null;
  return readGscChoices(cookie, config.clientSecret, projectId, now);
}

export type GscConnectStart = { ok: true; url: string } | { ok: false; reason: "setup"; missing: string[] };

export function startGscConnect(input: {
  projectId: string;
  origin: string;
  env: Record<string, string | undefined>;
  now?: Date;
}): GscConnectStart {
  const missing = gscMissingOauth(input.env);
  if (missing.length > 0) return { ok: false, reason: "setup", missing };
  const config = oauthConfig(input.env);
  if (!config) return { ok: false, reason: "setup", missing };
  const now = input.now ?? new Date();
  const state = signPayload({ projectId: input.projectId, exp: now.getTime() + STATE_MS, nonce: randomBytes(16).toString("base64url") }, config.clientSecret);
  const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  url.searchParams.set("client_id", config.clientId);
  url.searchParams.set("redirect_uri", gscRedirectUri(input.origin, input.env));
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", GSC_SCOPE);
  url.searchParams.set("state", state);
  url.searchParams.set("access_type", "offline");
  url.searchParams.set("prompt", "select_account consent");
  return { ok: true, url: url.toString() };
}

export function gscSiteUrls(body: unknown): string[] {
  if (!isRecord(body) || !Array.isArray(body.siteEntry)) return [];
  const sites: string[] = [];
  for (const entry of body.siteEntry) {
    if (!isRecord(entry) || typeof entry.siteUrl !== "string") continue;
    try {
      const parsed = parseGscProperty(entry.siteUrl);
      if (parsed && !sites.includes(parsed)) sites.push(parsed);
    } catch {
      continue;
    }
  }
  return sites;
}

export type GscCallbackResult =
  | { ok: true; projectId: string; cookie: string; refreshStored: boolean; replay: boolean; syncQueued: boolean }
  | { ok: false; projectId: string | null; reason: GscCallbackFailure; googleError?: string };

export type GscCallbackFailure = "setup" | "denied" | "state" | "token" | "sites" | "empty" | "refresh" | "encrypt" | "invalid_client" | "redirect";

export type GscOauthLogEvent = { source: "gsc.oauth"; step: string; googleError: string; status: number | null };

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

/** Read one query parameter without treating "+" as a space. Google auth codes contain "+". */
export function readOauthQuery(url: string, name: string): string | null {
  const queryIndex = url.indexOf("?");
  if (queryIndex < 0) return null;
  const query = url.slice(queryIndex + 1).split("#")[0] ?? "";
  for (const part of query.split("&")) {
    if (!part) continue;
    const eq = part.indexOf("=");
    const rawName = eq === -1 ? part : part.slice(0, eq);
    const rawValue = eq === -1 ? "" : part.slice(eq + 1);
    let key = "";
    try {
      key = decodeURIComponent(rawName.replace(/\+/g, "%2B"));
    } catch {
      continue;
    }
    if (key !== name) continue;
    try {
      return decodeURIComponent(rawValue.replace(/\+/g, "%2B"));
    } catch {
      return null;
    }
  }
  return null;
}

function safeGoogleErrorCode(value: string): string {
  return /^[a-z0-9_]{1,64}$/i.test(value) ? value : "unknown";
}

function logGscOauth(log: ((event: GscOauthLogEvent) => void) | undefined, step: string, googleError: string, status: number | null) {
  const event: GscOauthLogEvent = { source: "gsc.oauth", step, googleError: safeGoogleErrorCode(googleError), status };
  if (log) log(event);
  else console.error(JSON.stringify(event));
}

async function googleErrorCode(response: Response): Promise<string> {
  try {
    const body: unknown = await response.json();
    if (isRecord(body) && typeof body.error === "string") return safeGoogleErrorCode(body.error);
  } catch {
    return `http_${response.status}`;
  }
  return `http_${response.status}`;
}

export async function finishGscCallback(input: {
  env: Record<string, string | undefined>;
  origin: string;
  code: string | null;
  state: string | null;
  error: string | null;
  now?: Date;
  fetchImpl?: FetchLike;
  stores?: Stores;
  log?: (event: GscOauthLogEvent) => void;
  onReady?: (event: { projectId: string; accessToken: string; sites: string[]; refreshStored: boolean }) => Promise<void>;
}): Promise<GscCallbackResult> {
  const config = oauthConfig(input.env);
  if (!config) return { ok: false, projectId: null, reason: "setup" };
  const now = input.now ?? new Date();
  const state = input.state ? readGscState(input.state, config.clientSecret, now) : null;
  if (!state) return { ok: false, projectId: null, reason: "state" };
  if (input.error) {
    const googleError = safeGoogleErrorCode(input.error);
    logGscOauth(input.log, "redirect", googleError, null);
    if (googleError === "access_denied") return { ok: false, projectId: state.projectId, reason: "denied", googleError };
    if (googleError === "invalid_client") return { ok: false, projectId: state.projectId, reason: "invalid_client", googleError };
    if (googleError === "redirect_uri_mismatch") return { ok: false, projectId: state.projectId, reason: "redirect", googleError };
    return { ok: false, projectId: state.projectId, reason: "token", googleError };
  }
  if (!input.code) return { ok: false, projectId: state.projectId, reason: "token" };
  const fetchImpl = input.fetchImpl ?? fetch;
  const redirectUri = gscRedirectUri(input.origin, input.env);
  let tokenResponse: Response;
  try {
    tokenResponse = await fetchImpl("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code: input.code,
        client_id: config.clientId,
        client_secret: config.clientSecret,
        redirect_uri: redirectUri,
        grant_type: "authorization_code",
      }),
      signal: AbortSignal.timeout(8_000),
      cache: "no-store",
    });
  } catch {
    logGscOauth(input.log, "token", "network", null);
    return { ok: false, projectId: state.projectId, reason: "token", googleError: "network" };
  }
  if (!tokenResponse.ok) {
    const googleError = await googleErrorCode(tokenResponse);
    logGscOauth(input.log, "token", googleError, tokenResponse.status);
    if (googleError === "invalid_grant" && input.stores) {
      const existing = await input.stores.gsc.getConnection(state.projectId);
      if (existing?.refreshToken) {
        return { ok: true, projectId: state.projectId, cookie: "", refreshStored: true, replay: true, syncQueued: false };
      }
    }
    if (googleError === "invalid_client") return { ok: false, projectId: state.projectId, reason: "invalid_client", googleError };
    if (googleError === "redirect_uri_mismatch") return { ok: false, projectId: state.projectId, reason: "redirect", googleError };
    return { ok: false, projectId: state.projectId, reason: "token", googleError };
  }
  let tokenBody: unknown;
  try {
    tokenBody = await tokenResponse.json();
  } catch {
    logGscOauth(input.log, "token", "invalid_body", tokenResponse.status);
    return { ok: false, projectId: state.projectId, reason: "token", googleError: "invalid_body" };
  }
  const accessToken = isRecord(tokenBody) && typeof tokenBody.access_token === "string" ? tokenBody.access_token : "";
  const refreshToken = isRecord(tokenBody) && typeof tokenBody.refresh_token === "string" ? tokenBody.refresh_token : "";
  if (!accessToken) {
    logGscOauth(input.log, "token", "missing_access_token", tokenResponse.status);
    return { ok: false, projectId: state.projectId, reason: "token", googleError: "missing_access_token" };
  }
  let refreshStored = false;
  if (input.stores && refreshToken) {
    try {
      const saved = await persistGscRefreshToken(input.stores, input.env, state.projectId, refreshToken, now);
      refreshStored = saved.ok;
      if (!saved.ok) logGscOauth(input.log, "save", "encrypt", null);
    } catch (error) {
      const pgCode = isRecord(error) && typeof error.code === "string" ? error.code : "save_failed";
      logGscOauth(input.log, "save", pgCode, null);
    }
  } else if (input.stores) {
    logGscOauth(input.log, "token", "missing_refresh_token", null);
  }
  const sitesResponse = await fetchImpl("https://www.googleapis.com/webmasters/v3/sites", {
    headers: { Authorization: `Bearer ${accessToken}` },
    signal: AbortSignal.timeout(8_000),
    cache: "no-store",
  });
  if (!sitesResponse.ok) {
    logGscOauth(input.log, "sites", `http_${sitesResponse.status}`, sitesResponse.status);
    return { ok: false, projectId: state.projectId, reason: "sites" };
  }
  const sites = gscSiteUrls(await sitesResponse.json());
  if (sites.length === 0) return { ok: false, projectId: state.projectId, reason: "empty" };
  let syncQueued = false;
  if (input.stores && refreshStored) {
    const project = await input.stores.projects.get(state.projectId);
    // Do not set lastSyncStatus to "loading" here. handleGscSync treats a
    // recent loading row as a lock and returns 202, so the first page after
    // connect never fetched Search Analytics until Refresh passed force: true.
    // loadReadyGscQuickWins performs that fetch on the first render.
    if (project?.gscProperty && sites.includes(project.gscProperty)) syncQueued = true;
  }
  if (input.onReady) {
    try {
      await input.onReady({ projectId: state.projectId, accessToken, sites, refreshStored });
    } catch {
      logGscOauth(input.log, "sync", "sync_failed", null);
    }
  }
  const cookie = signPayload({ projectId: state.projectId, sites, exp: now.getTime() + CHOICES_MS }, config.clientSecret);
  return { ok: true, projectId: state.projectId, cookie, refreshStored, replay: false, syncQueued };
}

export function visibleGscCallbackMessage(gsc: string | undefined, googleError: string | undefined, hasConnection: boolean): string | null {
  if (hasConnection && gsc === "token" && googleError === "invalid_grant") return null;
  return gscCallbackMessage(gsc, googleError);
}

export function gscCallbackMessage(reason: string | undefined, googleError?: string | null): string | null {
  const code = googleError && /^[a-z0-9_]{1,64}$/i.test(googleError) ? googleError : null;
  switch (reason) {
    case "denied":
      return "Google sign-in was cancelled. Connect again when you are ready.";
    case "state":
      return "That sign-in link expired. Connect again.";
    case "invalid_client":
      return "Google rejected the client id or secret. Check those server values, then connect again.";
    case "redirect":
      return "Google rejected the redirect URI. It must exactly match the authorized redirect in Google Cloud, then connect again.";
    case "token":
      return code ? `Google rejected the sign-in (${code}). Connect again.` : "Google did not finish sign-in. Connect again.";
    case "sites":
      return "Search Console did not return properties. Try connecting again.";
    case "empty":
      return "That Google account has no Search Console properties.";
    case "refresh":
      return "Google did not grant refresh. Search Console can load for now. Connect again and click Allow so it can refresh later without another sign-in.";
    case "encrypt":
      return "Search Console could not store access. Set GSC_TOKEN_ENCRYPTION_KEY on the server, then connect again.";
    default:
      return null;
  }
}
