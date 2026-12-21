import { collapseKeyword } from "@/lib/content/text";
import { rankGroupFilters, type PositionWindow } from "@/lib/research/position";

type MarketCodes = { locationCode: number; languageCode: string };

export const LIMITS = {
  overviewKeywords: { max: 20 },
  ideas: { default: 50, max: 100 },
  ranked: { default: 50, max: 200 },
  intersection: { default: 50, max: 200 },
  pages: { default: 20, max: 100 },
  backlinks: { default: 25, max: 100 },
} as const;

export function clampLimit(value: number, max: number, fallback: number): number {
  if (!Number.isInteger(value) || value < 1) return fallback;
  return Math.min(value, max);
}

export function keywordOverviewTask(input: { keywords: string[]; market: MarketCodes }) {
  return {
    keywords: [...input.keywords].sort(),
    location_code: input.market.locationCode,
    language_code: input.market.languageCode,
    include_serp_info: false,
    include_clickstream_data: false,
  };
}

export function keywordIdeasTask(input: { keywords: string[]; market: MarketCodes; limit: number }) {
  return {
    keywords: [...input.keywords].sort(),
    location_code: input.market.locationCode,
    language_code: input.market.languageCode,
    limit: clampLimit(input.limit, LIMITS.ideas.max, LIMITS.ideas.default),
    // Phrase-match. Broad match (false) plus a volume sort returns head terms
    // such as "beef" for the seed "grass fed beef". Docs: closely_variants true
    // is the phrase-match algorithm, and the default order is relevance,desc.
    closely_variants: true,
    ignore_synonyms: false,
    include_serp_info: false,
    include_clickstream_data: false,
    order_by: ["relevance,desc"],
    filters: ["keyword_info.search_volume", ">", 0],
  };
}

export function rankedKeywordsTask(input: { target: string; market: MarketCodes; limit: number; position?: PositionWindow }) {
  const task = {
    target: input.target,
    location_code: input.market.locationCode,
    language_code: input.market.languageCode,
    limit: clampLimit(input.limit, LIMITS.ranked.max, LIMITS.ranked.default),
    historical_serp_mode: "live" as const,
    ignore_synonyms: false as const,
    include_clickstream_data: false as const,
    item_types: ["organic"] as const,
    order_by: ["keyword_data.keyword_info.search_volume,desc"],
    ...(input.position ? { filters: rankGroupFilters(input.position) } : {}),
  };
  return task;
}

export function domainIntersectionTask(input: {
  target1: string;
  target2: string;
  intersections: boolean;
  market: MarketCodes;
  limit: number;
}) {
  return {
    target1: input.target1,
    target2: input.target2,
    intersections: input.intersections,
    location_code: input.market.locationCode,
    language_code: input.market.languageCode,
    limit: clampLimit(input.limit, LIMITS.intersection.max, LIMITS.intersection.default),
    include_clickstream_data: false,
    item_types: ["organic"],
    order_by: ["keyword_data.keyword_info.search_volume,desc"],
  };
}

export function domainRankOverviewTask(input: { target: string; market: MarketCodes }) {
  return {
    target: input.target,
    location_code: input.market.locationCode,
    language_code: input.market.languageCode,
  };
}

/**
 * Inclusive months kept from historical_rank_overview.
 * The same month last year plus the current month is 13 points.
 * DataForSEO returns about six months when date_from is omitted.
 */
export const STORED_HISTORY_MONTHS = 13;

function isoMonth(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/** First day of the current UTC month, and the first day of that month one year earlier. */
export function historyDateWindow(now: Date): { date_from: string; date_to: string } {
  const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const start = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() - 12, 1));
  return { date_from: isoMonth(start), date_to: isoMonth(end) };
}

export function historicalRankOverviewTask(input: { target: string; market: MarketCodes; now?: Date }) {
  const window = historyDateWindow(input.now ?? new Date());
  return {
    target: input.target,
    location_code: input.market.locationCode,
    language_code: input.market.languageCode,
    date_from: window.date_from,
    date_to: window.date_to,
  };
}

