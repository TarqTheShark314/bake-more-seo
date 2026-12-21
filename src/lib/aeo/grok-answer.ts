import { SEARCH_UNCONFIRMED } from "@/lib/aeo/grok-route";
import { citationHost, mentionsBrand } from "@/lib/aeo/text";

export type GrokParsed = {
  origin: "live" | "unverified" | "error";
  mentioned: boolean;
  citedUrl: string | null;
  rankInAnswer: number | null;
  competitorsNamed: string[];
  excerpt: string | null;
  costUsd: number | null;
};

type Json = Record<string, unknown>;

function isRecord(value: unknown): value is Json {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function httpUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!/^https?:\/\//i.test(trimmed)) return null;
  return trimmed;
}

function pushUrl(urls: string[], value: unknown) {
  const url = httpUrl(value);
  if (url && !urls.includes(url)) urls.push(url);
}

function namedWebSearch(value: unknown): boolean {
  if (typeof value === "string") return /web_search/i.test(value);
  if (!isRecord(value)) return false;
  const fields = [value.type, value.name, value.toolName, value.tool_name];
  return fields.some((field) => typeof field === "string" && /web_search/i.test(field));
}

function collect(value: unknown, urls: string[], proof: { yes: boolean }) {
  if (typeof value === "string") {
    pushUrl(urls, value);
    return;
  }
  if (Array.isArray(value)) {
    for (const entry of value) collect(entry, urls, proof);
    return;
  }
  if (!isRecord(value)) return;
  if (namedWebSearch(value)) proof.yes = true;
  pushUrl(urls, value.url);
  pushUrl(urls, value.uri);
  for (const nested of [value.sources, value.citations, value.toolResults, value.tool_results, value.content, value.output]) {
    if (nested !== undefined) collect(nested, urls, proof);
  }
}

function textOf(body: Json): string {
  if (typeof body.text === "string") return body.text;
  const output = Array.isArray(body.output) ? body.output : [];
  const parts: string[] = [];
  for (const item of output) {
    if (!isRecord(item)) continue;
    if (typeof item.text === "string") parts.push(item.text);
    if (typeof item.content === "string") parts.push(item.content);
    if (Array.isArray(item.content)) {
      for (const part of item.content) {
        if (isRecord(part) && typeof part.text === "string") parts.push(part.text);
      }
    }
  }
  return parts.join("\n");
}

function finiteCost(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/** Proven web search requires provider search metadata. Answer text alone is unverified. */
export function grokAnswerFromProvider(body: unknown, domain: string, competitors: string[]): GrokParsed {
  const record = isRecord(body) ? body : {};
  const urls: string[] = [];
  const proof = { yes: false };
  if (Array.isArray(record.citations) && record.citations.length > 0) proof.yes = true;
  if (Array.isArray(record.sources) && record.sources.length > 0) proof.yes = true;
  const usage = record.server_side_tool_usage ?? record.serverSideToolUsage;
  if (isRecord(usage)) {
    for (const key of Object.keys(usage)) {
      if (/web_search/i.test(key)) proof.yes = true;
    }
  }
  collect(record, urls, proof);
  const text = textOf(record);
  const primary = citationHost(domain);
  const hosts = urls.map((url) => citationHost(url));
  const primaryIndex = hosts.findIndex((host) => host === primary);
  const mentioned = mentionsBrand(text, domain) || primaryIndex >= 0;
  const competitorsNamed = competitors.filter(
    (name) => hosts.includes(citationHost(name)) || mentionsBrand(text, name),
  );
  const costUsd = finiteCost(record.costUsd) ?? finiteCost(record.cost) ?? finiteCost(record.cost_usd);
  if (!proof.yes) {
    const note = text.trim() ? `${text.trim()} ${SEARCH_UNCONFIRMED}` : SEARCH_UNCONFIRMED;
    return {
      origin: "unverified",
      mentioned,
      citedUrl: null,
      rankInAnswer: null,
      competitorsNamed,
      excerpt: note,
      costUsd,
    };
  }
  return {
    origin: "live",
    mentioned,
    citedUrl: urls[0] ?? null,
    rankInAnswer: primaryIndex >= 0 ? primaryIndex + 1 : null,
    competitorsNamed,
    excerpt: text.trim() || null,
    costUsd,
  };
}
