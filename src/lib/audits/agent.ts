import type { TruncationRecord } from "@/lib/audits/truncation";
import { truncation } from "@/lib/audits/truncation";

export const AGENT_MAX_STEPS = 8;
export const AGENT_MAX_PAGES = 5;
export const AGENT_MAX_DURATION_MS = 60_000;
export const AGENT_QUESTION_CAP = 5;

export type AgentLimits = { steps: number; pages: number; durationMs: number };

export const DEFAULT_AGENT_LIMITS: AgentLimits = {
  steps: AGENT_MAX_STEPS,
  pages: AGENT_MAX_PAGES,
  durationMs: AGENT_MAX_DURATION_MS,
};

export type AgentStep = {
  index: number;
  action: "open" | "click" | "back" | "stop";
  targetUrl: string | null;
  observationExcerpt: string;
  source: { url: string; start: number; end: number } | null;
};

export type AgentSupport = { claim: string; url: string; quote: string };

export type AgentOutcome = "answered" | "partial" | "error" | "skipped";

export type AgentTrace = {
  question: string;
  outcome: AgentOutcome;
  steps: AgentStep[];
  pages: string[];
  limits: AgentLimits;
  truncations: TruncationRecord[];
  support: AgentSupport[];
  unsupportedClaims: string[];
  error: string | null;
};

export function skippedTrace(question: string): AgentTrace {
  return {
    question,
    outcome: "skipped",
    steps: [],
    pages: [],
    limits: DEFAULT_AGENT_LIMITS,
    truncations: [],
    support: [],
    unsupportedClaims: [],
    error: null,
  };
}

export function enforceAgentLimits(trace: AgentTrace, limits: AgentLimits = DEFAULT_AGENT_LIMITS): AgentTrace {
  const truncations = [...trace.truncations];
  let steps = trace.steps;
  let pages = trace.pages;
  let outcome = trace.outcome;
  const stepCut = truncation("agent_steps", limits.steps, steps.length, Math.min(steps.length, limits.steps), trace.question);
  if (stepCut) {
    truncations.push(stepCut);
    steps = steps.slice(0, limits.steps);
    outcome = "partial";
  }
  const pageCut = truncation("agent_pages", limits.pages, pages.length, Math.min(pages.length, limits.pages), trace.question);
  if (pageCut) {
    truncations.push(pageCut);
    pages = pages.slice(0, limits.pages);
    outcome = "partial";
  }
  return { ...trace, steps, pages, limits, truncations, outcome };
}

export function groundSupport(support: AgentSupport[], bodies: Map<string, string>): { support: AgentSupport[]; rejected: boolean } {
  const kept: AgentSupport[] = [];
  for (const item of support) {
    const body = bodies.get(item.url) ?? "";
    if (item.quote.length > 0 && body.includes(item.quote)) kept.push(item);
    else return { support: kept, rejected: true };
  }
  return { support: kept, rejected: false };
}

export type AgentQuestionOutcome = "answered" | "partial" | "error" | "unknown";

export async function runAgentPass(input: {
  enabled: boolean;
  questions: string[];
  bodies: Map<string, string>;
  planner: (question: string) => Promise<AgentTrace>;
}): Promise<AgentTrace[]> {
  const questions = input.questions.slice(0, AGENT_QUESTION_CAP);
  if (!input.enabled) return questions.map((question) => skippedTrace(question));
  const traces: AgentTrace[] = [];
  for (const question of questions) {
    const limited = enforceAgentLimits(await input.planner(question));
    const grounded = groundSupport(limited.support, input.bodies);
    if (limited.outcome === "skipped") {
      traces.push({
        ...limited,
        error: limited.error ?? "No planner is configured. No agentic request was sent.",
      });
      continue;
    }
    if (limited.outcome === "partial") {
      traces.push(limited);
      continue;
    }
    if (grounded.rejected) {
      const missed = limited.support.filter((item) => !grounded.support.includes(item)).map((item) => item.claim);
      traces.push({ ...limited, outcome: "error", support: grounded.support, unsupportedClaims: missed, error: "A quote was not in the captured page." });
      continue;
    }
    traces.push({ ...limited, support: grounded.support, outcome: limited.support.length > 0 ? "answered" : "error" });
  }
  return traces;
}

export function agentTraceSummary(traces: readonly AgentTrace[]): { state: "not_stored" | "not_run" | "measured"; label: string } {
  if (traces.length === 0) {
    return { state: "not_stored", label: "No agentic trace is stored for this crawl. That is not a completed agentic check." };
  }
  if (traces.every((trace) => trace.outcome === "skipped")) {
    return {
      state: "not_run",
      label: "Agentic check did not run. No planner is configured, so this is not a completed agentic result.",
    };
  }
  const answered = traces.filter((trace) => trace.outcome === "answered").length;
  const measured = traces.filter((trace) => trace.outcome === "answered" || trace.outcome === "partial").length;
  if (measured === 0) {
    return { state: "measured", label: "Agentic check stored no answered question. Skipped and failed traces are not a score of 0." };
  }
  return { state: "measured", label: `Agentic check stored ${answered} answered of ${measured} measured questions.` };
}

export function agentRetrievalRate(outcomes: AgentQuestionOutcome[]): { rate: number | null; answered: number; partial: number; error: number; unknown: number } {
  const answered = outcomes.filter((item) => item === "answered").length;
  const partial = outcomes.filter((item) => item === "partial").length;
  const error = outcomes.filter((item) => item === "error").length;
  const unknown = outcomes.filter((item) => item === "unknown").length;
  const finished = answered + partial;
  return { rate: finished === 0 ? null : answered / finished, answered, partial, error, unknown };
}
