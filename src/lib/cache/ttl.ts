/** Cache TTLs from the Phase A design spec. */
export const DAY_MS = 24 * 60 * 60 * 1000;

export const LABS_ENDPOINTS = [
  "labs.keyword_overview",
  "labs.keyword_ideas",
  "labs.ranked_keywords",
  "labs.domain_intersection",
  "labs.bulk_traffic_estimation",
  "labs.domain_rank_overview",
  "labs.historical_rank_overview",
  "labs.relevant_pages",
  "labs.competitors_domain",
] as const;

export type LabsEndpointId = (typeof LABS_ENDPOINTS)[number];

export const BACKLINK_ENDPOINTS = [
  "backlinks.summary",
  "backlinks.referring_domains",
  "backlinks.backlinks",
  "backlinks.timeseries_new_lost",
  "backlinks.bulk_spam_score",
  "backlinks.domain_intersection",
] as const;

export type BacklinksEndpointId = (typeof BACKLINK_ENDPOINTS)[number];

export const ENDPOINTS = [
  ...LABS_ENDPOINTS,
  "serp.content_top10",
  "content.analysis_search",
  "business.my_business_info",
  "business.listings",
  "serp.local_finder",
  "pagespeed.origin",
  "serp.rank_queue",
  ...BACKLINK_ENDPOINTS,
] as const;

export type EndpointId = (typeof ENDPOINTS)[number];

/** Labs cache endpoints plus SERP and AEO ledger ids. Those checks are not cached in api_cache. */
export type SpendEndpoint =
  | EndpointId
  | "serp.google_organic"
  | "aeo.llm_responses"
  | "aeo.llm_mentions"
  | "aeo.grok"
  | "aeo.prompt_aio"
  | "aeo.ai_mode"
  | "aeo.ai_keyword_volume"
  | "aeo.visibility"
  | "aeo.mention_index"
  | "aeo.prompt_research"
  | "content.llm";

/**
 * v1 defaults:
 * - keyword metrics (volume / KD / ideas): 30 days
 * - domain organic snapshots: 14 days
 * - competitor comparison snapshots: 14 days (within the spec's 7–14 day window)
 * - traffic estimates: 14 days
 * - backlink snapshots: 14 days
 */
export const CACHE_TTL_MS: Record<EndpointId, number> = {
  "labs.keyword_overview": 30 * DAY_MS,
  "labs.keyword_ideas": 30 * DAY_MS,
  "labs.ranked_keywords": 14 * DAY_MS,
  "labs.domain_intersection": 14 * DAY_MS,
  "labs.bulk_traffic_estimation": 14 * DAY_MS,
  "labs.domain_rank_overview": 14 * DAY_MS,
  "labs.historical_rank_overview": 14 * DAY_MS,
  "labs.relevant_pages": 14 * DAY_MS,
  "labs.competitors_domain": 14 * DAY_MS,
  "serp.content_top10": 7 * DAY_MS,
  "content.analysis_search": 7 * DAY_MS,
  "business.my_business_info": 14 * DAY_MS,
  "business.listings": 14 * DAY_MS,
  "serp.local_finder": 7 * DAY_MS,
  "pagespeed.origin": 14 * DAY_MS,
  "serp.rank_queue": 8 * DAY_MS,
  "backlinks.summary": 14 * DAY_MS,
  "backlinks.referring_domains": 14 * DAY_MS,
  "backlinks.backlinks": 14 * DAY_MS,
  "backlinks.timeseries_new_lost": 14 * DAY_MS,
  "backlinks.bulk_spam_score": 14 * DAY_MS,
  "backlinks.domain_intersection": 14 * DAY_MS,
};

export function expiresAt(fetchedAt: Date, ttlMs: number): Date {
  return new Date(fetchedAt.getTime() + ttlMs);
}

export function isFresh(entry: { expiresAt: Date }, now: Date): boolean {
  return entry.expiresAt.getTime() > now.getTime();
}

export function utcMonthStart(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1, 0, 0, 0, 0));
}

function etParts(now: Date, options: Intl.DateTimeFormatOptions): number[] {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hourCycle: "h23", ...options }).formatToParts(now);
  const read = (type: string) => Number(parts.find((part) => part.type === type)?.value);
  return [read("year"), read("month"), read("day"), read("hour"), read("minute"), read("second")];
}

/** `YYYY-MM` for the America/New_York calendar month. */
export function etMonthPeriod(now: Date): string {
  const [year, month] = etParts(now, { year: "numeric", month: "2-digit" });
  return `${year}-${String(month).padStart(2, "0")}`;
}

/** UTC instant of midnight at the start of the America/New_York month. */
export function etMonthStart(now: Date): Date {
  const [year, month] = etParts(now, { year: "numeric", month: "2-digit" });
  const midnightUtc = new Date(Date.UTC(year, month - 1, 1, 0, 0, 0));
  const [asYear, asMonth, asDay, hour, minute, second] = etParts(midnightUtc, {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  const offset = Date.UTC(asYear, asMonth - 1, asDay, hour, minute, second) - midnightUtc.getTime();
  return new Date(midnightUtc.getTime() - offset);
}

export function endpointLabel(endpoint: SpendEndpoint): string {
  switch (endpoint) {
    case "labs.keyword_overview":
      return "Keyword lookup";
    case "labs.keyword_ideas":
      return "Keyword ideas";
    case "labs.ranked_keywords":
      return "Ranked keywords";
    case "labs.domain_intersection":
      return "Competitor overlap / gap";
    case "labs.bulk_traffic_estimation":
      return "Traffic estimate";
    case "labs.domain_rank_overview":
      return "Domain overview";
    case "labs.historical_rank_overview":
      return "Domain history";
    case "labs.relevant_pages":
      return "Top pages";
    case "labs.competitors_domain":
      return "Competitor discovery";
    case "serp.content_top10":
      return "Content SERP";
    case "content.analysis_search":
      return "Brand mentions";
    case "business.my_business_info":
      return "Google Business Profile";
    case "business.listings":
      return "Citations";
    case "serp.local_finder":
      return "Map pack";
    case "pagespeed.origin":
      return "PageSpeed";
    case "serp.rank_queue":
      return "Rank queue";
    case "backlinks.summary":
      return "Backlink summary";
    case "backlinks.referring_domains":
      return "Referring domains";
    case "backlinks.backlinks":
      return "Linking pages";
    case "backlinks.timeseries_new_lost":
      return "New and lost links";
    case "backlinks.bulk_spam_score":
      return "Spam score";
    case "backlinks.domain_intersection":
      return "Backlink gap";
    case "serp.google_organic":
      return "Rank check";
    case "aeo.llm_responses":
      return "AEO responses";
    case "aeo.llm_mentions":
      return "AEO mentions";
    case "aeo.grok":
      return "Grok gateway";
    case "aeo.prompt_aio":
      return "AEO prompt AI Overview";
    case "aeo.ai_mode":
      return "AI Mode";
    case "aeo.ai_keyword_volume":
      return "AI keyword volume";
    case "aeo.visibility":
      return "AI Visibility";
    case "aeo.mention_index":
      return "Mention index";
    case "aeo.prompt_research":
      return "Prompt research";
    case "content.llm":
      return "Content LLM";
  }
}
