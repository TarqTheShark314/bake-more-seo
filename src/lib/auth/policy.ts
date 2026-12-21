import { SESSION_COOKIE } from "@/lib/auth/constants";

export type ExemptRoute = {
  path: string;
  match: "exact" | "prefix";
  reason: string;
};

/**
 * Routes that stay on their existing credential (share token or shared secret)
 * or that exist only to start and end a session. Everything else needs a session.
 */
export const EXEMPT_ROUTES: readonly ExemptRoute[] = [
  {
    path: "/sign-in",
    match: "exact",
    reason: "Agency sign-in page. It renders no project list and no spend.",
  },
  {
    path: "/register",
    match: "exact",
    reason: "Old registration address. It redirects to create-account and renders no project list.",
  },
  {
    path: "/sign-up",
    match: "exact",
    reason: "Create-account page. It renders no project list and no spend.",
  },
  {
    path: "/forgot-password",
    match: "exact",
    reason: "Password reset note. It does not email a reset and renders no project list.",
  },
  {
    path: "/auth/verify",
    match: "exact",
    reason: "Magic-link landing. GET only shows a confirm button. The token is consumed on a same-origin POST.",
  },
  {
    path: "/auth/sign-out",
    match: "exact",
    reason: "Clears the session cookie. It does not read workspace data.",
  },
  {
    path: "/share",
    match: "prefix",
    reason: "Client report links. Access is the unguessable share token already on the page.",
  },
  {
    path: "/api/share",
    match: "prefix",
    reason: "Public PDF for a share token. Same token check as the share page.",
  },
  {
    path: "/api/mcp",
    match: "prefix",
    reason: "MCP action server. Keeps SCHEDULE_SECRET bearer or x-api-key auth.",
  },
  {
    path: "/api/helper/reply",
    match: "exact",
    reason: "Helper bot webhook reply. Keeps HELPER_BOT_REPLY_SECRET.",
  },
  {
    path: "/api/content/brief-reply",
    match: "exact",
    reason: "Content brief bot webhook. Keeps CONTENT_BOT_REPLY_SECRET.",
  },
  {
    path: "/api/schedule",
    match: "prefix",
    reason: "n8n cron routes. Keep SCHEDULE_SECRET bearer auth. There is no Vercel cron file.",
  },
  {
    path: "/api/render",
    match: "exact",
    reason: "Audit render worker called with SCHEDULE_SECRET, not a browser session.",
  },
];

export type GateDecision = { kind: "allow" } | { kind: "redirect" } | { kind: "json" };

export function normalizePath(pathname: string): string {
  const path = pathname.split("?")[0] ?? "/";
  if (path.length > 1 && path.endsWith("/")) return path.slice(0, -1);
  return path || "/";
}

export function isExemptPath(pathname: string): boolean {
  const path = normalizePath(pathname);
  return EXEMPT_ROUTES.some((route) => (route.match === "exact" ? path === route.path : path === route.path || path.startsWith(`${route.path}/`)));
}

/** Optimistic proxy gate. A present cookie is not proof; route handlers and server actions check the session. */
export function gateRequest(input: { pathname: string; hasSessionCookie: boolean }): GateDecision {
  if (isExemptPath(input.pathname)) return { kind: "allow" };
  if (input.hasSessionCookie) return { kind: "allow" };
  const path = normalizePath(input.pathname);
  if (path === "/api" || path.startsWith("/api/")) return { kind: "json" };
  return { kind: "redirect" };
}

export function hasSessionCookieValue(value: string | undefined): boolean {
  return Boolean(value && value.length > 0);
}

export function isStaticAsset(pathname: string): boolean {
  const path = normalizePath(pathname);
  if (path.startsWith("/_next/") || path.startsWith("/brand/")) return true;
  return /^\/(?:favicon\.ico|icon\.png|apple-icon(?:\.png)?|robots\.txt|manifest\.webmanifest)$/.test(path) || /\.(?:png|ico|svg|webp)$/.test(path);
}

/** Stable aliases that must not keep a session cookie. Production sign-in lives on AUTH_URL (rosy). */
export function isNonCanonicalAlias(host: string): boolean {
  const normalized = normalizeHost(host);
  if (normalized === "seo-platform-bmp16.vercel.app") return true;
  if (normalized === "seo-platform-git-main-bmp16.vercel.app") return true;
  return normalized.startsWith("seo-platform-git-main-") && normalized.endsWith(".vercel.app");
}

export function normalizeHost(value: string | null | undefined): string {
  const raw = value?.split(",")[0]?.trim().toLowerCase() ?? "";
  if (!raw) return "";
  const noDot = raw.endsWith(".") ? raw.slice(0, -1) : raw;
  if (noDot.startsWith("[")) return noDot;
  const colon = noDot.lastIndexOf(":");
  if (colon > -1 && /^\d+$/.test(noDot.slice(colon + 1))) return noDot.slice(0, colon);
  return noDot;
}

/** Workspace and auth pages must run on AUTH_URL so the session cookie is on that host. Share and API stay put. */
export function needsCanonicalHost(pathname: string): boolean {
  if (isStaticAsset(pathname)) return false;
  const path = normalizePath(pathname);
  if (path === "/api" || path.startsWith("/api/")) return false;
  if (path === "/share" || path.startsWith("/share/")) return false;
  return true;
}

export function safeNextPath(pathname: string, search = ""): string {
  const path = pathname.startsWith("/") && !pathname.startsWith("//") && !pathname.includes("://") && !pathname.includes("\\") ? pathname : "/";
  const query = search.startsWith("?") && !search.includes("://") && !search.includes("\\") ? search : "";
  return `${path}${query}`;
}

export function canonicalHostRedirect(input: {
  pathname: string;
  search?: string;
  host: string | null;
  authUrl: string | null;
  /** When either header is passed, the browser host is x-forwarded-host, then host. The internal URL is ignored. */
  forwardedHost?: string | null;
  hostHeader?: string | null;
}): string | null {
  if (!input.authUrl || !needsCanonicalHost(input.pathname)) return null;
  let expectedUrl: URL;
  try {
    expectedUrl = new URL(input.authUrl);
  } catch {
    return null;
  }
  const expected = normalizeHost(expectedUrl.host);
  if (!expected) return null;
  const split = input.forwardedHost !== undefined || input.hostHeader !== undefined;
  const forwarded = split ? normalizeHost(input.forwardedHost) : "";
  const headerHost = split ? normalizeHost(input.hostHeader) : "";
  const legacy = normalizeHost(input.host);
  const browser = split ? forwarded || headerHost : legacy;
  if (!browser || browser === expected) return null;
  const alias = isNonCanonicalAlias(forwarded) || isNonCanonicalAlias(headerHost) || isNonCanonicalAlias(browser);
  const alreadyCanonical = forwarded === expected || headerHost === expected || (!split && legacy === expected);
  if (alreadyCanonical && !alias) return null;
  return `${expectedUrl.origin}${safeNextPath(input.pathname, input.search ?? "")}`;
}

export function canonicalRedirectForHeaders(input: {
  pathname: string;
  search?: string;
  headerStore: { get(name: string): string | null };
  authUrl: string | null;
}): string | null {
  return canonicalHostRedirect({
    pathname: input.pathname,
    search: input.search,
    host: input.headerStore.get("x-forwarded-host") ?? input.headerStore.get("host"),
    forwardedHost: input.headerStore.get("x-forwarded-host"),
    hostHeader: input.headerStore.get("host"),
    authUrl: input.authUrl,
  });
}

export { SESSION_COOKIE };
