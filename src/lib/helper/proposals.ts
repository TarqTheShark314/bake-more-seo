import { createHash, randomUUID } from "node:crypto";
import type { HelperProposal, HelperTurn } from "@/lib/helper/types";

export type { HelperProposal, HelperTurn, HelperTurnStatus } from "@/lib/helper/types";

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map((item) => canonical(item)).join(",")}]`;
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonical(record[key])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

/** Same tool, project, and arguments always produce the same key, whatever order the arguments were written in. */
export function paidActionKey(proposal: Pick<HelperProposal, "tool" | "projectId" | "args">): string {
  return createHash("sha256")
    .update(canonical({ tool: proposal.tool, projectId: proposal.projectId, args: proposal.args }))
    .digest("hex");
}

export function withPaidActionKey(proposal: HelperProposal): HelperProposal {
  return { ...proposal, idempotencyKey: proposal.idempotencyKey ?? paidActionKey(proposal) };
}

export function paidActionStillRunning(turns: Iterable<HelperTurn>, key: string, exceptId: string): boolean {
  for (const turn of turns) {
    if (turn.id === exceptId) continue;
    if (turn.status !== "running") continue;
    if (turn.proposal?.idempotencyKey === key) return true;
  }
  return false;
}

export function createProposal(input: {
  tool: string;
  args: Record<string, unknown>;
  summary: string;
  projectId: string | null;
  now?: number;
  id?: string;
}): HelperProposal {
  return {
    id: input.id ?? randomUUID(),
    tool: input.tool,
    args: input.args,
    summary: input.summary,
    projectId: input.projectId,
    createdAt: input.now ?? Date.now(),
  };
}

export function applyBotReply(
  turn: HelperTurn,
  body: {
    kind: "guide" | "propose" | "result" | "error";
    text: string;
    proposal?: { tool: string; args: Record<string, unknown>; summary: string; projectId: string | null; id?: string };
    now?: number;
  },
): HelperTurn {
  const now = body.now ?? Date.now();
  if (body.kind === "propose") {
    if (!body.proposal) throw new Error("propose requires proposal");
    const proposal = createProposal({ ...body.proposal, now, id: body.proposal.id });
    return { ...turn, status: "awaiting_confirm", proposal, replyText: body.text, error: null, updatedAt: now };
  }
  if (body.kind === "guide" || body.kind === "result") {
    return { ...turn, status: "done", proposal: null, replyText: body.text, error: null, updatedAt: now };
  }
  return { ...turn, status: "error", replyText: body.text, error: body.text, updatedAt: now };
}

export function applyConfirm(turn: HelperTurn, proposalId: string, now = Date.now()): HelperTurn {
  if (turn.status !== "awaiting_confirm" || !turn.proposal || turn.proposal.id !== proposalId) {
    throw new Error("Unknown or stale proposal");
  }
  return { ...turn, status: "running", updatedAt: now };
}

export function applyCancel(turn: HelperTurn, proposalId: string, now = Date.now()): HelperTurn {
  if (turn.status !== "awaiting_confirm" || !turn.proposal || turn.proposal.id !== proposalId) {
    throw new Error("Unknown or stale proposal");
  }
  return { ...turn, status: "cancelled", proposal: null, replyText: turn.replyText, updatedAt: now };
}
