export type AiSearchCheck = {
  id: string;
  label: string;
  state: "pass" | "fail" | "unknown";
  reason: string;
};

export type AiSearchScore =
  | { state: "unknown"; reason: string; checks: AiSearchCheck[] }
  | { state: "known" | "partial"; score: number; checks: AiSearchCheck[] };

const QUESTION = /^(who|what|when|where|why|how|which)\b/i;

function words(text: string): string[] {
  return text.trim().split(/\s+/).filter(Boolean);
}

function occurrences(text: string, term: string): number {
  const needle = term.trim();
  if (!needle) return 0;
  const escaped = needle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return [...text.matchAll(new RegExp(`\\b${escaped}\\b`, "gi"))].length;
}

/**
 * Local AI-search checks for a draft. An empty draft is unknown, not a score of 0.
 * Checks that need a keyword stay unknown when no keyword is saved.
 */
export function scoreAiSearch(input: { title: string; body: string; keyword: string | null }): AiSearchScore {
  const body = input.body.trim();
  const keyword = input.keyword?.trim() ?? "";
  if (!body) {
    return { state: "unknown", reason: "The draft is empty, so AI-search score is unknown.", checks: [] };
  }
  const lines = body.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const opening = words(body).slice(0, 40).join(" ");
  const checks: AiSearchCheck[] = [];
  checks.push({
    id: "answer_first",
    label: "Answer in the opening",
    state: opening.includes(".") || (keyword && occurrences(opening, keyword) > 0) ? "pass" : "fail",
    reason: "The first 40 words should contain a sentence or the target keyword.",
  });
  const questionLine = lines.some((line) => QUESTION.test(line.replace(/^#+\s*/, "")) || line.endsWith("?"));
  checks.push({
    id: "question_heading",
    label: "Question heading",
    state: questionLine ? "pass" : "fail",
    reason: "A question heading gives an AI answer a section to cite.",
  });
  const listLine = lines.some((line) => /^([-*]|\d+\.)\s+\S/.test(line));
  checks.push({
    id: "list",
    label: "List",
    state: listLine ? "pass" : "fail",
    reason: "A list is easier for an answer engine to extract.",
  });
  if (!keyword) {
    checks.push({
      id: "keyword",
      label: "Keyword in the title and opening",
      state: "unknown",
      reason: "No target keyword was saved, so this check was not scored.",
    });
  } else {
    const inTitle = occurrences(input.title, keyword) > 0;
    const inOpening = occurrences(words(body).slice(0, 100).join(" "), keyword) > 0;
    const draftWords = Math.max(1, words(body).length);
    const stuffed = (occurrences(body, keyword) * Math.max(1, words(keyword).length)) / draftWords > 0.03;
    checks.push({
      id: "keyword",
      label: "Keyword in the title and opening",
      state: inTitle && inOpening ? "pass" : "fail",
      reason: inTitle && inOpening ? "The keyword is in the title and the opening." : "The keyword is missing from the title or the first 100 words.",
    });
    checks.push({
      id: "stuffing",
      label: "Keyword not stuffed",
      state: stuffed ? "fail" : "pass",
      reason: stuffed ? "The keyword is more than 3% of the draft." : "The keyword stays under 3% of the draft.",
    });
  }
  const passed = checks.filter((check) => check.state === "pass").length;
  const scored = checks.filter((check) => check.state !== "unknown").length;
  const unknown = checks.some((check) => check.state === "unknown");
  const score = scored === 0 ? 0 : Math.round((100 * passed) / scored);
  if (scored === 0) return { state: "unknown", reason: "No AI-search check could be scored.", checks };
  return { state: unknown ? "partial" : "known", score, checks };
}
