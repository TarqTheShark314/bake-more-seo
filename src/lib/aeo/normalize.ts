import { readEnvelope } from "@/lib/dataforseo/normalize";
import { citationHost, mentionsBrand } from "@/lib/aeo/text";
import type { MentionCompetitor, NormalizedAnswer } from "@/lib/aeo/types";

type Json = Record<string, unknown>;

const EXCERPT_LIMIT = 240;

function isRecord(value: unknown): value is Json {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function stringOrNull(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function finiteOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function messageItems(result: Json): Json[] {
  const items = Array.isArray(result.items) ? result.items : [];
  return items.filter((item): item is Json => isRecord(item) && item.type === "message");
}

function mockAnswer(item: Json, costUsd: number): NormalizedAnswer {
  const competitors = Array.isArray(item.mock_competitors)
    ? item.mock_competitors.filter((value): value is string => typeof value === "string")
    : [];
  return {
    costUsd,
    mentioned: item.mock_mentioned === true,
    citedUrl: stringOrNull(item.mock_cited_url),
    rankInAnswer: finiteOrNull(item.mock_rank),
    competitorsNamed: competitors,
    excerpt: stringOrNull(item.mock_excerpt),
  };
}

const REDIRECT_HOSTS = new Set(["vertexaisearch.cloud.google.com"]);

/**
 * Gemini cites through Google grounding redirects. The redirect host is not the source,
 * but the annotation title carries the source domain ("clutch.co"), so cite that instead.
 */
export function sourceUrl(url: string, title: unknown): string {
  let host: string;
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return url;
  }
  if (!REDIRECT_HOSTS.has(host)) return url;
  const named = typeof title === "string" ? title.trim().toLowerCase().replace(/^www\./, "") : "";
  return /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(named) ? `https://${named}/` : url;
}

function sectionParts(items: Json[]): { text: string; annotations: string[] } {
  const texts: string[] = [];
  const annotations: string[] = [];
  for (const item of items) {
    const sections = Array.isArray(item.sections) ? item.sections : [];
    for (const section of sections) {
      if (!isRecord(section)) continue;
      if (typeof section.text === "string") texts.push(section.text);
      const notes = Array.isArray(section.annotations) ? section.annotations : [];
      for (const note of notes) {
        if (!isRecord(note) || typeof note.url !== "string" || note.url.length === 0) continue;
        annotations.push(sourceUrl(note.url, note.title));
      }
    }
  }
  return { text: texts.join(""), annotations };
}

export function normalizeLlmResponse(raw: unknown, ctx: { domain: string; competitors: string[] }): NormalizedAnswer {
  const { costUsd, result } = readEnvelope(raw);
  const items = messageItems(result);
  const mocked = items.find((item) => typeof item.mock_mentioned === "boolean");
  if (mocked) return mockAnswer(mocked, costUsd);

  const { text, annotations } = sectionParts(items);
  const primaryHost = citationHost(ctx.domain);
  const annotationHosts = annotations.map((url) => citationHost(url));
  const primaryIndex = annotationHosts.findIndex((host) => host === primaryHost);
  const mentioned = mentionsBrand(text, ctx.domain) || primaryIndex >= 0;
  const citedUrl = primaryIndex >= 0 ? annotations[primaryIndex]! : annotations[0] ?? null;
  const hosts = new Set(annotationHosts);
  const competitorsNamed = ctx.competitors.filter(
    (domain) => hosts.has(citationHost(domain)) || mentionsBrand(text, domain),
  );
  const excerpt = text.trim() ? text.slice(0, EXCERPT_LIMIT) : null;
  return {
    costUsd,
    mentioned,
    citedUrl,
    citedUrls: [...new Set(annotations)],
    rankInAnswer: primaryIndex >= 0 ? primaryIndex + 1 : null,
    competitorsNamed,
    excerpt,
  };
}

/** A missing platform key or a non-numeric mentions field is unknown, not zero. */
function mentionsOnPlatform(platforms: unknown, platform: string): number | null {
  if (!Array.isArray(platforms)) return null;
  for (const entry of platforms) {
    if (!isRecord(entry) || entry.key !== platform) continue;
    return finiteOrNull(entry.mentions);
  }
  return null;
}

function itemByKey(items: unknown[], key: string): Json | null {
  for (const item of items) {
    if (isRecord(item) && item.key === key) return item;
  }
  return null;
}

export function normalizeLlmMentions(
  raw: unknown,
  platform: "chat_gpt" | "google",
  competitorDomains: string[],
): { costUsd: number; brandMentions: number | null; competitors: Array<{ domain: string; mentionCount: number | null }> } {
  const { costUsd, result } = readEnvelope(raw);
  if (!result || Array.isArray(result) || Object.keys(result).length === 0) {
    return {
      costUsd,
      brandMentions: null,
      competitors: competitorDomains.map((domain) => ({ domain, mentionCount: null })),
    };
  }
  const keyedItems = Array.isArray(result.items) ? result.items.filter((item) => isRecord(item) && typeof item.key === "string") : [];
  if (keyedItems.length > 0) {
    const primary = itemByKey(keyedItems, "primary");
    return {
      costUsd,
      brandMentions: primary ? mentionsOnPlatform(platformList(primary), platform) : null,
      competitors: competitorDomains.map((domain) => {
        const item = itemByKey(keyedItems, domain);
        return { domain, mentionCount: item ? mentionsOnPlatform(platformList(item), platform) : null };
      }),
    };
  }
  const single = platformList(result) ?? (isRecord(result.total) ? platformList(result.total) : null);
  if (!single) return { costUsd, brandMentions: null, competitors: competitorDomains.map((domain) => ({ domain, mentionCount: null })) };
  return { costUsd, brandMentions: mentionsOnPlatform(single, platform), competitors: [] };
}

/** target_metrics puts counts on aggregated_metrics.platform. Multi-target items keep a platform array. */
function platformList(node: Json): unknown {
  const aggregated = isRecord(node.aggregated_metrics) ? node.aggregated_metrics.platform : null;
  if (Array.isArray(aggregated)) return aggregated;
  if (Array.isArray(node.platform)) return node.platform;
  return null;
}
