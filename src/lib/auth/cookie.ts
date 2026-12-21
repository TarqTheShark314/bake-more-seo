import { SESSION_COOKIE, SESSION_MAX_AGE_SECONDS } from "@/lib/auth/constants";

export type SessionCookie = {
  name: string;
  value: string;
  options: {
    httpOnly: true;
    secure: boolean;
    sameSite: "lax";
    path: "/";
    maxAge: number;
  };
};

export function sessionCookie(token: string, secure: boolean): SessionCookie {
  return {
    name: SESSION_COOKIE,
    value: token,
    options: {
      httpOnly: true,
      secure,
      sameSite: "lax",
      path: "/",
      maxAge: SESSION_MAX_AGE_SECONDS,
    },
  };
}

export function clearedSessionCookie(secure: boolean): SessionCookie {
  return {
    name: SESSION_COOKIE,
    value: "",
    options: {
      httpOnly: true,
      secure,
      sameSite: "lax",
      path: "/",
      maxAge: 0,
    },
  };
}

export function cookieSecure(requestUrl: string, authUrl: string | null): boolean {
  if (authUrl) {
    try {
      if (new URL(authUrl).protocol === "https:") return true;
    } catch {
      // Fall through to the request URL.
    }
  }
  try {
    return new URL(requestUrl).protocol === "https:";
  } catch {
    return false;
  }
}

export function readCookie(header: string | null, name: string): string | null {
  if (!header) return null;
  for (const part of header.split(";")) {
    const trimmed = part.trim();
    const eq = trimmed.indexOf("=");
    if (eq <= 0) continue;
    if (trimmed.slice(0, eq) !== name) continue;
    const value = trimmed.slice(eq + 1);
    if (!value) return null;
    try {
      return decodeURIComponent(value);
    } catch {
      return value;
    }
  }
  return null;
}

export function clientIp(headerStore: { get(name: string): string | null }): string {
  const vercel = firstHop(headerStore.get("x-vercel-forwarded-for"));
  const real = headerStore.get("x-real-ip")?.trim();
  const forwarded = firstHop(headerStore.get("x-forwarded-for"));
  const ip = vercel || real || forwarded || "unknown";
  return ip.slice(0, 80);
}

function firstHop(value: string | null | undefined): string {
  return value?.split(",")[0]?.trim() ?? "";
}

/** Same-origin POST. Missing Origin is rejected. When AUTH_URL is set, Origin must match it. */
export function sameOriginPost(headerStore: { get(name: string): string | null }, authUrl: string | null): boolean {
  const origin = headerStore.get("origin")?.trim() ?? "";
  if (!origin) return false;
  let actual: URL;
  try {
    actual = new URL(origin);
  } catch {
    return false;
  }
  const host = (headerStore.get("x-forwarded-host") ?? headerStore.get("host") ?? "").split(",")[0]?.trim() ?? "";
  const proto = (headerStore.get("x-forwarded-proto") ?? actual.protocol.replace(":", "")).split(",")[0]?.trim() ?? "";
  if (!host || !proto || actual.origin !== `${proto}://${host}`) return false;
  if (!authUrl) return true;
  try {
    return actual.origin === new URL(authUrl).origin;
  } catch {
    return false;
  }
}
