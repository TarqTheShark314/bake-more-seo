import { assessUrl, type DnsLookup } from "@/lib/net/ssrf";

export const AI_PROBE_TOKENS = ["GPTBot", "OAI-SearchBot", "PerplexityBot", "Google-Extended", "ClaudeBot"] as const;
export type AiProbeToken = (typeof AI_PROBE_TOKENS)[number];
export type ProbeOutcome = "allowed" | "blocked" | "error" | "unknown";

export type ProbeResult = { token: AiProbeToken; outcome: ProbeOutcome; status: number | null };

export function probeAccessRate(results: ProbeResult[]): {
  rate: number | null;
  allowed: number;
  blocked: number;
  error: number;
  unknown: number;
  partial: boolean;
  planned: number;
} {
  const allowed = results.filter((item) => item.outcome === "allowed").length;
  const blocked = results.filter((item) => item.outcome === "blocked").length;
  const error = results.filter((item) => item.outcome === "error").length;
  const unknown = results.filter((item) => item.outcome === "unknown").length;
  const measured = allowed + blocked;
  const finished = results.filter((item) => item.outcome !== "unknown").length;
  return {
    rate: measured === 0 ? null : allowed / measured,
    allowed,
    blocked,
    error,
    unknown,
    partial: finished > 0 && unknown > 0,
    planned: AI_PROBE_TOKENS.length,
  };
}

export function classifyProbeStatus(status: number): ProbeOutcome {
  if (status >= 200 && status < 300) return "allowed";
  if (status === 401 || status === 403) return "blocked";
  return "error";
}

export async function runAiProbes(input: {
  url: string;
  enabled: boolean;
  lookup: DnsLookup;
  fetch: (url: string, userAgent: string) => Promise<{ status: number }>;
  budget?: { now: () => number; deadlineMs: number | null };
}): Promise<ProbeResult[]> {
  if (!input.enabled) return AI_PROBE_TOKENS.map((token) => ({ token, outcome: "unknown", status: null }));
  const results: ProbeResult[] = [];
  for (const token of AI_PROBE_TOKENS) {
    if (input.budget?.deadlineMs !== null && input.budget?.deadlineMs !== undefined && input.budget.now() >= input.budget.deadlineMs) {
      results.push({ token, outcome: "unknown", status: null });
      continue;
    }
    const decision = await assessUrl(input.url, input.lookup);
    if (!decision.ok) {
      results.push({ token, outcome: "error", status: null });
      continue;
    }
    try {
      const response = await input.fetch(input.url, token);
      results.push({ token, outcome: classifyProbeStatus(response.status), status: response.status });
    } catch {
      results.push({ token, outcome: "error", status: null });
    }
  }
  return results;
}
