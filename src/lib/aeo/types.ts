export const AEO_ENGINES = ["chatgpt", "perplexity", "gemini", "google_aio", "claude", "grok"] as const;
export type AeoEngine = (typeof AEO_ENGINES)[number];
export const LLM_RESPONSE_ENGINES = ["chatgpt", "perplexity", "gemini", "claude"] as const;
export type LlmResponseEngine = (typeof LLM_RESPONSE_ENGINES)[number];

export type MockAeoInput = {
  domain: string;
  prompt: string;
  engine: AeoEngine;
  monthStamp: string;
  competitors: string[];
};

export type AeoResultOrigin = "live" | "mock" | "rank_aio" | "error" | "unverified";

const RESULT_ORIGINS: readonly AeoResultOrigin[] = ["live", "mock", "rank_aio", "error", "unverified"];

/** Keep a stored origin. Unknown text stays mock so a bad row is not treated as live. */
export function readStoredResultOrigin(value: string): AeoResultOrigin {
  return RESULT_ORIGINS.includes(value as AeoResultOrigin) ? (value as AeoResultOrigin) : "mock";
}

export type AeoResultLike = {
  prompt: string;
  engine: AeoEngine;
  origin: AeoResultOrigin;
  mentioned: boolean;
  citedUrl: string | null;
  citedUrls?: string[];
  rankInAnswer: number | null;
  competitorsNamed: string[];
  excerpt: string | null;
};

export type AeoMockRow = Omit<AeoResultLike, "origin" | "prompt" | "engine"> & { origin: "mock" };

export type NormalizedAnswer = {
  costUsd: number;
  mentioned: boolean;
  citedUrl: string | null;
  citedUrls?: string[];
  rankInAnswer: number | null;
  competitorsNamed: string[];
  excerpt: string | null;
};

export type MentionCompetitor = { domain: string; mentionCount: number };
export type MentionSnapshotLike = {
  engine: AeoEngine;
  origin: "vendor" | "derived" | "unchecked" | "unknown";
  mentionCount: number;
  competitors: MentionCompetitor[];
};
export type ShareRow = { domain: string; role: "primary" | "competitor"; sharePct: number };
export type AeoKpis = {
  mentionRatePct: number | null;
  citationRatePct: number | null;
  enginesCovering: number | null;
  enginesMeasured: number;
  enginesUnknown: number;
  /** Checked engine results. Not-checked rows are excluded. */
  slots: number;
  uncheckedSlots: number;
};

export const AEO_READINESS_CODES = [
  "schema_org",
  "schema_faq",
  "schema_product",
  "schema_localbusiness",
  "robots_ai_bots",
  "llms_txt_missing",
  "answer_first_heading",
  "entity_inconsistency",
] as const;
export type ReadinessCode = (typeof AEO_READINESS_CODES)[number];
export type ReadinessRow = {
  code: ReadinessCode;
  pass: boolean;
  openCount: number;
  worstOpenSeverity: "high" | "medium" | "low" | null;
};

export type ReadinessIssue = {
  code: string;
  status: "open" | "resolved" | "ignored";
  severity: "high" | "medium" | "low";
};

export type RankAioCandidate = {
  keyword: string;
  device: "desktop" | "mobile";
  role: "primary" | "competitor";
  aio: boolean;
  aioCitedUrl: string | null;
};
export type RankAioSource = { keyword: string; citedUrl: string | null };
export type GoogleAioResult = {
  origin: "rank_aio";
  mentioned: boolean;
  citedUrl: string | null;
  rankInAnswer: number | null;
  competitorsNamed: string[];
  excerpt: null;
};
