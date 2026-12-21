import { authorizeSchedule } from "@/lib/schedule/auth";
import { handleAuditSchedule } from "@/lib/schedule/http";
import { getRuntime } from "@/server/runtime";

// Hobby Fluid maximum is 300s. A chunk stops after about 200s or 120 pages, saves a partial, and returns JSON.
// The last 20s are reserved for that response. Scoring is skipped when it would miss the window.
// Keep this call serial: n8n limit 1 and batch size 1. Two live audits at once on one instance both hit the limit.
// Literal so the route segment config picks it up. Matches AUDIT_FUNCTION_MAX_DURATION_SECONDS.
export const maxDuration = 300;

export async function POST(request: Request) {
  const auth = authorizeSchedule(process.env, request.headers.get("authorization"));
  if (!auth.ok) return Response.json({ ok: false, error: auth.message }, { status: auth.status });

  let body: unknown = {};
  const text = await request.text();
  if (text.trim()) {
    try {
      body = JSON.parse(text);
    } catch {
      return Response.json({ ok: false, error: "Body must be JSON." }, { status: 400 });
    }
  }

  const runtime = getRuntime();
  const result = await handleAuditSchedule({
    env: process.env,
    authorization: request.headers.get("authorization"),
    body,
    stores: runtime.stores,
    now: new Date(),
  });
  return Response.json(result.body, { status: result.status });
}
