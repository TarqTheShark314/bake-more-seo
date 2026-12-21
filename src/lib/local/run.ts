import { CACHE_TTL_MS } from "@/lib/cache/ttl";
import { estimateBusinessInfo, estimateBusinessListings, estimateLocalFinder } from "@/lib/cost/estimates";
import { readEnvelope } from "@/lib/dataforseo/normalize";
import { normalizeDomain } from "@/lib/domains";
import { citationStatus, type CitationStatus } from "@/lib/local/compare";
import { runParallelCached, type ParallelCall } from "@/lib/research/parallel";
import type { ResearchContext } from "@/lib/research/service";
import type { LocalLocation } from "@/lib/store/types";

export type GbpProfile = {
  name: string | null;
  address: string | null;
  phone: string | null;
  rating: number | null;
  reviewCount: number | null;
};

export type CitationRow = {
  source: string;
  name: string | null;
  address: string | null;
  phone: string | null;
  status: CitationStatus;
};

export type MapRank = {
  keyword: string;
  rank: number | null;
};

/** The dealership listing to find inside a maps / local-finder result. */
export type MapListingIdentity = {
  name: string;
  phone: string;
  domain: string | null;
};

const LISTING_LIMIT = 10;

/** Same three guards `runLocalCheck` sends. A pre-flight total, not an invoice. */
export function localCheckGuardUsd(): number {
  return estimateBusinessInfo() + estimateBusinessListings(LISTING_LIMIT) + estimateLocalFinder();
}

