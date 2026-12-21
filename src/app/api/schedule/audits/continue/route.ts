import { after } from "next/server";
import { auditContinuationOrigin, handleAuditContinue } from "@/lib/audits/continue";
import { authorizeSchedule } from "@/lib/schedule/auth";
import { getRuntime } from "@/server/runtime";

// One chunk runs in after() on a fresh invocation. The response returns before the crawl.
// Literal so the route segment config picks it up. Matches AUDIT_FUNCTION_MAX_DURATION_SECONDS.
export const maxDuration = 300;
export const dynamic = "force-dynamic";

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
  const result = await handleAuditContinue({
    env: process.env,
    authorization: request.headers.get("authorization"),
    body,
    stores: runtime.stores,
    origin: auditContinuationOrigin(process.env),
    fetchImpl: fetch,
  });
  if (result.followUp) after(() => result.followUp && result.followUp());
  return Response.json(result.body, { status: result.status });
}
