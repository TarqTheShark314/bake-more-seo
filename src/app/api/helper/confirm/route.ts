import { z } from "zod";
import { requireApiUser } from "@/lib/auth/guard";
import { applyBotReply } from "@/lib/helper/proposals";
import type { HelperTurn } from "@/lib/helper/types";
import { getHelperTurnStore } from "@/lib/helper/turns";
import { helperWebhookConfig, postHelperWebhook } from "@/lib/helper/webhook";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "cache-control": "no-store" };
const UNCONFIGURED = "Helper is not configured yet (missing webhook env).";
const UNREACHABLE = "I couldn't reach the helper. Try again in a moment.";

const confirmSchema = z.object({
  turnId: z.string().trim().min(1),
  proposalId: z.string().trim().min(1),
  decision: z.enum(["confirm", "cancel"]),
});

export async function POST(request: Request) {
  const auth = await requireApiUser(request);
  if (!auth.ok) return auth.response;
  const parsed = await readJson(request);
  if (!parsed.ok) return parsed.response;
  const body = confirmSchema.safeParse(parsed.value);
  if (!body.success) return Response.json({ ok: false, error: "Invalid body." }, { status: 400, headers: NO_STORE });

  const store = getHelperTurnStore();
  const decision =
    body.data.decision === "confirm"
      ? await store.confirm(body.data.turnId, body.data.proposalId)
      : await store.cancel(body.data.turnId, body.data.proposalId);
  if (!decision.ok) {
    if (decision.error === "not_found") {
      return Response.json({ ok: false, error: "Turn not found." }, { status: 404, headers: NO_STORE });
    }
    return Response.json({ ok: false, error: "Unknown or stale proposal" }, { status: 400, headers: NO_STORE });
  }
  // A repeat confirm, or a second turn for the same paid action, must not wake the bot again.
  if (body.data.decision === "cancel" || !decision.applied) {
    return Response.json({ ...snapshot(decision.turn), idempotent: decision.duplicate === true }, { headers: NO_STORE });
  }

  const outcome = await wakeHelper({
    turnId: decision.turn.id,
    action: "execute",
    proposal: decision.turn.proposal,
    idempotencyKey: decision.turn.proposal?.idempotencyKey ?? null,
    userId: auth.user.id,
  });
  if (outcome === "ok") return Response.json(snapshot(decision.turn), { headers: NO_STORE });

  const text = outcome === "unconfigured" ? UNCONFIGURED : UNREACHABLE;
  const failed = applyBotReply(decision.turn, { kind: "error", text });
  await store.save(failed);
  return Response.json(snapshot(failed), { status: outcome === "unconfigured" ? 503 : 502, headers: NO_STORE });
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

function snapshot(turn: HelperTurn) {
  return {
    id: turn.id,
    sessionId: turn.sessionId,
    status: turn.status,
    userMessage: turn.userMessage,
    path: turn.path,
    projectId: turn.projectId,
    domain: turn.domain,
    proposal: turn.proposal,
    replyText: turn.replyText,
    error: turn.error,
    createdAt: turn.createdAt,
    updatedAt: turn.updatedAt,
  };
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