function str(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function num(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

export function normalizeGbp(raw: unknown): GbpProfile {
  const { result } = readEnvelope(raw);
  const item = Array.isArray(result.items) ? result.items[0] : null;
  const record = item && typeof item === "object" ? (item as Record<string, unknown>) : {};
  return {
    name: str(record.title),
    address: str(record.address),
    phone: str(record.phone),
    rating: num(record.rating),
    reviewCount: num(record.reviews_count),
  };
}

function hostOf(value: string): string | null {
  try {
    return normalizeDomain(value);
  } catch {
    return null;
  }
}

function contacts(record: Record<string, unknown>): Record<string, unknown>[] {
  if (!Array.isArray(record.contact_info)) return [];
  return record.contact_info.filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === "object" && !Array.isArray(item));
}

/** Business Listings items identify the listing by `domain` / `url`. `source` lives on `contact_info`, not the item. */
function citationSource(record: Record<string, unknown>): string | null {
  const domain = str(record.domain);
  if (domain) return hostOf(domain) ?? domain;
  const url = str(record.url);
  if (url) {
    const host = hostOf(url);
    if (host) return host;
  }
  for (const contact of contacts(record)) {
    const source = str(contact.source);
    if (source) return source;
  }
  return str(record.source);
}

function citationPhone(record: Record<string, unknown>): string | null {
  const direct = str(record.phone);
  if (direct) return direct;
  for (const contact of contacts(record)) {
    const type = str(contact.type);
    if (type !== "telephone" && type !== "phone") continue;
    const value = str(contact.value);
    if (value) return value;
  }
  return null;
}

function citationAddress(record: Record<string, unknown>): string | null {
  const direct = str(record.address);
  if (direct) return direct;
  const info = record.address_info;
  if (!info || typeof info !== "object" || Array.isArray(info)) return null;
  const parts = ["address", "city", "region", "zip"]
    .map((key) => str((info as Record<string, unknown>)[key]))
    .filter((part): part is string => Boolean(part));
  return parts.length > 0 ? parts.join(", ") : null;
}

export function normalizeCitations(raw: unknown, expected: { name: string; address: string; phone: string }): CitationRow[] {
  const { result } = readEnvelope(raw);
  const items = Array.isArray(result.items) ? result.items : [];
  const rows: CitationRow[] = [];
  for (const item of items) {
    if (!item || typeof item !== "object") continue;
    const record = item as Record<string, unknown>;
    const source = citationSource(record);
    if (!source) continue;
    const name = str(record.title);
    const address = citationAddress(record);
    const phone = citationPhone(record);
    rows.push({ source, name, address, phone, status: citationStatus(expected, { source, name, address, phone }) });
  }
  return rows;
}

function compactName(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

function namesMatch(left: string, right: string): boolean {
  const a = compactName(left);
  const b = compactName(right);
  if (!a || !b) return false;
  if (a === b) return true;
  const [shorter, longer] = a.length <= b.length ? [a, b] : [b, a];
  return shorter.length >= 4 && (longer === shorter || longer.startsWith(`${shorter} `));
}

function phonesMatch(left: string, right: string): boolean {
  const a = left.replace(/\D/g, "");
  const b = right.replace(/\D/g, "");
  if (a.length < 7 || b.length < 7) return false;
  return a.endsWith(b) || b.endsWith(a);
}

function listingMatches(record: Record<string, unknown>, identity: MapListingIdentity): boolean {
  const title = str(record.title);
  if (title && identity.name && namesMatch(title, identity.name)) return true;
  const phone = str(record.phone);
  if (phone && identity.phone && phonesMatch(phone, identity.phone)) return true;
  const domain = str(record.domain) ?? str(record.url);
  if (domain && identity.domain && hostOf(domain) !== null && hostOf(identity.domain) !== null && hostOf(domain) === hostOf(identity.domain)) return true;
  return false;
}

function positiveRank(record: Record<string, unknown>): number | null {
  const group = num(record.rank_group);
  if (group !== null && group >= 1) return Math.round(group);
  const absolute = num(record.rank_absolute);
  if (absolute !== null && absolute >= 1) return Math.round(absolute);
  return null;
}

/** Rank of the client's own listing. The first maps result is whoever ranks first, not the client. */
export function normalizeMapRank(raw: unknown, keyword: string, identity: MapListingIdentity): MapRank {
  const { result } = readEnvelope(raw);
  const items = Array.isArray(result.items) ? result.items : [];
  let best: number | null = null;
  for (const item of items) {
    if (!item || typeof item !== "object") continue;
    const record = item as Record<string, unknown>;
    if (!listingMatches(record, identity)) continue;
    const rank = positiveRank(record);
    if (rank !== null && (best === null || rank < best)) best = rank;
  }
  return { keyword, rank: best };
}

function call(endpoint: ParallelCall["endpoint"], params: object, estimateUsd: number, ttlMs: number, fetchVendor: ParallelCall["fetchVendor"]): ParallelCall {
  return { endpoint, params, ttlMs, estimateUsd, refresh: false, fetchVendor };
}

export async function runLocalCheck(ctx: ResearchContext, location: LocalLocation) {
  const project = await ctx.stores.projects.get(location.projectId);
  const identity: MapListingIdentity = {
    name: location.businessName,
    phone: location.phone,
    domain: project?.primaryDomain ?? null,
  };
  const gbpTask = {
    keyword: location.keyword,
    business_name: location.businessName,
    address: location.address,
    phone: location.phone,
    latitude: location.latitude,
    longitude: location.longitude,
    language_code: project?.languageCode ?? "en",
  };
  const listingsTask = { ...gbpTask, limit: LISTING_LIMIT };
  const finderTask = {
    keyword: location.keyword,
    business_name: location.businessName,
    latitude: location.latitude,
    longitude: location.longitude,
    language_code: project?.languageCode ?? "en",
    location_coordinate: `${location.latitude},${location.longitude},15z`,
  };
  // The page finds each location's results by this id. It is kept in the cache params only, never sent to DataForSEO.
  const tagged = <T extends object>(task: T) => ({ ...task, locationId: location.id });
  const outcomes = await runParallelCached({ stores: ctx.stores, projectId: location.projectId, budgetSource: ctx.budgetSource, now: ctx.now ?? new Date() }, [
    call("business.my_business_info", tagged(gbpTask), estimateBusinessInfo(), CACHE_TTL_MS["business.my_business_info"], async () => {
      const raw = await ctx.client.businessInfo({ ...gbpTask });
      const row = normalizeGbp(raw);
      return { raw, rows: [row], meta: { totalCount: 1, itemsCount: 1 }, costUsd: readEnvelope(raw).costUsd, dataSource: ctx.budgetSource };
    }),
    call("business.listings", tagged(listingsTask), estimateBusinessListings(LISTING_LIMIT), CACHE_TTL_MS["business.listings"], async () => {
      const raw = await ctx.client.businessListings({ ...listingsTask });
      const rows = normalizeCitations(raw, { name: location.businessName, address: location.address, phone: location.phone });
      return { raw, rows, meta: { totalCount: rows.length, itemsCount: rows.length }, costUsd: readEnvelope(raw).costUsd, dataSource: ctx.budgetSource };
    }),
    call("serp.local_finder", tagged(finderTask), estimateLocalFinder(), CACHE_TTL_MS["serp.local_finder"], async () => {
      const raw = await ctx.client.localFinder({ ...finderTask });
      const row = normalizeMapRank(raw, location.keyword, identity);
      return { raw, rows: [row], meta: { totalCount: 1, itemsCount: 1 }, costUsd: readEnvelope(raw).costUsd, dataSource: ctx.budgetSource };
    }),
  ]);
  return {
    gbp: outcomes[0]!,
    citations: outcomes[1]!,
    map: outcomes[2]!,
  };
}
