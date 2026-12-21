import { resolveDataForSeoConfig } from "@/lib/dataforseo/config";
import { authorizeSchedule } from "@/lib/schedule/auth";
import { handleRankSchedule } from "@/lib/schedule/http";
import { getRuntime } from "@/server/runtime";

/** Platform cap. Rank checks stop at RANK_SCHEDULE_BUDGET_MS so this function can still answer. */
export const maxDuration = 300;

export async function POST(request: Request) {
  const auth = authorizeSchedule(process.env, request.headers.get("authorization"));
  if (!auth.ok) return Response.json({ ok: false, error: auth.message }, { status: auth.status });

  const config = resolveDataForSeoConfig(process.env);
  if (config.mode === "misconfigured") {
    return Response.json({ ok: false, error: config.message }, { status: 503 });
  }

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
  const result = await handleRankSchedule({
    env: process.env,
    authorization: request.headers.get("authorization"),
    body,
    stores: runtime.stores,
    client: runtime.client,
    budgetSource: runtime.budgetSource,
  });
  return Response.json(result.body, { status: result.status });
}
