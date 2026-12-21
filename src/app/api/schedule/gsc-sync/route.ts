import { handleGscRefreshSchedule } from "@/lib/schedule/http";
import { getRuntime } from "@/server/runtime";

/** Long enough to refresh one project's Search Analytics pages. The workflow sends limit 1. */
export const maxDuration = 300;

export async function POST(request: Request) {
  let body: unknown = null;
  const text = await request.text();
  if (text.trim()) {
    try {
      body = JSON.parse(text);
    } catch {
      return Response.json({ ok: false, error: "Body must be JSON." }, { status: 400 });
    }
  }
  const result = await handleGscRefreshSchedule({
    env: process.env,
    authorization: request.headers.get("authorization"),
    body,
    stores: getRuntime().stores,
  });
  return Response.json(result.body, { status: result.status });
}
