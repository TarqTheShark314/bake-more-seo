import { cache } from "react";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { SESSION_COOKIE } from "@/lib/auth/constants";
import { readCookie } from "@/lib/auth/cookie";
import { authConfig } from "@/lib/auth/config";
import { canonicalRedirectForHeaders } from "@/lib/auth/policy";
import { readSessionUser } from "@/lib/auth/service";
import type { AuthUser } from "@/lib/auth/store";

const NO_STORE = { "cache-control": "no-store" };

async function requireUserUncached(): Promise<AuthUser> {
  const headerStore = await headers();
  const config = authConfig(process.env);
  if (config.ok) {
    const path = headerStore.get("x-bmp-pathname") || headerStore.get("next-url") || "/";
    const [pathname, search = ""] = splitPath(path);
    const dest = canonicalRedirectForHeaders({
      pathname,
      search: search ? `?${search}` : "",
      headerStore,
      authUrl: config.url,
    });
    if (dest) redirect(dest);
  }
  const jar = await cookies();
  const user = await readSessionUser(jar.get(SESSION_COOKIE)?.value ?? null, Date.now());
  if (!user) redirect("/sign-in");
  return user;
}

/** One session read per request, including every loader and page that calls this. */
export const requireUser = cache(requireUserUncached);

function splitPath(value: string): [string, string] {
  let raw = value;
  if (value.startsWith("http")) {
    try {
      const url = new URL(value);
      raw = `${url.pathname}${url.search}`;
    } catch {
      raw = "/";
    }
  }
  const query = raw.indexOf("?");
  if (query === -1) return [raw || "/", ""];
  return [raw.slice(0, query) || "/", raw.slice(query + 1)];
}

export async function requireApiUser(request: Request): Promise<{ ok: true; user: AuthUser } | { ok: false; response: Response }> {
  const user = await readSessionUser(readCookie(request.headers.get("cookie"), SESSION_COOKIE), Date.now());
  if (!user) {
    return {
      ok: false,
      response: Response.json({ ok: false, error: "Sign in required." }, { status: 401, headers: NO_STORE }),
    };
  }
  return { ok: true, user };
}
