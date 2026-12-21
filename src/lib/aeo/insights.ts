import { answerCitations } from "@/lib/aeo/citations";
import { mentionsBrand } from "@/lib/aeo/text";
import { citationHost } from "@/lib/aeo/text";
import type { AeoEngine, AeoResultLike, MentionSnapshotLike } from "@/lib/aeo/types";

export type Measured<T> =
  | { state: "known"; value: T }
  | { state: "unknown"; reason: string }
  | { state: "partial"; value: T; reason: string };

type AnswerRow = AeoResultLike & { intent?: string | null };

const STOP = new Set([
  "about", "after", "also", "and", "are", "because", "been", "before", "being", "between", "both", "but", "can", "does", "each", "for", "from", "have", "into", "its", "more", "most", "not", "only", "other", "over", "some", "such", "than", "that", "the", "their", "them", "then", "there", "these", "they", "this", "those", "through", "under", "was", "were", "what", "when", "where", "which", "while", "with", "would", "your",
]);

const POSITIVE = new Set(["best", "clear", "excellent", "good", "great", "helpful", "leading", "recommended", "reliable", "strong", "trusted", "useful"]);
const NEGATIVE = new Set(["avoid", "bad", "confusing", "disappointing", "failed", "poor", "problem", "risky", "scam", "unreliable", "weak", "worst"]);

function measuredRows(rows: AnswerRow[]): AnswerRow[] {
  return rows.filter((row) => row.origin !== "error");
}

export function mentionTrends(
  checks: Array<{ checkedAt: string; status: string; snapshots: MentionSnapshotLike[] }>,
): Measured<Array<{ checkedAt: string; engine: AeoEngine | string; state: "known" | "unknown"; mentionCount: number | null; reason: string | null }>> {
  if (checks.length === 0) {
    return { state: "unknown", reason: "No AEO checks are stored, so mention trend is not zero." };
  }
  const points: Array<{ checkedAt: string; engine: string; state: "known" | "unknown"; mentionCount: number | null; reason: string | null }> = [];
  for (const check of checks) {
    if (check.status !== "completed" || check.snapshots.length === 0) {
      points.push({
        checkedAt: check.checkedAt,
        engine: "all",
        state: "unknown",
        mentionCount: null,
        reason: check.status !== "completed" ? "This check did not finish." : "This check stored no mention snapshots.",
      });
      continue;
    }
    for (const snapshot of check.snapshots) {
      if (snapshot.origin === "unchecked") {
        points.push({
          checkedAt: check.checkedAt,
          engine: snapshot.engine,
          state: "unknown",
          mentionCount: null,
          reason: "This engine was not measured. The stored count is not used.",
        });
      } else {
        points.push({
          checkedAt: check.checkedAt,
          engine: snapshot.engine,
          state: "known",
          mentionCount: snapshot.mentionCount,
          reason: null,
        });
      }
    }
  }
  const known = points.filter((point) => point.state === "known").length;
  if (known === 0) return { state: "unknown", reason: "Every stored check is unfinished or unchecked. Mention trend is not zero." };
  if (known < points.length) return { state: "partial", value: points, reason: "Some checks were not measured and are left unknown." };
  return { state: "known", value: points };
}

export function shareOfVoice(
  primaryDomain: string,
  snapshot: MentionSnapshotLike | null,
): Measured<Array<{ domain: string; role: "primary" | "competitor"; sharePct: number }>> {
  if (!snapshot || snapshot.origin === "unchecked") {
    return { state: "unknown", reason: "Share of voice needs a measured mention snapshot. An unchecked engine is not 0%." };
  }
  const rows = [{ domain: primaryDomain, count: snapshot.mentionCount }, ...snapshot.competitors.map((row) => ({ domain: row.domain, count: row.mentionCount }))];
  const total = rows.reduce((sum, row) => sum + row.count, 0);
  if (total <= 0) {
    return { state: "unknown", reason: "The measured mention total is 0, so share of voice is undefined rather than 0% for every domain." };
  }
  return {
    state: "known",
    value: rows.map((row, index) => ({
      domain: row.domain,
      role: index === 0 ? "primary" : "competitor",
      sharePct: (100 * row.count) / total,
    })),
  };
}

export function narrativeDrivers(rows: AnswerRow[]): Measured<Array<{ token: string; count: number }>> {
  const counts = new Map<string, number>();
  let used = 0;
  for (const row of measuredRows(rows)) {
    const text = row.excerpt?.trim() ?? "";
    if (text.length < 20) continue;
    used += 1;
    const seen = new Set<string>();
    for (const token of text.toLowerCase().split(/[^a-z0-9]+/)) {
      if (token.length < 4 || STOP.has(token) || seen.has(token)) continue;
      seen.add(token);
      counts.set(token, (counts.get(token) ?? 0) + 1);
    }
  }
  if (used === 0) return { state: "unknown", reason: "No stored answer text was long enough to read drivers from. This is not zero drivers." };
  const value = [...counts.entries()]
    .filter(([, count]) => count > 0)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 8)
    .map(([token, count]) => ({ token, count }));
  if (value.length === 0) return { state: "unknown", reason: "The stored answers had no usable words." };
  return { state: "known", value };
}

