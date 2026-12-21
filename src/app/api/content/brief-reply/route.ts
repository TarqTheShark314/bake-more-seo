import { z } from "zod";
import { applyContentBriefReply } from "@/lib/content/reply";
import { contentBriefOverlaySchema } from "@/lib/content/llm";
import { sharedSecretEqual } from "@/lib/schedule/auth";
import { getRuntime } from "@/server/runtime";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 180;

const NO_STORE = { "cache-control": "no-store" };

const replySchema = z.object({
  jobId: z.uuid(),
  ok: z.boolean(),
  brief: contentBriefOverlaySchema.optional(),
  error: z.string().trim().min(1).max(300).optional(),
}).superRefine((value, ctx) => {
  if (value.ok && !value.brief) {
    ctx.addIssue({ code: "custom", message: "Brief is required.", path: ["brief"] });
  }
});

export async function POST(request: Request) {
  const auth = authorizeReply(request);
  if (!auth.ok) return Response.json({ ok: false, error: auth.message }, { status: auth.status, headers: NO_STORE });

  const parsed = await readJson(request);
  if (!parsed.ok) return parsed.response;
  const body = replySchema.safeParse(parsed.value);
  if (!body.success) return Response.json({ ok: false, error: "Invalid body." }, { status: 400, headers: NO_STORE });

  try {
    const result = await applyContentBriefReply(getRuntime().stores.content, body.data);
    if (!result.ok) return Response.json({ ok: false, error: result.message }, { status: result.status, headers: NO_STORE });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Invalid reply.";
    return Response.json({ ok: false, error: message }, { status: 400, headers: NO_STORE });
  }
  return Response.json({ ok: true }, { headers: NO_STORE });
}

function authorizeReply(request: Request): { ok: true } | { ok: false; status: 401 | 503; message: string } {
  const secret = process.env.CONTENT_BOT_REPLY_SECRET?.trim() ?? "";
  if (!secret) {
    return { ok: false, status: 503, message: "Content brief reply is disabled until CONTENT_BOT_REPLY_SECRET is set." };
  }
  const header = request.headers.get("x-content-reply-secret")?.trim() || null;
  const bearer = bearerToken(request.headers.get("authorization"));
  if (bearer && header && !sharedSecretEqual(bearer, header)) {
    return { ok: false, status: 401, message: "Unauthorized." };
  }
  const token = bearer ?? header;
  if (!token || !sharedSecretEqual(token, secret)) {
    return { ok: false, status: 401, message: "Unauthorized." };
  }
  return { ok: true };
}

function bearerToken(authorization: string | null): string | null {
  if (!authorization) return null;
  const match = /^Bearer\s+(\S+)\s*$/i.exec(authorization);
  return match?.[1] ?? null;
}

async function readJson(request: Request): Promise<{ ok: true; value: unknown } | { ok: false; response: Response }> {
  let text: string;
  try {
    text = await request.text();
  } catch {
    return { ok: false, response: Response.json({ ok: false, error: "Body must be JSON." }, { status: 400, headers: NO_STORE }) };
  }
  if (!text.trim()) {
    return { ok: false, response: Response.json({ ok: false, error: "Body must be JSON." }, { status: 400, headers: NO_STORE }) };
  }
  try {
    return { ok: true, value: JSON.parse(text) as unknown };
  } catch {
    return { ok: false, response: Response.json({ ok: false, error: "Body must be JSON." }, { status: 400, headers: NO_STORE }) };
  }
}
