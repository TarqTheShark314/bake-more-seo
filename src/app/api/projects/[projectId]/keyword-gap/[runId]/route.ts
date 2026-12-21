import { requireApiUser } from "@/lib/auth/guard";
import { readKeywordGapCsv } from "@/lib/research/keyword-gap";
import { getRuntime, isUuid } from "@/server/runtime";

export async function GET(request: Request, context: { params: Promise<{ projectId: string; runId: string }> }) {
  const auth = await requireApiUser(request);
  if (!auth.ok) return auth.response;
  const { projectId, runId } = await context.params;
  if (!isUuid(projectId) || !isUuid(runId)) {
    return Response.json({ ok: false, error: "Keyword gap not found." }, { status: 404 });
  }
  const result = await readKeywordGapCsv(getRuntime().stores, projectId, runId);
  if (result.status === 404) return Response.json(result.body, { status: 404 });
  return new Response(result.csv, {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${result.filename}"`,
    },
  });
}
