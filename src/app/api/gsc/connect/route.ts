import { NextResponse } from "next/server";
import { requireApiUser } from "@/lib/auth/guard";
import { startGscConnect } from "@/lib/gsc/oauth";
import { loadProject } from "@/server/loaders";
import { isUuid } from "@/server/runtime";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const auth = await requireApiUser(request);
  if (!auth.ok) return auth.response;
  const url = new URL(request.url);
  const projectId = url.searchParams.get("projectId") ?? "";
  if (!isUuid(projectId)) return NextResponse.json({ error: "Project not found." }, { status: 404 });
  const project = await loadProject(projectId);
  if (!project) return NextResponse.json({ error: "Project not found." }, { status: 404 });
  const started = startGscConnect({ projectId, origin: url.origin, env: process.env });
  if (!started.ok) return NextResponse.redirect(new URL(`/projects/${projectId}/quick-wins`, url.origin));
  return NextResponse.redirect(started.url);
}
