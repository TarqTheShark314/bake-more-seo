/**
 * DataForSEO LLM Mentions, documented 2026-11-23, accepts `chat_gpt` and `google` only.
 * Omitting `platform` returns those two. Perplexity, Gemini, Claude, and Grok are
 * LLM Responses engines. They are not mention-index platforms, so a count is not sent
 * and is not stored as zero.
 */
export type MentionIndexSupport = "supported" | "unsupported";

export type MentionIndexPlatform = {
  platform: string;
  label: string;
  support: MentionIndexSupport;
  /** Already requested by the monthly AEO check. Extra calls skip these. */
  inMonthlyCheck: boolean;
  reason: string | null;
};

export const MENTION_INDEX_CATALOG: readonly MentionIndexPlatform[] = [
  {
    platform: "chat_gpt",
    label: "ChatGPT",
    support: "supported",
    inMonthlyCheck: true,
    reason: null,
  },
  {
    platform: "google",
    label: "Google AI Overviews",
    support: "supported",
    inMonthlyCheck: true,
    reason: null,
  },
  {
    platform: "perplexity",
    label: "Perplexity",
    support: "unsupported",
    inMonthlyCheck: false,
    reason: "DataForSEO LLM Mentions documents chat_gpt and google only. Perplexity is an LLM Responses engine, not a mention-index platform.",
  },
  {
    platform: "gemini",
    label: "Gemini",
    support: "unsupported",
    inMonthlyCheck: false,
    reason: "DataForSEO LLM Mentions documents chat_gpt and google only. Gemini is an LLM Responses engine, not a mention-index platform.",
  },
  {
    platform: "claude",
    label: "Claude",
    support: "unsupported",
    inMonthlyCheck: false,
    reason: "DataForSEO LLM Mentions documents chat_gpt and google only. Claude is an LLM Responses engine, not a mention-index platform.",
  },
  {
    platform: "grok",
    label: "Grok",
    support: "unsupported",
    inMonthlyCheck: false,
    reason: "DataForSEO LLM Mentions does not list Grok. No mention-index request is sent.",
  },
];

/** Platforms the mention index can query beyond the two the monthly check already sends. */
export function extraMentionPlatforms(catalog: readonly MentionIndexPlatform[] = MENTION_INDEX_CATALOG): MentionIndexPlatform[] {
  return catalog.filter((row) => row.support === "supported" && !row.inMonthlyCheck);
}

export type PlatformCount = { platform: string; state: "known"; mentions: number } | { platform: string; state: "unknown"; reason: string };

/** Counts only platform keys the payload actually contains. A missing key is unknown. */
export function platformCounts(platforms: unknown, wanted: readonly string[]): PlatformCount[] {
  const found = new Map<string, number>();
  if (Array.isArray(platforms)) {
    for (const entry of platforms) {
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
      const record = entry as Record<string, unknown>;
      if (typeof record.key !== "string") continue;
      if (typeof record.mentions === "number" && Number.isFinite(record.mentions)) found.set(record.key, record.mentions);
    }
  }
  return wanted.map((platform) => {
    const mentions = found.get(platform);
    if (mentions === undefined) {
      return { platform, state: "unknown", reason: `The response had no mentions value for ${platform}.` };
    }
    return { platform, state: "known", mentions };
  });
}
