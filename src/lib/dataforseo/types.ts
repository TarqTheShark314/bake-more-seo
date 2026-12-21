export type KeywordMetricRow = {
  keyword: string;
  searchVolume: number | null;
  keywordDifficulty: number | null;
  cpc: number | null;
  competitionLevel: string | null;
  intent: string | null;
};

export type RankedKeywordRow = KeywordMetricRow & {
  position: number | null;
  url: string | null;
  etv: number | null;
  resultType: string | null;
};

export type IntersectionRow = {
  keyword: string;
  searchVolume: number | null;
  keywordDifficulty: number | null;
  cpc: number | null;
  competitionLevel: string | null;
  intent: string | null;
  target1Position: number | null;
  target1Url: string | null;
  target1Etv: number | null;
  target2Position: number | null;
  target2Url: string | null;
  target2Etv: number | null;
};

export type TrafficRow = {
  target: string;
  organicEtv: number | null;
  organicCount: number | null;
  paidEtv: number | null;
  paidCount: number | null;
};

/** A domain that shares organic rankings with the target. intersections is the shared-keyword count. */
export type CompetitorDomainRow = {
  domain: string;
  intersections: number | null;
  avgPosition: number | null;
  organicEtv: number | null;
};

export type DomainOverviewRow = {
  target: string;
  organicEtv: number | null;
  organicCount: number | null;
  organicPos1: number | null;
  organicPos2_3: number | null;
  organicPos4_10: number | null;
  organicPos11_20: number | null;
  paidEtv: number | null;
  paidCount: number | null;
  /** DataForSEO organic.estimated_paid_traffic_cost when the stored payload has it. */
  organicEstimatedCost: number | null;
};

export type DomainHistoryRow = {
  year: number;
  month: number;
  organicEtv: number | null;
  organicCount: number | null;
};

export type RelevantPageRow = {
  url: string;
  organicEtv: number | null;
  organicCount: number | null;
  organicPos1: number | null;
};

export type BacklinkSummaryRow = {
  target: string;
  rank: number | null;
  backlinks: number | null;
  referringDomains: number | null;
  referringMainDomains: number | null;
  referringPages: number | null;
  referringDomainsNofollow: number | null;
  referringIps: number | null;
  nofollowBacklinks: number | null;
  brokenBacklinks: number | null;
  backlinksSpamScore: number | null;
  targetSpamScore: number | null;
  firstSeen: string | null;
};

export type ReferringDomainRow = {
  domain: string;
  rank: number | null;
  backlinks: number | null;
  referringPages: number | null;
  backlinksSpamScore: number | null;
  brokenBacklinks: number | null;
  firstSeen: string | null;
};

export type BacklinkHistoryPoint = {
  date: string;
  newBacklinks: number | null;
  lostBacklinks: number | null;
  newReferringDomains: number | null;
  lostReferringDomains: number | null;
};

export type SpamScoreRow = {
  target: string;
  spamScore: number | null;
};

export type BacklinkGapRow = {
  domain: string;
  competitor: string;
  rank: number | null;
  backlinks: number | null;
};

export type BacklinkRow = {
  domainFrom: string;
  urlFrom: string;
  urlTo: string | null;
  anchor: string | null;
  dofollow: boolean | null;
  domainFromRank: number | null;
  pageFromRank: number | null;
  itemType: string | null;
  firstSeen: string | null;
};

export type ContentOrganicRow = {
  rank: number;
  url: string;
  title: string | null;
  description: string | null;
};

export type ResultMeta = {
  totalCount: number | null;
  itemsCount: number | null;
  target1?: string;
  target2?: string;
  intersections?: boolean;
  organicEtv?: number | null;
  organicCount?: number | null;
  paa?: string[];
};

export type Normalized<T> = {
  rows: T[];
  meta: ResultMeta;
};

export class VendorError extends Error {
  readonly statusCode: number | null;
  /** True when the request was handed to the provider before this process stopped waiting. */
  readonly sent: boolean;
  /** True when an HTTP response arrived but its cost could not be read. */
  readonly received: boolean;
  constructor(message: string, statusCode: number | null = null, sent = false, received = false) {
    super(message);
    this.name = "VendorError";
    this.statusCode = statusCode;
    this.sent = sent;
    this.received = received;
  }
}