export function relevantPagesTask(input: { target: string; market: MarketCodes; limit: number }) {
  return {
    target: input.target,
    location_code: input.market.locationCode,
    language_code: input.market.languageCode,
    limit: clampLimit(input.limit, LIMITS.pages.max, LIMITS.pages.default),
    order_by: ["metrics.organic.etv,desc"],
  };
}

export type ContentSerpTask = {
  keyword: string;
  location_code: number;
  language_code: string;
  device: "desktop";
  depth: 10;
};

export function contentSerpTask(input: { keyword: string; market: MarketCodes }): ContentSerpTask {
  return {
    keyword: collapseKeyword(input.keyword).toLowerCase(),
    location_code: input.market.locationCode,
    language_code: input.market.languageCode,
    device: "desktop",
    depth: 10,
  };
}

export function backlinkSummaryTask(input: { target: string; kind: "domain" | "page" }) {
  return {
    target: input.target,
    include_subdomains: input.kind === "domain",
    include_indirect_links: true,
    exclude_internal_backlinks: true,
    internal_list_limit: 1,
    backlinks_status_type: "live",
    rank_scale: "one_hundred",
  };
}

export function backlinkReferringTask(input: { target: string; kind: "domain" | "page"; limit: number }) {
  return {
    ...backlinkSummaryTask(input),
    limit: clampLimit(input.limit, LIMITS.backlinks.max, LIMITS.backlinks.default),
    order_by: ["rank,desc"],
  };
}

export function backlinkListTask(input: { target: string; kind: "domain" | "page"; limit: number }) {
  return {
    ...backlinkSummaryTask(input),
    mode: "one_per_domain",
    limit: clampLimit(input.limit, LIMITS.backlinks.max, LIMITS.backlinks.default),
    order_by: ["domain_from_rank,desc"],
  };
}

/** Organic competitors that share rankings with the target. Cap stays small so the spend guard stays cheap. */
export function competitorsDomainTask(input: { target: string; market: MarketCodes; limit: number; excludeDomains?: string[] }) {
  return {
    target: input.target,
    location_code: input.market.locationCode,
    language_code: input.market.languageCode,
    item_types: ["organic"],
    exclude_top_domains: true,
    exclude_domains: input.excludeDomains ?? [],
    limit: clampLimit(input.limit, 20, 10),
    order_by: ["intersections,desc"],
  };
}

export const SPAM_SCORE_LIMIT = 20;

function utcDay(now: Date): string {
  return now.toISOString().slice(0, 10);
}

/** Vendor body. `date_to` is that UTC day, never a future date. DataForSEO rejects a date_to after today. */
export function backlinkTimeseriesTask(input: { target: string; now?: Date }) {
  const end = input.now ?? new Date();
  const start = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() - 12, 1));
  return {
    target: input.target,
    date_from: start.toISOString().slice(0, 10),
    date_to: utcDay(end),
    group_range: "month" as const,
  };
}

/**
 * Cache identity for the timeseries. Stable for the UTC month, and it does not include `date_to`,
 * so a later day in the same month still hits. A fresh row stored under an older params shape is
 * reused by the history loader before this key is written.
 */
export function backlinkTimeseriesCacheParams(input: { target: string; now?: Date }) {
  const task = backlinkTimeseriesTask(input);
  const end = input.now ?? new Date();
  return {
    target: task.target,
    date_from: task.date_from,
    group_range: task.group_range,
    cache_month: utcDay(end).slice(0, 7),
  };
}

export function bulkSpamScoreTask(targets: string[]) {
  return { targets: [...new Set(targets.map((target) => target.trim()).filter(Boolean))].sort().slice(0, SPAM_SCORE_LIMIT) };
}

export function backlinkGapTask(input: { target: string; competitor: string; limit: number }) {
  return {
    targets: { "1": input.target, "2": input.competitor },
    exclude_targets: [input.target],
    limit: clampLimit(input.limit, LIMITS.backlinks.max, LIMITS.backlinks.default),
    order_by: ["2.rank,desc"],
  };
}

export function bulkTrafficTask(input: { targets: string[]; market: MarketCodes }) {
  return {
    targets: [...new Set(input.targets)].sort(),
    location_code: input.market.locationCode,
    language_code: input.market.languageCode,
    ignore_synonyms: false,
    item_types: ["organic", "paid"],
  };
}