export function rawAnswers(rows: AnswerRow[]): Array<{ prompt: string; engine: string; state: "answer" | "error" | "empty"; text: string }> {
  return rows.map((row) => {
    if (row.origin === "error") {
      return { prompt: row.prompt, engine: row.engine, state: "error", text: row.excerpt?.trim() || "The engine returned an error and no answer text." };
    }
    const text = row.excerpt?.trim() ?? "";
    if (!text) return { prompt: row.prompt, engine: row.engine, state: "empty", text: "No answer text was stored." };
    return { prompt: row.prompt, engine: row.engine, state: "answer", text };
  });
}

export function citedDomains(rows: AnswerRow[], primaryDomain: string): Measured<Array<{ domain: string; citations: number; client: boolean }>> {
  const measured = measuredRows(rows);
  if (measured.length === 0) return { state: "unknown", reason: "No measured answers are stored, so cited domains are not zero." };
  const counts = new Map<string, number>();
  for (const row of measured) {
    // Each answer counts once per source domain, for every source it cited.
    const hosts = new Set(answerCitations(row).map((url) => citationHost(url)).filter(Boolean));
    for (const host of hosts) counts.set(host, (counts.get(host) ?? 0) + 1);
  }
  const primary = citationHost(primaryDomain);
  const value = [...counts.entries()]
    .map(([domain, citations]) => ({ domain, citations, client: domain === primary }))
    .sort((a, b) => b.citations - a.citations || a.domain.localeCompare(b.domain));
  return { state: "known", value };
}

export function clientCitedPages(rows: AnswerRow[], primaryDomain: string): Measured<Array<{ url: string; citations: number }>> {
  const domains = citedDomains(rows, primaryDomain);
  if (domains.state === "unknown") return domains;
  const primary = citationHost(primaryDomain);
  const counts = new Map<string, number>();
  for (const row of measuredRows(rows)) {
    for (const url of answerCitations(row)) {
      if (citationHost(url) !== primary) continue;
      counts.set(url, (counts.get(url) ?? 0) + 1);
    }
  }
  return {
    state: "known",
    value: [...counts.entries()].map(([url, citations]) => ({ url, citations })).sort((a, b) => b.citations - a.citations || a.url.localeCompare(b.url)),
  };
}

export function promptGaps(rows: AnswerRow[]): Measured<Array<{ prompt: string; competitors: string[] }>> {
  const byPrompt = new Map<string, AnswerRow[]>();
  for (const row of rows) {
    const bucket = byPrompt.get(row.prompt) ?? [];
    bucket.push(row);
    byPrompt.set(row.prompt, bucket);
  }
  if (byPrompt.size === 0) return { state: "unknown", reason: "No prompts were checked." };
  const gaps: Array<{ prompt: string; competitors: string[] }> = [];
  let unknown = 0;
  for (const [prompt, group] of byPrompt) {
    const measured = measuredRows(group);
    if (measured.length === 0) {
      unknown += 1;
      continue;
    }
    if (measured.some((row) => row.mentioned)) continue;
    const competitors = [...new Set(measured.flatMap((row) => row.competitorsNamed))].sort();
    if (competitors.length === 0) continue;
    gaps.push({ prompt, competitors });
  }
  if (unknown === byPrompt.size) return { state: "unknown", reason: "Every prompt failed or was unchecked, so gaps were not scored as missing." };
  if (unknown > 0) return { state: "partial", value: gaps, reason: `${unknown} prompt${unknown === 1 ? "" : "s"} had no measured answer and ${unknown === 1 ? "is" : "are"} not listed as a gap.` };
  return { state: "known", value: gaps };
}

export function sourceOpportunities(rows: AnswerRow[], primaryDomain: string, competitors: readonly string[]): Measured<Array<{ domain: string; citations: number }>> {
  const cited = citedDomains(rows, primaryDomain);
  if (cited.state === "unknown") return cited;
  const skip = new Set([citationHost(primaryDomain), ...competitors.map((domain) => citationHost(domain))].filter(Boolean));
  return { state: "known", value: cited.value.filter((row) => !skip.has(row.domain) && !row.client).map(({ domain, citations }) => ({ domain, citations })) };
}

