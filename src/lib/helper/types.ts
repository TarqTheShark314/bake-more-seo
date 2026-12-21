export type HelperProposal = {
  id: string;
  tool: string;
  args: Record<string, unknown>;
  summary: string;
  projectId: string | null;
  createdAt: number;
  /** Stable for the same tool, project, and arguments. A second confirm reuses the running action. */
  idempotencyKey?: string;
};

export type HelperTurnStatus = "pending" | "awaiting_confirm" | "running" | "done" | "cancelled" | "error";

export type HelperTurn = {
  id: string;
  sessionId: string;
  status: HelperTurnStatus;
  userMessage: string;
  path: string;
  projectId: string | null;
  domain: string | null;
  proposal: HelperProposal | null;
  replyText: string | null;
  error: string | null;
  createdAt: number;
  updatedAt: number;
};
