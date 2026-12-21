import type { SpamScoreRow } from "@/lib/dataforseo/types";
import type { DisavowDecision, DisavowDecisionName } from "@/lib/store/types";

/** DataForSEO spam score is 0–100. 30 and above is the review line. */
export const TOXIC_SPAM_SCORE = 30;

export type ReviewRow = {
  domain: string;
  spamScore: number | null;
  decision: DisavowDecisionName;
  toxic: boolean;
};

export function toxicReview(input: {
  spamRows: SpamScoreRow[];
  referring: Array<{ domain: string; spamScore: number | null }>;
  decisions: DisavowDecision[];
}): { rows: ReviewRow[]; scoresStored: boolean } {
  const fromSpam = input.spamRows.filter((row) => row.spamScore !== null);
  const fromReferring = input.referring
    .filter((row) => row.spamScore !== null)
    .map((row) => ({ target: row.domain, spamScore: row.spamScore }));
  const scores = fromSpam.length > 0 ? fromSpam : fromReferring;
  const rows = reviewRows(scores, input.decisions).filter((row) => row.toxic || row.decision === "disavow");
  return { rows, scoresStored: scores.length > 0 };
}

export function reviewRows(scores: SpamScoreRow[], decisions: DisavowDecision[]): ReviewRow[] {
  const saved = new Map(decisions.map((row) => [row.domainFrom, row]));
  return scores
    .map((score) => {
      const decision = saved.get(score.target)?.decision ?? "review";
      const toxic = score.spamScore !== null && score.spamScore >= TOXIC_SPAM_SCORE;
      return { domain: score.target, spamScore: score.spamScore, decision, toxic };
    })
    .sort((a, b) => (b.spamScore ?? -1) - (a.spamScore ?? -1) || a.domain.localeCompare(b.domain));
}

export function disavowFile(domain: string, rows: ReviewRow[]): string {
  const marked = rows.filter((row) => row.decision === "disavow").map((row) => `domain:${row.domain}`);
  const lines = [`# Disavow file for ${domain}`, ...marked];
  if (marked.length === 0) lines.push("# No domains are marked disavow.");
  return `${lines.join("\n")}\n`;
}
