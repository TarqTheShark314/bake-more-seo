import { randomUUID } from "node:crypto";
import { z } from "zod";
import { requireApiUser } from "@/lib/auth/guard";
import { parseProjectIdFromPath } from "@/lib/helper/nav";
import { applyBotReply } from "@/lib/helper/proposals";
import type { HelperTurn } from "@/lib/helper/types";
import { getHelperTurnStore } from "@/lib/helper/turns";
import { helperWebhookConfig, postHelperWebhook } from "@/lib/helper/webhook";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "cache-control": "no-store" };
const UNCONFIGURED = "Helper is not configured yet (missing webhook env).";
const UNREACHABLE = "I couldn't reach the helper. Try again in a moment.";

const chatSchema = z.object({
  sessionId: z.string().trim().min(1),
  message: z.string().trim().min(1),
  path: z.string().trim().min(1),
  projectId: z.string().trim().min(1).nullable().optional(),
  domain: z.string().trim().min(1).nullable().optional(),
});

export async function POST(request: Request) {
  const auth = await requireApiUser(request);
  if (!auth.ok) return auth.response;
  const parsed = await readJson(request);
  if (!parsed.ok) return parsed.response;
  const body = chatSchema.safeParse(parsed.value);
  if (!body.success) return Response.json({ ok: false, error: "Invalid body." }, { status: 400, headers: NO_STORE });

  const now = Date.now();
  const turn: HelperTurn = {
    id: randomUUID(),
    sessionId: body.data.sessionId,
    status: "pending",
    userMessage: body.data.message,
    path: body.data.path,
    projectId: body.data.projectId === undefined ? parseProjectIdFromPath(body.data.path) : body.data.projectId,
    domain: body.data.domain ?? null,
    proposal: null,
    replyText: null,
    error: null,
    createdAt: now,
    updatedAt: now,
  };
  const store = getHelperTurnStore();
  await store.create(turn);

  const outcome = await wakeHelper({
    turnId: turn.id,
    sessionId: turn.sessionId,
    message: turn.userMessage,
    path: turn.path,
    projectId: turn.projectId,
    domain: turn.domain,
    userId: auth.user.id,
    action: "chat",
  });
  if (outcome !== "ok") {
    const text = outcome === "unconfigured" ? UNCONFIGURED : UNREACHABLE;
    const failed = applyBotReply(turn, { kind: "error", text });
    await store.save(failed);
    return Response.json(
      { turnId: failed.id, error: text },
      { status: outcome === "unconfigured" ? 503 : 502, headers: NO_STORE },
    );
  }
  return Response.json({ turnId: turn.id }, { headers: NO_STORE });
}

async function wakeHelper(body: Record<string, unknown>): Promise<"ok" | "unconfigured" | "unreachable"> {
  const cfg = helperWebhookConfig(process.env);
  if (!cfg.ok) return "unconfigured";
  try {
    const posted = await postHelperWebhook({ url: cfg.url, key: cfg.key, body });
    return posted.ok ? "ok" : "unreachable";
  } catch {
    return "unreachable";
  }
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
