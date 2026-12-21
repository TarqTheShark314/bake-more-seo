import type { LabsEndpointId } from "@/lib/cache/ttl";
import type {
  BacklinkGapRow,
  BacklinkHistoryPoint,
  BacklinkRow,
  BacklinkSummaryRow,
  SpamScoreRow,
  ContentOrganicRow,
  CompetitorDomainRow,
  DomainHistoryRow,
  DomainOverviewRow,
  IntersectionRow,
  KeywordMetricRow,
  Normalized,
  RankedKeywordRow,
  ReferringDomainRow,
  RelevantPageRow,
  ResultMeta,
  TrafficRow,
} from "@/lib/dataforseo/types";
import { VendorError } from "@/lib/dataforseo/types";
import { STORED_HISTORY_MONTHS } from "@/lib/dataforseo/tasks";
import { isGoogleRedirectUrl, organicListing } from "@/lib/serp/destination";

type Json = Record<string, unknown>;

function isRecord(value: unknown): value is Json {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function num(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function str(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function bool(value: unknown): boolean | null {
  return typeof value === "boolean" ? value : null;
}

/** Cost on a payload that already came back. Null when the body has no numeric cost. */
export function responseCostUsd(raw: unknown): number | null {
  if (!isRecord(raw)) return null;
  const tasks = Array.isArray(raw.tasks) ? raw.tasks : [];
  const task = tasks[0];
  return num(raw.cost) ?? (isRecord(task) ? num(task.cost) : null);
}

export function readEnvelope(raw: unknown): { costUsd: number; result: Json } {
  if (!isRecord(raw)) throw new VendorError("Vendor returned an unreadable payload.");
  const status = num(raw.status_code);
  if (status !== 20000) {
    throw new VendorError(str(raw.status_message) ?? "Vendor request failed.", status);
  }
  const tasks = Array.isArray(raw.tasks) ? raw.tasks : [];
  const task = tasks[0];
  if (!isRecord(task)) throw new VendorError("Vendor response did not include a task.");
  const taskStatus = num(task.status_code);
  if (taskStatus !== 20000) {
    throw new VendorError(str(task.status_message) ?? "Vendor task failed.", taskStatus);
  }
  const cost = num(raw.cost) ?? num(task.cost);
  if (cost === null) throw new VendorError("Vendor response did not include a cost.");
  const results = Array.isArray(task.result) ? task.result : [];
  const result = results[0];
  return { costUsd: cost, result: isRecord(result) ? result : {} };
}

function keywordFrom(item: Json): KeywordMetricRow | null {
  const data = isRecord(item.keyword_data) ? item.keyword_data : item;
  const keyword = str(data.keyword);
  if (!keyword) return null;
  const info = isRecord(data.keyword_info) ? data.keyword_info : {};
  const properties = isRecord(data.keyword_properties) ? data.keyword_properties : {};
  const intentInfo = isRecord(data.search_intent_info)
    ? data.search_intent_info
    : isRecord(item.search_intent_info)
      ? item.search_intent_info
      : {};
  const serp = isRecord(item.ranked_serp_element) ? item.ranked_serp_element : {};
  return {
    keyword,
    searchVolume: num(info.search_volume),
    keywordDifficulty: num(properties.keyword_difficulty) ?? num(serp.keyword_difficulty),
    cpc: num(info.cpc),
    competitionLevel: str(info.competition_level),
    intent: str(intentInfo.main_intent),
  };
}

function serpBits(element: unknown): { position: number | null; url: string | null; etv: number | null; resultType: string | null } {
  if (!isRecord(element)) return { position: null, url: null, etv: null, resultType: null };
  const item = isRecord(element.serp_item) ? element.serp_item : element;
  return {
    position: num(item.rank_group),
    url: str(item.url),
    etv: num(item.etv),
    resultType: str(item.type),
  };
}

function metaOf(result: Json): ResultMeta {
  return {
    totalCount: num(result.total_count),
    itemsCount: num(result.items_count),
  };
}

export function normalizeKeywordMetrics(raw: unknown): Normalized<KeywordMetricRow> & { costUsd: number } {
  const { costUsd, result } = readEnvelope(raw);
  const items = Array.isArray(result.items) ? result.items : [];
  const rows = items.flatMap((item) => {
    if (!isRecord(item)) return [];
    const row = keywordFrom(item);
    return row ? [row] : [];
  });
  return { costUsd, rows, meta: metaOf(result) };
}

export function normalizeRankedKeywords(raw: unknown): Normalized<RankedKeywordRow> & { costUsd: number } {
  const { costUsd, result } = readEnvelope(raw);
  const items = Array.isArray(result.items) ? result.items : [];
  const rows = items.flatMap((item) => {
    if (!isRecord(item)) return [];
    const base = keywordFrom(item);
    if (!base) return [];
    const serp = serpBits(item.ranked_serp_element);
    const row: RankedKeywordRow = {
      ...base,
      keywordDifficulty: base.keywordDifficulty ?? num(isRecord(item.ranked_serp_element) ? item.ranked_serp_element.keyword_difficulty : null),
      position: serp.position,
      url: serp.url,
      etv: serp.etv,
      resultType: serp.resultType,
    };
    return [row];
  });
  const organic = isRecord(result.metrics) && isRecord(result.metrics.organic) ? result.metrics.organic : null;
  return {
    costUsd,
    rows,
    meta: {
      ...metaOf(result),
      ...(organic ? { organicEtv: num(organic.etv), organicCount: num(organic.count) } : {}),
    },
  };
}

export function normalizeIntersection(raw: unknown): Normalized<IntersectionRow> & { costUsd: number } {
  const { costUsd, result } = readEnvelope(raw);
  const items = Array.isArray(result.items) ? result.items : [];
  const rows = items.flatMap((item) => {
    if (!isRecord(item)) return [];
    const base = keywordFrom(item);
    if (!base) return [];
    const first = serpBits(item.first_domain_serp_element);
    const second = serpBits(item.second_domain_serp_element);
    const row: IntersectionRow = {
      keyword: base.keyword,
      searchVolume: base.searchVolume,
      keywordDifficulty: base.keywordDifficulty,
      cpc: base.cpc,
      competitionLevel: base.competitionLevel,
      intent: base.intent,
      target1Position: first.position,
      target1Url: first.url,
      target1Etv: first.etv,
      target2Position: second.position,
      target2Url: second.url,
      target2Etv: second.etv,
    };
    return [row];
  });
  return {
    costUsd,
    rows,
    meta: {
      ...metaOf(result),
      target1: str(result.target1) ?? undefined,
      target2: str(result.target2) ?? undefined,
    },
  };
}

export function normalizeTraffic(raw: unknown): Normalized<TrafficRow> & { costUsd: number } {
  const { costUsd, result } = readEnvelope(raw);
  const items = Array.isArray(result.items) ? result.items : [];
  const rows = items.flatMap((item) => {
    if (!isRecord(item)) return [];
    const target = str(item.target);
    if (!target) return [];
    const metrics = isRecord(item.metrics) ? item.metrics : {};
    const organic = isRecord(metrics.organic) ? metrics.organic : {};
    const paid = isRecord(metrics.paid) ? metrics.paid : {};
    const row: TrafficRow = {
      target,
      organicEtv: num(organic.etv),
      organicCount: num(organic.count),
      paidEtv: num(paid.etv),
      paidCount: num(paid.count),
    };
    return [row];
  });
  return { costUsd, rows, meta: metaOf(result) };
}

export function normalizeDomainOverview(raw: unknown): Normalized<DomainOverviewRow> & { costUsd: number } {
  const { costUsd, result } = readEnvelope(raw);
  const items = Array.isArray(result.items) ? result.items : [];
  const item = items.find(isRecord);
  const metrics = item && isRecord(item.metrics) ? item.metrics : null;
  const organic = metrics && isRecord(metrics.organic) ? metrics.organic : null;
  const paid = metrics && isRecord(metrics.paid) ? metrics.paid : null;
  const target = str(result.target) ?? (item ? str(item.target) : null);
  if (!metrics || !target) return { costUsd, rows: [], meta: { totalCount: 0, itemsCount: 0, organicEtv: null, organicCount: null } };
  const row: DomainOverviewRow = {
    target,
    organicEtv: organic ? num(organic.etv) : null,
    organicCount: organic ? num(organic.count) : null,
    organicPos1: organic ? num(organic.pos_1) : null,
    organicPos2_3: organic ? num(organic.pos_2_3) : null,
    organicPos4_10: organic ? num(organic.pos_4_10) : null,
    organicPos11_20: organic ? num(organic.pos_11_20) : null,
    paidEtv: paid ? num(paid.etv) : null,
    paidCount: paid ? num(paid.count) : null,
    organicEstimatedCost: organic ? num(organic.estimated_paid_traffic_cost) : null,
  };
  return { costUsd, rows: [row], meta: { totalCount: 1, itemsCount: 1, organicEtv: row.organicEtv, organicCount: row.organicCount } };
}

/** Cost already present in a stored Labs payload. Does not call the provider. */
export function storedOrganicCost(raw: unknown): number | null {
  try {
    return normalizeDomainOverview(raw).rows[0]?.organicEstimatedCost ?? null;
  } catch {
    return null;
  }
}

export function normalizeDomainHistory(raw: unknown): Normalized<DomainHistoryRow> & { costUsd: number } {
  const { costUsd, result } = readEnvelope(raw);
  const items = Array.isArray(result.items) ? result.items : [];
  const rows = items.flatMap((item) => {
    if (!isRecord(item)) return [];
    const year = num(item.year);
    const month = num(item.month);
    if (year === null || month === null || month < 1 || month > 12) return [];
    const organic = isRecord(item.metrics) && isRecord(item.metrics.organic) ? item.metrics.organic : {};
    return [{ year, month, organicEtv: num(organic.etv), organicCount: num(organic.count) }];
  });
  rows.sort((a, b) => a.year - b.year || a.month - b.month);
  const kept = rows.slice(-STORED_HISTORY_MONTHS);
  return { costUsd, rows: kept, meta: { totalCount: kept.length, itemsCount: kept.length } };
}

export function normalizeRelevantPages(raw: unknown): Normalized<RelevantPageRow> & { costUsd: number } {
  const { costUsd, result } = readEnvelope(raw);
  const items = Array.isArray(result.items) ? result.items : [];
  const rows = items.flatMap((item) => {
    if (!isRecord(item)) return [];
    const url = str(item.page_address);
    if (!url) return [];
    const organic = isRecord(item.metrics) && isRecord(item.metrics.organic) ? item.metrics.organic : {};
    return [{ url, organicEtv: num(organic.etv), organicCount: num(organic.count), organicPos1: num(organic.pos_1) }];
  });
  return { costUsd, rows, meta: metaOf(result) };
}

function paaQuestion(item: Json): string {
  const title = typeof item.title === "string" ? item.title.trim() : "";
  if (title) return title;
  return typeof item.question === "string" ? item.question.trim() : "";
}

export function normalizeContentSerp(raw: unknown): Normalized<ContentOrganicRow> & { costUsd: number } {
  const { costUsd, result } = readEnvelope(raw);
  const items = Array.isArray(result.items) ? result.items : [];
  const paa: string[] = [];
  const rows: ContentOrganicRow[] = [];
  for (const item of items) {
    if (!isRecord(item)) continue;
    if (item.type === "people_also_ask" && Array.isArray(item.items)) {
      for (const question of item.items) {
        if (!isRecord(question)) continue;
        const title = paaQuestion(question);
        if (title && paa.length < 8) paa.push(title);
      }
      continue;
    }
    if (item.type === "people_also_ask_element") {
      const title = paaQuestion(item);
      if (title && paa.length < 8) paa.push(title);
      continue;
    }
    if (item.type !== "organic") continue;
    const rank = num(item.rank_group);
    const url = str(item.url);
    if (rank === null || rank < 1 || rank > 10 || !url) continue;
    const listing = organicListing({ url, domain: str(item.domain), breadcrumb: str(item.breadcrumb) });
    if (!listing.url || isGoogleRedirectUrl(listing.url)) continue;
    rows.push({
      rank,
      url: listing.url,
      title: typeof item.title === "string" && item.title.trim() ? item.title.trim() : null,
      description: typeof item.description === "string" && item.description.trim() ? item.description.trim() : null,
    });
  }
  rows.sort((a, b) => a.rank - b.rank || a.url.localeCompare(b.url));
  const kept = rows.slice(0, 10);
  return { costUsd, rows: kept, meta: { totalCount: kept.length, itemsCount: kept.length, paa } };
}

function nofollowCount(result: Json): number | null {
  const attributes = isRecord(result.referring_links_attributes) ? result.referring_links_attributes : null;
  return attributes ? num(attributes.nofollow) : null;
}

function infoSpam(result: Json): number | null {
  const info = isRecord(result.info) ? result.info : {};
  return num(info.target_spam_score);
}

export function normalizeBacklinkSummary(raw: unknown): Normalized<BacklinkSummaryRow> & { costUsd: number } {
  const { costUsd, result } = readEnvelope(raw);
  const target = str(result.target);
  const row: BacklinkSummaryRow = {
    target: target ?? "",
    rank: num(result.rank),
    backlinks: num(result.backlinks),
    referringDomains: num(result.referring_domains),
    referringMainDomains: num(result.referring_main_domains),
    referringPages: num(result.referring_pages),
    referringDomainsNofollow: num(result.referring_domains_nofollow),
    referringIps: num(result.referring_ips),
    nofollowBacklinks: nofollowCount(result),
    brokenBacklinks: num(result.broken_backlinks),
    backlinksSpamScore: num(result.backlinks_spam_score),
    targetSpamScore: infoSpam(result),
    firstSeen: str(result.first_seen),
  };
  if (!target && row.backlinks === null && row.referringDomains === null) {
    return { costUsd, rows: [], meta: { totalCount: 0, itemsCount: 0 } };
  }
  return { costUsd, rows: [row], meta: { totalCount: 1, itemsCount: 1 } };
}

export function normalizeReferringDomains(raw: unknown): Normalized<ReferringDomainRow> & { costUsd: number } {
  const { costUsd, result } = readEnvelope(raw);
  const items = Array.isArray(result.items) ? result.items : [];
  const rows: ReferringDomainRow[] = [];
  for (const item of items) {
    if (!isRecord(item)) continue;
    const domain = str(item.domain);
    if (!domain) continue;
    rows.push({
      domain,
      rank: num(item.rank),
      backlinks: num(item.backlinks),
      referringPages: num(item.referring_pages),
      backlinksSpamScore: num(item.backlinks_spam_score),
      brokenBacklinks: num(item.broken_backlinks),
      firstSeen: str(item.first_seen),
    });
  }
  return {
    costUsd,
    rows,
    meta: { totalCount: num(result.total_count) ?? rows.length, itemsCount: rows.length },
  };
}

export function normalizeBacklinks(raw: unknown): Normalized<BacklinkRow> & { costUsd: number } {
  const { costUsd, result } = readEnvelope(raw);
  const items = Array.isArray(result.items) ? result.items : [];
  const rows: BacklinkRow[] = [];
  for (const item of items) {
    if (!isRecord(item)) continue;
    const urlFrom = str(item.url_from);
    const domainFrom = str(item.domain_from);
    if (!urlFrom || !domainFrom) continue;
    rows.push({
      domainFrom,
      urlFrom,
      urlTo: str(item.url_to),
      anchor: str(item.anchor),
      dofollow: bool(item.dofollow),
      domainFromRank: num(item.domain_from_rank),
      pageFromRank: num(item.page_from_rank),
      itemType: str(item.item_type),
      firstSeen: str(item.first_seen),
    });
  }
  return {
    costUsd,
    rows,
    meta: { totalCount: num(result.total_count) ?? rows.length, itemsCount: rows.length },
  };
}

export function normalizeCompetitorsDomain(raw: unknown): Normalized<CompetitorDomainRow> & { costUsd: number } {
  const { costUsd, result } = readEnvelope(raw);
  const items = Array.isArray(result.items) ? result.items : [];
  const rows = items.flatMap((item) => {
    if (!isRecord(item)) return [];
    const domain = str(item.domain);
    if (!domain) return [];
    const full = isRecord(item.full_domain_metrics) ? item.full_domain_metrics : {};
    const organic = isRecord(full.organic) ? full.organic : {};
    const row: CompetitorDomainRow = {
      domain,
      intersections: num(item.intersections),
      avgPosition: num(item.avg_position),
      organicEtv: num(organic.etv),
    };
    return [row];
  });
  return { costUsd, rows, meta: { totalCount: num(result.total_count) ?? rows.length, itemsCount: rows.length } };
}

export function normalizeBacklinkHistory(raw: unknown): Normalized<BacklinkHistoryPoint> & { costUsd: number } {
  const { costUsd, result } = readEnvelope(raw);
  const items = Array.isArray(result.items) ? result.items : [];
  const rows: BacklinkHistoryPoint[] = [];
  for (const item of items) {
    if (!isRecord(item)) continue;
    const date = str(item.date);
    if (!date) continue;
    const newItem = isRecord(item.new) ? item.new : {};
    const lostItem = isRecord(item.lost) ? item.lost : {};
    rows.push({
      date,
      newBacklinks: num(newItem.backlinks),
      lostBacklinks: num(lostItem.backlinks),
      newReferringDomains: num(newItem.referring_domains),
      lostReferringDomains: num(lostItem.referring_domains),
    });
  }
  rows.sort((a, b) => a.date.localeCompare(b.date));
  return { costUsd, rows, meta: { totalCount: rows.length, itemsCount: rows.length } };
}

export function normalizeSpamScores(raw: unknown): Normalized<SpamScoreRow> & { costUsd: number } {
  const { costUsd, result } = readEnvelope(raw);
  const items = Array.isArray(result.items) ? result.items : [];
  const rows: SpamScoreRow[] = [];
  for (const item of items) {
    if (!isRecord(item)) continue;
    const target = str(item.target);
    if (!target) continue;
    rows.push({ target, spamScore: num(item.spam_score) });
  }
  return { costUsd, rows, meta: { totalCount: rows.length, itemsCount: rows.length } };
}

export function normalizeBacklinkGap(raw: unknown): Normalized<BacklinkGapRow> & { costUsd: number } {
  const { costUsd, result } = readEnvelope(raw);
  const items = Array.isArray(result.items) ? result.items : [];
  const rows: BacklinkGapRow[] = [];
  for (const item of items) {
    if (!isRecord(item)) continue;
    const domain = str(item.domain);
    if (!domain) continue;
    const competitor = isRecord(item.competitor) ? item.competitor : {};
    rows.push({
      domain,
      competitor: str(competitor.target) ?? "",
      rank: num(competitor.rank),
      backlinks: num(competitor.backlinks),
    });
  }
  return { costUsd, rows, meta: { totalCount: rows.length, itemsCount: rows.length } };
}

export function normalizeEndpoint(endpoint: LabsEndpointId, raw: unknown): { costUsd: number; rows: unknown[]; meta: ResultMeta } {
  switch (endpoint) {
    case "labs.keyword_overview":
    case "labs.keyword_ideas":
      return normalizeKeywordMetrics(raw);
    case "labs.ranked_keywords":
      return normalizeRankedKeywords(raw);
    case "labs.domain_intersection":
      return normalizeIntersection(raw);
    case "labs.bulk_traffic_estimation":
      return normalizeTraffic(raw);
    case "labs.domain_rank_overview":
      return normalizeDomainOverview(raw);
    case "labs.historical_rank_overview":
      return normalizeDomainHistory(raw);
    case "labs.relevant_pages":
      return normalizeRelevantPages(raw);
    case "labs.competitors_domain":
      return normalizeCompetitorsDomain(raw);
  }
}
