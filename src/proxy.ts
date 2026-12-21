import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { SESSION_COOKIE } from "@/lib/auth/constants";
import { authConfig } from "@/lib/auth/config";
import { canonicalRedirectForHeaders, gateRequest, hasSessionCookieValue, isStaticAsset } from "@/lib/auth/policy";

const NO_STORE = { "cache-control": "no-store" };
const PATH_HEADER = "x-bmp-pathname";

/**
 * Optimistic gate only. Workspace pages, server actions, and internal APIs
 * check the session again before they read client data.
 */
export function proxy(request: NextRequest) {
  if (isStaticAsset(request.nextUrl.pathname)) return NextResponse.next();
  const config = authConfig(process.env);
  const canonical = canonicalRedirectForHeaders({
    pathname: request.nextUrl.pathname,
    search: request.nextUrl.search,
    headerStore: request.headers,
    authUrl: config.ok ? config.url : null,
  });
  if (canonical) {
    const status = request.method === "GET" || request.method === "HEAD" ? 307 : 303;
    const response = NextResponse.redirect(canonical, status);
    response.headers.set("cache-control", "no-store");
    return response;
  }

  const decision = gateRequest({
    pathname: request.nextUrl.pathname,
    hasSessionCookie: hasSessionCookieValue(request.cookies.get(SESSION_COOKIE)?.value),
  });
  const headers = new Headers(request.headers);
  headers.set(PATH_HEADER, `${request.nextUrl.pathname}${request.nextUrl.search}`);
  if (decision.kind === "allow") {
    const response = NextResponse.next({ request: { headers } });
    const pathname = request.nextUrl.pathname;
    if (pathname === "/share" || pathname.startsWith("/share/") || pathname === "/api/share" || pathname.startsWith("/api/share/")) {
      response.headers.set("Cache-Control", "private, no-store");
    }
    return response;
  }
  if (decision.kind === "redirect") {
    const url = request.nextUrl.clone();
    url.pathname = "/sign-in";
    url.search = "";
    return NextResponse.redirect(url);
  }
  return NextResponse.json({ ok: false, error: "Sign in required." }, { status: 401, headers: NO_STORE });
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|icon.png|apple-icon.png|apple-icon|brand/|manifest.webmanifest|robots.txt|.*\\.png$|.*\\.ico$|.*\\.svg$|.*\\.webp$).*)"],
};
