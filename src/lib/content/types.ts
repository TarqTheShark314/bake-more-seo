export type ContentOutlineItem = { h2: string; h3s: string[] };
export type ContentFaqItem = { question: string; answerAngle: string | null };

export type SkeletonBrief = {
  relatedKeywords: string[];
  wordCountTarget: number;
  fleschTarget: number;
  outline: ContentOutlineItem[];
  paa: string[];
  entities: string[];
  faq: ContentFaqItem[];
  titleTip: string;
  metaTip: string;
};

export type ContentRivalCard = {
  url: string;
  title: string | null;
  wordCount: number | null;
  flesch: number | null;
  fetchStatus: "ok" | "failed";
};

export type ContentBriefStatus = "complete" | "incomplete";
export type ContentIncompleteReason = "thin_sources" | "llm_failed" | "llm_failed_and_thin_sources";

export type ContentBriefJobStatus = "pending" | "done" | "error";

export type ContentBriefJobContext = {
  domain: string;
  businessSummary: string | null;
  seedKeywords: string[];
  competitors: string[];
  paa: string[];
  rivals: Array<{ url: string; title: string | null; h2: string[]; h3: string[] }>;
  cards: ContentRivalCard[];
  skeleton: SkeletonBrief;
};

export type ContentBriefJob = {
  id: string;
  projectId: string;
  status: ContentBriefJobStatus;
  keyword: string;
  locationCode: number;
  languageCode: string;
  serpNote: string | null;
  context: ContentBriefJobContext;
  briefId: string | null;
  error: string | null;
  createdAt: Date;
  updatedAt: Date;
};

export type ContentScoreChecks = {
  titlePresent: boolean;
  titleHasKeyword: boolean;
  titleLengthInRange: boolean;
  metaPresent: boolean;
  metaLengthInRange: boolean;
  metaHasKeyword: boolean;
};

export type ContentScoreBreakdown = {
  covered: string[];
  missing: string[];
  termCount: number;
  draftWords: number;
  draftFlesch: number | null;
  fleschPoints: number;
  lengthPoints: number;
  titlePoints: number;
  titleLength: number;
  metaLength: number;
  checks: ContentScoreChecks;
};

export type ContentBrief = {
  id: string;
  projectId: string;
  keyword: string;
  locationCode: number;
  languageCode: string;
  device: "desktop";
  status: ContentBriefStatus;
  incompleteReason: ContentIncompleteReason | null;
  wordCountTarget: number;
  fleschTarget: number;
  relatedKeywords: string[];
  outline: ContentOutlineItem[];
  paa: string[];
  entities: string[];
  faq: ContentFaqItem[];
  schemaSuggestion: "FAQPage" | "none";
  rivals: ContentRivalCard[];
  titleTip: string;
  metaTip: string;
  llmError: string | null;
  createdAt: Date;
};

export type ContentDraftScore = {
  id: string;
  projectId: string;
  briefId: string;
  title: string;
  metaDescription: string;
  draftText: string;
  draftChars: number;
  draftTruncated: boolean;
  overall: number;
  seoScore: number;
  readabilityScore: number;
  stuffing: boolean;
  stuffingTerm: string | null;
  breakdown: ContentScoreBreakdown;
  createdAt: Date;
};
