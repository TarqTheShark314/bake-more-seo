import { describe, expect, it } from "vitest";
import {
  agentRetrievalRate,
  agentTraceSummary,
  enforceAgentLimits,
  groundSupport,
  runAgentPass,
  skippedTrace,
  type AgentTrace,
} from "@/lib/audits/agent";

function trace(partial: Partial<AgentTrace> & Pick<AgentTrace, "question">): AgentTrace {
  return { ...skippedTrace(partial.question), outcome: "answered", ...partial };
}

describe("agentic retrieval", () => {
  it("stops a ninth step and marks the trace partial", () => {
    const steps = Array.from({ length: 9 }, (_, index) => ({
      index,
      action: "open" as const,
      targetUrl: `https://shop.example/${index}`,
      observationExcerpt: "a",
      source: null,
    }));
    const limited = enforceAgentLimits(trace({ question: "where", steps, pages: ["https://shop.example/0"] }));
    expect(limited.steps).toHaveLength(8);
    expect(limited.outcome).toBe("partial");
    expect(limited.truncations.find((item) => item.code === "agent_steps")).toMatchObject({ limit: 8, seen: 9, dropped: 1 });
  });

  it("rejects a quote that is not in the captured body", () => {
    const bodies = new Map([["https://shop.example/", "The shop sells maple pies."]]);
    const grounded = groundSupport(
      [
        { claim: "pies", url: "https://shop.example/", quote: "maple pies" },
        { claim: "cakes", url: "https://shop.example/", quote: "chocolate cakes" },
      ],
      bodies,
    );
    expect(grounded.rejected).toBe(true);
    expect(grounded.support.map((item) => item.claim)).toEqual(["pies"]);
  });

  it("keeps unknowns out of the retrieval denominator", async () => {
    const off = await runAgentPass({
      enabled: false,
      questions: ["one", "two"],
      bodies: new Map(),
      planner: async (question) => trace({ question }),
    });
    expect(off.every((item) => item.outcome === "skipped")).toBe(true);
    expect(agentRetrievalRate(["unknown", "unknown"])).toMatchObject({ rate: null, unknown: 2, answered: 0 });

    const mixed = agentRetrievalRate(["answered", "partial", "error", "unknown"]);
    expect(mixed.rate).toBe(0.5);
    expect(mixed.error).toBe(1);
    expect(mixed.unknown).toBe(1);
  });

  it("keeps the production no-op planner as skipped, not a completed check", async () => {
    const traces = await runAgentPass({
      enabled: true,
      questions: ["where is the shop"],
      bodies: new Map(),
      planner: async (question) => skippedTrace(question),
    });
    expect(traces).toHaveLength(1);
    expect(traces[0]?.outcome).toBe("skipped");
    const summary = agentTraceSummary(traces);
    expect(summary.state).toBe("not_run");
    expect(summary.label).toMatch(/not a completed agentic result/i);
    expect(summary.label).not.toMatch(/\b0\b/);
  });
});
