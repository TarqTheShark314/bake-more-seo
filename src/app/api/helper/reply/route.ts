import { z } from "zod";
import { sharedSecretEqual } from "@/lib/schedule/auth";
import { getHelperTurnStore } from "@/lib/helper/turns";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "cache-control": "no-store" };

const proposalSchema = z.object({
  tool: z.string().trim().min(1),
  args: z.record(z.string(), z.unknown()),
  summary: z.string().trim().min(1),
  projectId: z.string().trim().min(1).nullable(),
  id: z.string().trim().min(1).optional(),
});

const replySchema = z.object({
  turnId: z.string().trim().min(1),
  kind: z.enum(["guide", "propose", "result", "error"]),
  text: z.string().trim().min(1),
  proposal: proposalSchema.optional(),
});

export async function POST(request: Request) {
  const auth = authorizeReply(request);
  if (!auth.ok) return Response.json({ ok: false, error: auth.message }, { status: auth.status, headers: NO_STORE });

  const parsed = await readJson(request);
  if (!parsed.ok) return parsed.response;
  const body = replySchema.safeParse(parsed.value);
  if (!body.success) return Response.json({ ok: false, error: "Invalid body." }, { status: 400, headers: NO_STORE });

  const store = getHelperTurnStore();
  const result = await store.reply(body.data.turnId, {
    kind: body.data.kind,
    text: body.data.text,
    proposal: body.data.kind === "propose" ? body.data.proposal : undefined,
  });
  if (!result.ok) {
    if (result.error === "not_found") {
      return Response.json({ ok: false, error: "Turn not found." }, { status: 404, headers: NO_STORE });
    }
    return Response.json({ ok: false, error: result.message }, { status: 400, headers: NO_STORE });
  }
  return Response.json({ ok: true }, { headers: NO_STORE });
}

function authorizeReply(request: Request): { ok: true } | { ok: false; status: 401 | 503; message: string } {
  const secret = process.env.HELPER_BOT_REPLY_SECRET?.trim() ?? "";
  if (!secret) {
    return { ok: false, status: 503, message: "Helper reply is disabled until HELPER_BOT_REPLY_SECRET is set." };
  }
  const header = request.headers.get("x-helper-reply-secret")?.trim() || null;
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
