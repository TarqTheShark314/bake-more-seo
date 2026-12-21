import { readEnvelope } from "@/lib/dataforseo/normalize";
import { organicListing } from "@/lib/serp/destination";
import type { NormalizedSerp, SerpFeatures, SerpHit } from "@/lib/ranks/types";

type Json = Record<string, unknown>;

function isRecord(value: unknown): value is Json {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function num(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "" && Number.isFinite(Number(value))) return Number(value);
  return null;
}

function str(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function hostOf(value: string): string {
  return value.replace(/^https?:\/\//, "").split("/")[0]?.replace(/^www\./, "").toLowerCase() ?? "";
}

function hostMatches(candidate: string, domain: string): boolean {
  const host = hostOf(candidate);
  const target = domain.replace(/^www\./, "").toLowerCase();
  if (!host || !target) return false;
  return host === target || host.endsWith(`.${target}`);
}

function citedUrl(item: Json): string | null {
  const direct = firstReference(item.references);
  if (direct) return direct;
  if (!Array.isArray(item.items)) return null;
  for (const child of item.items) {
    if (!isRecord(child)) continue;
    const nested = firstReference(child.references);
    if (nested) return nested;
  }
  return null;
}

function firstReference(value: unknown): string | null {
  if (!Array.isArray(value)) return null;
  for (const entry of value) {
    if (!isRecord(entry)) continue;
    const url = str(entry.url);
    if (url) return url;
  }
  return null;
}

export function normalizeSerp(raw: unknown, domains: { domain: string; role: "primary" | "competitor" }[]): NormalizedSerp {
  const { costUsd, result } = readEnvelope(raw);
  const items = Array.isArray(result.items) ? result.items.filter(isRecord) : [];
  const features: SerpFeatures = { aio: false, snippet: false, localPack: false, paa: false, aioCitedUrl: null };
  const organic: SerpHit[] = [];
  let organicCount = 0;
  for (const item of items) {
    const type = str(item.type);
    if (type === "ai_overview") {
      features.aio = true;
      features.aioCitedUrl = features.aioCitedUrl ?? citedUrl(item);
    } else if (type === "featured_snippet") {
      features.snippet = true;
    } else if (type === "local_pack") {
      features.localPack = true;
    } else if (type === "people_also_ask") {
      features.paa = true;
    } else if (type === "organic") {
      const rank = organicRank(item);
      const fromWeb = checksIncludeFromWeb(item.checks);
      if (rank === null && !fromWeb) continue;
      if (rank !== null) organicCount += 1;
      organic.push(organicHit(item, rank, fromWeb));
    }
  }
  const placements = domains.map((entry) => {
    const hits = organic.filter((item) => {
      if (item.rank === null) return false;
      if (item.domain && hostMatches(item.domain, entry.domain)) return true;
      return item.url ? hostMatches(item.url, entry.domain) : false;
    });
    hits.sort((a, b) => (a.rank ?? 0) - (b.rank ?? 0));
    const best = hits[0];
    return {
      domain: entry.domain,
      role: entry.role,
      rank: best?.rank ?? null,
      url: best?.url ?? null,
    };
  });
  return { costUsd, features, placements, taskId: taskIdOf(raw), organicCount, top: organic.slice(0, 10) };
}

/** A position DataForSEO actually returned. Anything else stays unknown. */
function organicRank(item: Json): number | null {
  const rank = num(item.rank_group) ?? num(item.rank_absolute);
  if (rank === null || !Number.isInteger(rank) || rank < 1 || rank > 100) return null;
  return rank;
}

function checksIncludeFromWeb(value: unknown): boolean {
  return Array.isArray(value) && value.some((entry) => entry === "from_web");
}

function organicHit(item: Json, rank: number | null, fromWeb: boolean): SerpHit {
  const listing = organicListing({ url: str(item.url), domain: str(item.domain), breadcrumb: str(item.breadcrumb) });
  return fromWeb
    ? { rank, url: listing.url, domain: listing.domain, fromWeb: true }
    : { rank, url: listing.url, domain: listing.domain };
}

function taskIdOf(raw: unknown): string | null {
  if (!raw || typeof raw !== "object") return null;
  const tasks = (raw as { tasks?: unknown }).tasks;
  const task = Array.isArray(tasks) ? tasks[0] : null;
  if (!task || typeof task !== "object") return null;
  const id = (task as { id?: unknown }).id;
  return typeof id === "string" && id.length > 0 ? id : null;
}
