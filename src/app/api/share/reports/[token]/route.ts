import { pdfResponse } from "@/app/api/projects/[projectId]/reports/monthly/route";
import { renderMonthlyPdf } from "@/lib/reports/monthly";
import { getRuntime } from "@/server/runtime";

export const dynamic = "force-dynamic";

const TOKEN = /^[A-Za-z0-9_-]{16,128}$/;
const PRIVATE_NO_STORE = { "Cache-Control": "private, no-store" };

export async function GET(_request: Request, context: { params: Promise<{ token: string }> }) {
  const { token } = await context.params;
  if (!TOKEN.test(token)) return Response.json({ ok: false, error: "Report not found." }, { status: 404, headers: PRIVATE_NO_STORE });
  const saved = await getRuntime().stores.monthlyReports.getByToken(token);
  if (!saved) return Response.json({ ok: false, error: "Report not found." }, { status: 404, headers: PRIVATE_NO_STORE });
  return pdfResponse(renderMonthlyPdf(saved.snapshot), `monthly-${saved.snapshot.domain}-${saved.snapshot.period}.pdf`, PRIVATE_NO_STORE);
}
