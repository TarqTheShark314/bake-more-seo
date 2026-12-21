import { requireApiUser } from "@/lib/auth/guard";
import { loadBriefJob } from "@/lib/content/jobs";
import { getRuntime, isUuid } from "@/server/runtime";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 180;

const NO_STORE = { "cache-control": "no-store" };

export async function GET(request: Request, context: { params: Promise<{ jobId: string }> }) {
  const auth = await requireApiUser(request);
  if (!auth.ok) return auth.response;
  const { jobId } = await context.params;
  const projectId = new URL(request.url).searchParams.get("project");
  if (!isUuid(jobId) || !projectId || !isUuid(projectId)) return Response.json({ ok: false, error: "Job not found." }, { status: 404, headers: NO_STORE });
  const runtime = getRuntime();
  const stored = await runtime.stores.content.getBriefJob(jobId);
  if (!stored || stored.projectId !== projectId) return Response.json({ ok: false, error: "Job not found." }, { status: 404, headers: NO_STORE });
  const job = await loadBriefJob(runtime.stores.content, jobId, new Date());
  if (!job || job.projectId !== projectId) return Response.json({ ok: false, error: "Job not found." }, { status: 404, headers: NO_STORE });
  return Response.json(
    {
      ok: true,
      jobId: job.id,
      projectId: job.projectId,
      status: job.status,
      briefId: job.briefId,
      error: job.error,
    },
    { headers: NO_STORE },
  );
}
