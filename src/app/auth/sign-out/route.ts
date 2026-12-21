import { NextResponse } from "next/server";
import { clearedSessionCookie, cookieSecure, readCookie } from "@/lib/auth/cookie";
import { SESSION_COOKIE } from "@/lib/auth/constants";
import { authConfig } from "@/lib/auth/config";
import { revokeSession } from "@/lib/auth/service";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const config = authConfig(process.env);
  await revokeSession(readCookie(request.headers.get("cookie"), SESSION_COOKIE));
  const dest = new URL("/sign-in", request.url);
  const response = NextResponse.redirect(dest, 303);
  const cookie = clearedSessionCookie(cookieSecure(request.url, config.ok ? config.url : null));
  response.cookies.set(cookie.name, cookie.value, cookie.options);
  response.headers.set("cache-control", "no-store");
  return response;
}

export function GET() {
  return NextResponse.json({ ok: false, error: "Method not allowed." }, { status: 405, headers: { Allow: "POST", "cache-control": "no-store" } });
}
