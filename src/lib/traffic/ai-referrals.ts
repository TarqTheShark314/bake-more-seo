import { gscMissingOauth } from "@/lib/gsc/oauth";

/** Hosts treated as AI referral sources. Matching is on the hostname, not a substring of a path. */
export const AI_REFERRAL_HOSTS = [
  "chatgpt.com",
  "chat.openai.com",
  "perplexity.ai",
  "gemini.google.com",
  "claude.ai",
  "copilot.microsoft.com",
  "bard.google.com",
  "you.com",
  "phind.com",
  "meta.ai",
] as const;

export type AiReferralStatus = {
  state: "not_connected";
  reason: string;
};

/**
 * The existing Google OAuth flow requests webmasters.readonly only.
 * That token cannot read GA4, so this stays not connected and sends no Analytics request.
 */
export function aiReferralStatus(env: Record<string, string | undefined>): AiReferralStatus {
  const missing = gscMissingOauth(env);
  if (missing.length > 0) {
    return {
      state: "not_connected",
      reason: `Google OAuth is not configured (${missing.join(", ")}), so AI referral traffic is not connected. No Analytics request was sent.`,
    };
  }
  return {
    state: "not_connected",
    reason: "Search Console can use the saved Google OAuth client, but that flow only requests webmasters.readonly. The token cannot read GA4. AI referral traffic is not connected. No Analytics request was sent.",
  };
}

export function referralHost(source: string): string {
  const trimmed = source.trim().toLowerCase();
  if (!trimmed) return "";
  try {
    const withScheme = /^https?:\/\//.test(trimmed) ? trimmed : `https://${trimmed}`;
    return new URL(withScheme).hostname.replace(/^www\./, "");
  } catch {
    return trimmed.replace(/^www\./, "").split("/")[0] ?? "";
  }
}

export function isAiReferral(source: string): boolean {
  const host = referralHost(source);
  return AI_REFERRAL_HOSTS.some((candidate) => host === candidate || host.endsWith(`.${candidate}`));
}

export type ReferralRow = { source: string; sessions: number | null };

export type AiReferralReport =
  | { state: "unknown"; reason: string; rows: [] }
  | { state: "known" | "partial"; sessions: number | null; rows: Array<{ source: string; sessions: number | null; ai: boolean }> };

/** Classifies a GA4 source report. A missing session count is not added as zero. */
export function summarizeAiReferrals(rows: readonly ReferralRow[] | null): AiReferralReport {
  if (rows === null) {
    return { state: "unknown", reason: "GA4 is not connected, so AI referral sessions are unknown.", rows: [] };
  }
  const mapped = rows.map((row) => ({ source: row.source, sessions: row.sessions, ai: isAiReferral(row.source) }));
  const ai = mapped.filter((row) => row.ai);
  if (ai.length === 0) return { state: "known", sessions: 0, rows: mapped };
  if (ai.some((row) => row.sessions === null)) {
    return { state: "partial", sessions: null, rows: mapped };
  }
  return { state: "known", sessions: ai.reduce((sum, row) => sum + (row.sessions ?? 0), 0), rows: mapped };
}
