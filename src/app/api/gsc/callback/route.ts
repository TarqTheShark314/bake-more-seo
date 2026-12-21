import { revalidatePath } from "next/cache";
import { NextResponse } from "next/server";
import { requireApiUser } from "@/lib/auth/guard";
import { finishGscCallback, GSC_CHOICES_COOKIE, readOauthQuery } from "@/lib/gsc/oauth";
import { getRuntime, isUuid } from "@/server/runtime";

export const dynamic = "force-dynamic";
export const maxDuration = 20;

function redirectNoStore(dest: URL): NextResponse {
  const response = NextResponse.redirect(dest);
  response.headers.set("Cache-Control", "no-store, max-age=0");
  return response;
}

export async function GET(request: Request) {
  const auth = await requireApiUser(request);
  if (!auth.ok) return auth.response;
  const url = new URL(request.url);
  const stores = getRuntime().stores;
  const finished = await finishGscCallback({
    env: process.env,
    origin: url.origin,
    code: readOauthQuery(request.url, "code"),
    state: readOauthQuery(request.url, "state"),
    error: readOauthQuery(request.url, "error"),
    stores,
  });
  const projectId = finished.projectId && isUuid(finished.projectId) ? finished.projectId : null;
  if (projectId) {
    revalidatePath(`/projects/${projectId}/quick-wins`);
    revalidatePath(`/projects/${projectId}`);
    revalidatePath(`/projects/${projectId}/keywords`);
  }
  const dest = new URL(projectId ? `/projects/${projectId}/quick-wins` : "/", url.origin);
  if (!finished.ok) {
    if (finished.reason !== "setup") dest.searchParams.set("gsc", finished.reason);
    if (finished.googleError) dest.searchParams.set("gscError", finished.googleError);
    return redirectNoStore(dest);
  }
  if (finished.replay) return redirectNoStore(dest);
  dest.searchParams.set("choose", "1");
  if (!finished.refreshStored) dest.searchParams.set("gsc", "refresh");
  const response = redirectNoStore(dest);
  response.cookies.set(GSC_CHOICES_COOKIE, finished.cookie, {
    httpOnly: true,
    sameSite: "lax",
    secure: url.protocol === "https:",
    path: "/",
    maxAge: 15 * 60,
  });
  return response;
}
