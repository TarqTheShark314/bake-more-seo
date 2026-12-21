import { requireApiUser } from "@/lib/auth/guard";
import { readAuditDiffCsv } from "@/lib/audits/diff";
import { getRuntime, isUuid } from "@/server/runtime";

export const dynamic = "force-dynamic";

export async function GET(request: Request, context: { params: Promise<{ projectId: string }> }) {
  const auth = await requireApiUser(request);
  if (!auth.ok) return auth.response;
  const { projectId } = await context.params;
  const query = new URL(request.url).searchParams;
  const baselineId = query.get("baseline") ?? "";
  const currentId = query.get("current") ?? "";
  if (!isUuid(projectId) || !isUuid(baselineId) || !isUuid(currentId)) {
    return Response.json({ ok: false, error: "Audit run not found." }, { status: 404 });
  }
  const result = await readAuditDiffCsv(getRuntime().stores, projectId, baselineId, currentId);
  if (result.status !== 200) return Response.json(result.body, { status: result.status });
  return new Response(result.csv, {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${result.filename}"`,
    },
  });
}
