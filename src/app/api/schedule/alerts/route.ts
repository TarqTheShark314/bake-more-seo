import { authorizeSchedule } from "@/lib/schedule/auth";
import { runAlertSchedule } from "@/lib/schedule/alerts";
import { getRuntime } from "@/server/runtime";

export const maxDuration = 60;

export async function POST(request: Request) {
  const auth = authorizeSchedule(process.env, request.headers.get("authorization"));
  if (!auth.ok) return Response.json({ ok: false, error: auth.message }, { status: auth.status });
  const runtime = getRuntime();
  const result = await runAlertSchedule({ stores: runtime.stores, env: process.env });
  return Response.json({ ok: true, created: result.created, delivery: result.delivery });
}
