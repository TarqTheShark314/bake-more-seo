import { handleMonthlyReportSchedule } from "@/lib/reports/schedule";
import { getRuntime } from "@/server/runtime";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const result = await handleMonthlyReportSchedule({
    stores: getRuntime().stores,
    env: process.env,
    authorization: request.headers.get("authorization"),
    now: new Date(),
  });
  return Response.json(result.body, { status: result.status });
}
