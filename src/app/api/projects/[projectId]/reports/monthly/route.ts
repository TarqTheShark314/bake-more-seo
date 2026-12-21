import { requireApiUser } from "@/lib/auth/guard";
import { loadMonthlyReport, renderMonthlyPdf } from "@/lib/reports/monthly";
import { getRuntime, isUuid } from "@/server/runtime";

export const dynamic = "force-dynamic";

export async function GET(request: Request, context: { params: Promise<{ projectId: string }> }) {
  const auth = await requireApiUser(request);
  if (!auth.ok) return auth.response;
  const { projectId } = await context.params;
  if (!isUuid(projectId)) return Response.json({ ok: false, error: "Project not found." }, { status: 404 });
  const runtime = getRuntime();
  const project = await runtime.stores.projects.get(projectId);
  if (!project || project.systemKey !== null) return Response.json({ ok: false, error: "Project not found." }, { status: 404 });
  const snapshot = await loadMonthlyReport(runtime.stores, project, new Date());
  return pdfResponse(renderMonthlyPdf(snapshot), `monthly-${snapshot.domain}-${snapshot.period}.pdf`);
}

export function pdfResponse(bytes: Uint8Array, filename: string, extra?: Record<string, string>): Response {
  return new Response(Buffer.from(bytes), {
    status: 200,
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "X-Robots-Tag": "noindex, nofollow",
      ...extra,
    },
  });
}
