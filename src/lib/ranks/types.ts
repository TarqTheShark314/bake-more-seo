export type RankDevice = "desktop" | "mobile";

export type SerpHit = {
  /** DataForSEO rank_group, or rank_absolute when rank_group is absent. Null when neither is a position from 1 to 100. */
  rank: number | null;
  domain: string | null;
  url: string | null;
  /** Set when DataForSEO restored this organic row from Web mode (`checks` includes `from_web`). */
  fromWeb?: boolean;
};

export type SerpFeatures = {
  aio: boolean;
  snippet: boolean;
  localPack: boolean;
  paa: boolean;
  aioCitedUrl: string | null;
};

export type SerpOrganicTask = {
  keyword: string;
  location_code: number;
  language_code: string;
  device: RankDevice;
  depth: 10 | 100;
};

export type RankResultLike = {
  keyword: string;
  locationCode: number;
  device: RankDevice;
  domain: string;
  role: "primary" | "competitor";
  rank: number | null;
  url: string | null;
  /** Organic rows parsed from this keyword's SERP. Null when a saved row predates coverage. */
  organicCount: number | null;
  /** Top organic results from the same response. Empty on rows saved before this field. */
  serpTop?: SerpHit[];
  features: SerpFeatures;
};

export type RankCoverage = "unknown" | "partial" | "measured";

export type RankKpis = {
  visibilityPct: number | null;
  top3: number | null;
  top10: number | null;
  top20: number | null;
  tracked: number;
  measured: number;
  unknown: number;
  coverage: RankCoverage;
};

export type KeywordRankRow = {
  keyword: string;
  locationCode: number;
  device: RankDevice;
  rank: number | null;
  previousRank: number | null;
  delta: number | null;
  url: string | null;
  organicCount: number | null;
  serpTop?: SerpHit[];
  features: SerpFeatures;
};

export type ShareOfVoiceRow = {
  domain: string;
  role: "primary" | "competitor";
  visibilityPct: number | null;
  top10: number | null;
};

export type RankSnapshot = {
  kpis: RankKpis;
  rows: KeywordRankRow[];
  shareOfVoice: ShareOfVoiceRow[];
};

export type NormalizedSerp = {
  costUsd: number;
  features: SerpFeatures;
  taskId: string | null;
  organicCount: number;
  top: SerpHit[];
  placements: Array<{
    domain: string;
    role: "primary" | "competitor";
    rank: number | null;
    url: string | null;
  }>;
};
