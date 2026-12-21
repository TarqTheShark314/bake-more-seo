import { requireApiUser } from "@/lib/auth/guard";
import { handleGscSync } from "@/lib/gsc/sync";
import { getRuntime, isUuid } from "@/server/runtime";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(request: Request) {
  const auth = await requireApiUser(request);
  if (!auth.ok) return auth.response;
  const projectId = new URL(request.url).searchParams.get("projectId") ?? "";
  if (!isUuid(projectId)) return Response.json({ ok: false, error: "Project not found." }, { status: 404 });
  const result = await handleGscSync({ stores: getRuntime().stores, projectId, env: process.env });
  return Response.json(result.body, { status: result.status });
}
