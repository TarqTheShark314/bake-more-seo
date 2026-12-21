import { requireApiUser } from "@/lib/auth/guard";
import { HELPER_UNANSWERED, helperTurnTimedOut } from "@/lib/helper/turn-decision";
import type { HelperTurn } from "@/lib/helper/types";
import { getHelperTurnStore } from "@/lib/helper/turns";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "cache-control": "no-store" };

export async function GET(request: Request, context: { params: Promise<{ turnId: string }> }) {
  const auth = await requireApiUser(request);
  if (!auth.ok) return auth.response;
  const { turnId } = await context.params;
  const store = getHelperTurnStore();
  const turn = await store.get(turnId);
  if (!turn) return Response.json({ ok: false, error: "Turn not found." }, { status: 404, headers: NO_STORE });
  const now = Date.now();
  if (helperTurnTimedOut(turn, now)) {
    const expired: HelperTurn = { ...turn, status: "error", error: HELPER_UNANSWERED, replyText: HELPER_UNANSWERED, updatedAt: now };
    const saved = await store.saveIfStillPending(expired, turn.updatedAt);
    return Response.json(snapshot(saved ?? turn), { headers: NO_STORE });
  }
  return Response.json(snapshot(turn), { headers: NO_STORE });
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
