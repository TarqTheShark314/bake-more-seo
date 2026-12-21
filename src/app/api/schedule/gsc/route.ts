import { handleGscSchedule } from "@/lib/schedule/http";
import { getRuntime } from "@/server/runtime";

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
  const result = await handleGscSchedule({
    env: process.env,
    authorization: request.headers.get("authorization"),
    body,
    stores: getRuntime().stores,
  });
  return Response.json(result.body, { status: result.status });
}