export function questionsReport(rows: AnswerRow[]): Measured<Array<{ intent: string; prompts: number; measured: number; mentionRatePct: number | null; questions: string[] }>> {
  if (rows.length === 0) return { state: "unknown", reason: "No prompts are stored for an intent report." };
  const groups = new Map<string, AnswerRow[]>();
  for (const row of rows) {
    const intent = row.intent?.trim() || "unset";
    const bucket = groups.get(intent) ?? [];
    bucket.push(row);
    groups.set(intent, bucket);
  }
  const value = [...groups.entries()].map(([intent, group]) => {
    const prompts = new Set(group.map((row) => row.prompt));
    const measured = measuredRows(group);
    const questions = [...prompts].filter((prompt) => isQuestion(prompt)).sort();
    const mentionRatePct = measured.length === 0 ? null : (100 * measured.filter((row) => row.mentioned).length) / measured.length;
    return { intent, prompts: prompts.size, measured: measured.length, mentionRatePct, questions };
  });
  return { state: "known", value };
}

export function answerSentiment(row: Pick<AnswerRow, "excerpt" | "origin">): {
  state: "positive" | "negative" | "mixed" | "unknown";
  reason: string;
} {
  if (row.origin === "error") return { state: "unknown", reason: "The engine errored, so sentiment was not scored." };
  const text = row.excerpt?.trim() ?? "";
  if (text.length < 20) return { state: "unknown", reason: "The stored answer is too short to score. This is not neutral." };
  const tokens = text.toLowerCase().split(/[^a-z0-9]+/);
  const positive = tokens.filter((token) => POSITIVE.has(token)).length;
  const negative = tokens.filter((token) => NEGATIVE.has(token)).length;
  if (positive > 0 && negative > 0) return { state: "mixed", reason: `${positive} positive and ${negative} negative words.` };
  if (positive > 0) return { state: "positive", reason: `${positive} positive word${positive === 1 ? "" : "s"}.` };
  if (negative > 0) return { state: "negative", reason: `${negative} negative word${negative === 1 ? "" : "s"}.` };
  return { state: "unknown", reason: "No sentiment words were found. This is not a neutral score." };
}

export function localPromptIdeas(seeds: readonly string[], domain = ""): Measured<string[]> {
  // "how to choose <brand>" is not a buyer question, so brand seeds are skipped.
  const cleaned = [...new Set(seeds.map((seed) => seed.trim()).filter((seed) => seed && !(domain && mentionsBrand(seed, domain))))].slice(0, 5);
  if (cleaned.length === 0) {
    return { state: "unknown", reason: "No seed keywords are saved. Prompt ideas were not taken from the domain name." };
  }
  return {
    state: "known",
    value: cleaned.flatMap((seed) => [`what is ${seed}`, `how to choose ${seed}`]),
  };
}

function isQuestion(prompt: string): boolean {
  const text = prompt.trim().toLowerCase();
  return text.endsWith("?") || /^(who|what|when|where|why|how|which)\b/.test(text);
}

export type AeoInsightView = {
  trends: ReturnType<typeof mentionTrends>;
  shares: Array<{ engine: string; share: ReturnType<typeof shareOfVoice> }>;
  drivers: ReturnType<typeof narrativeDrivers>;
  answers: ReturnType<typeof rawAnswers>;
  cited: ReturnType<typeof citedDomains>;
  pages: ReturnType<typeof clientCitedPages>;
  gaps: ReturnType<typeof promptGaps>;
  sources: ReturnType<typeof sourceOpportunities>;
  questions: ReturnType<typeof questionsReport>;
  ideas: ReturnType<typeof localPromptIdeas>;
  sentiment: Array<{ prompt: string; engine: string; state: string; reason: string }>;
};

export function buildAeoInsights(input: {
  primaryDomain: string;
  competitors: readonly string[];
  seeds: readonly string[];
  checks: Array<{ checkedAt: string; status: string; snapshots: MentionSnapshotLike[] }>;
  results: AnswerRow[];
  engines: readonly string[];
}): AeoInsightView {
  const latest = input.checks[0];
  return {
    trends: mentionTrends([...input.checks].reverse()),
    shares: input.engines.map((engine) => ({
      engine,
      share: shareOfVoice(input.primaryDomain, latest?.snapshots.find((row) => row.engine === engine) ?? null),
    })),
    drivers: narrativeDrivers(input.results),
    answers: rawAnswers(input.results),
    cited: citedDomains(input.results, input.primaryDomain),
    pages: clientCitedPages(input.results, input.primaryDomain),
    gaps: promptGaps(input.results),
    sources: sourceOpportunities(input.results, input.primaryDomain, input.competitors),
    questions: questionsReport(input.results),
    ideas: localPromptIdeas(input.seeds, input.primaryDomain),
    sentiment: input.results.map((row) => ({ prompt: row.prompt, engine: row.engine, ...answerSentiment(row) })),
  };
}
