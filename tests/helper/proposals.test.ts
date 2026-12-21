import { describe, expect, it } from "vitest";
import { applyBotReply, applyCancel, applyConfirm, createProposal, paidActionKey, type HelperTurn } from "@/lib/helper/proposals";
import { HELPER_STILL_RUNNING, HELPER_UNANSWERED, helperPollGiveUp, helperTurnTimedOut } from "@/lib/helper/turn-decision";

function baseTurn(over: Partial<HelperTurn> = {}): HelperTurn {
  return {
    id: "t1",
    sessionId: "s1",
    status: "pending",
    userMessage: "run audit",
    path: "/projects/abc/audit",
    projectId: "abc",
    domain: "example.com",
    proposal: null,
    replyText: null,
    error: null,
    createdAt: 1,
    updatedAt: 1,
    ...over,
  };
}

describe("helper proposals", () => {
  it("builds the same idempotency key when argument order changes", () => {
    const first = paidActionKey({ tool: "run_site_audit", projectId: "abc", args: { projectId: "abc", depth: 1 } });
    const second = paidActionKey({ tool: "run_site_audit", projectId: "abc", args: { depth: 1, projectId: "abc" } });
    const other = paidActionKey({ tool: "run_site_audit", projectId: "abc", args: { projectId: "abc", depth: 2 } });
    expect(first).toBe(second);
    expect(first).not.toBe(other);
    expect(first).toMatch(/^[a-f0-9]{64}$/);
  });

  it("times out only a waiting spinner and never a confirmed paid turn", () => {
    const old = { updatedAt: 0 };
    expect(helperTurnTimedOut({ status: "pending", ...old }, 90_000)).toBe(true);
    expect(helperTurnTimedOut({ status: "running", ...old }, 90_000)).toBe(false);
    expect(helperTurnTimedOut({ status: "awaiting_confirm", ...old }, 90_000)).toBe(false);
    expect(helperPollGiveUp({ status: "pending", elapsedMs: 90_000 })).toEqual({ stop: true, text: HELPER_UNANSWERED });
    expect(helperPollGiveUp({ status: "running", elapsedMs: 90_000 })).toEqual({ stop: true, text: HELPER_STILL_RUNNING });
    expect(helperPollGiveUp({ status: "running", elapsedMs: 1_000 }).stop).toBe(false);
  });

  it("moves propose → confirm → running", () => {
    const proposal = createProposal({
      tool: "run_site_audit",
      args: { projectId: "abc" },
      summary: "Run site audit for example.com",
      projectId: "abc",
      id: "p1",
      now: 2,
    });
    let turn = applyBotReply(baseTurn(), {
      kind: "propose",
      text: "I can run a site audit on example.com.",
      proposal: { tool: proposal.tool, args: proposal.args, summary: proposal.summary, projectId: proposal.projectId, id: "p1" },
      now: 3,
    });
    expect(turn.status).toBe("awaiting_confirm");
    expect(turn.proposal?.id).toBe("p1");
    turn = applyConfirm(turn, "p1", 4);
    expect(turn.status).toBe("running");
  });

  it("cancel never reaches running", () => {
    const turn = applyBotReply(baseTurn(), {
      kind: "propose",
      text: "Propose refresh",
      proposal: { tool: "refresh_keyword_research", args: { projectId: "abc" }, summary: "Refresh keywords", projectId: "abc", id: "p2" },
      now: 3,
    });
    const cancelled = applyCancel(turn, "p2", 5);
    expect(cancelled.status).toBe("cancelled");
    expect(cancelled.proposal).toBeNull();
  });

  it("confirm with wrong proposal id is a no-op error", () => {
    const turn = applyBotReply(baseTurn(), {
      kind: "propose",
      text: "Propose",
      proposal: { tool: "list_projects", args: {}, summary: "List projects", projectId: null, id: "p3" },
      now: 3,
    });
    expect(() => applyConfirm(turn, "nope", 4)).toThrow(/proposal/i);
  });
});
