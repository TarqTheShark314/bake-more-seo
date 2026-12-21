import * as cheerio from "cheerio";
import type { CrawlHit, RenderState } from "@/lib/audits/types";
import { canonicalizeUrl, requestUrl, sameSite } from "@/lib/audits/url";
import { assessUrl, type DnsLookup } from "@/lib/net/ssrf";

/** Deterministic on-site scorer. Page text is untrusted data and is never treated as instructions. */
export const TOKEN_OVERLAP_V1 = "token_overlap_v1";

export const RETRIEVAL_MAX_STEPS = 4;
export const RETRIEVAL_MAX_PAGES = 3;
export const RETRIEVAL_EXCERPT_CHARS = 240;
/** Visible text kept per page for answerability. The trace excerpt stays short. */
const TEXT_LIMIT = 20_000;
export const ANSWER_THRESHOLD = 0.6;

const STOP = new Set([
  "the", "and", "for", "with", "that", "this", "from", "your", "you", "are", "was", "how", "what", "why", "who", "when",
  "where", "can", "does", "did", "has", "have", "not", "but", "its", "our", "any", "all", "into", "about", "a", "an",
  "of", "to", "in", "on", "at", "by", "or", "is", "it", "be",
]);

export type RetrievalStep = {
  url: string;
  action: "open" | "follow" | "stop";
  status: number | null;
  renderState: RenderState | "unknown";
  excerpt: string;
  methodId: string;
};

export type RetrievalPromptState = "answered" | "not_observed" | "unknown" | "error";

export type RetrievalPage = {
  url: string;
  status: number;
  renderState: RenderState;
  rawText: string;
  /** Visible text from a rendered body. Null when that body was not stored. */
  renderedText: string | null;
  headings: string[];
  links: string[];
  fromSitemap: boolean;
  /** False when a checkpoint from before excerpts existed has no stored text. Those pages are unknown, not a miss. */
  textStored?: boolean;
  /** Optional HTML used only to discover links. Not sent to a planner. */
  html?: string;
};

/**
 * Swappable planner. Not constructed or called unless a caller passes one.
 * This module does not import a model provider. Candidates are URLs only.
 */
export type SiteRetrievalPlanner = {
  id: string;
  choose(input: { prompt: string; candidates: string[] }): Promise<string | null>;
};

export type RetrievalObservation = {
  label: "On-site retrievability";
  note: string;
  methodId: typeof TOKEN_OVERLAP_V1;
  /** Null when the crawl is partial or nothing could be measured. Never a stand-in zero. */
  answered: number | null;
  measured: number | null;
  unknown: number;
  error: number;
  prompts: Array<{
    prompt: string;
    state: RetrievalPromptState;
    methodId: string;
    steps: RetrievalStep[];
  }>;
};

const NOTE = "On-site retrievability shows whether this site's own pages contain the prompt's words. It is not an engine citation.";

export function visibleText(html: string, limit = TEXT_LIMIT): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, limit);
}

export function retrievalPageFromHit(
  hit: CrawlHit,
  parsed: { h1?: string[]; h2?: string[]; internalLinks?: string[] } | null,
): RetrievalPage {
  const state = hit.renderState ?? (hit.jsRendered ? "rendered" : hit.jsRenderFailed ? "raw" : "not_needed");
  const rendered = state === "rendered";
  return {
    url: hit.finalUrl || hit.requestedUrl,
    status: hit.status,
    renderState: state,
    rawText: visibleText(hit.rawBody ?? (rendered ? "" : hit.body)),
    renderedText: rendered && hit.body ? visibleText(hit.body) : null,
    headings: [...(parsed?.h1 ?? []), ...(parsed?.h2 ?? [])],
    links: parsed?.internalLinks ?? [],
    fromSitemap: hit.fromSitemap,
    textStored: true,
    html: hit.rawBody ?? hit.body,
  };
}

export async function observeSiteRetrieval(input: {
  domain: string;
  coverage: "complete" | "partial";
  prompts: string[];
  pages: RetrievalPage[];
  sitemapUrls?: string[];
  planner?: SiteRetrievalPlanner;
  fetchPage?: (url: string) => Promise<{ status: number; headers: Record<string, string>; body: string }>;
  lookup?: DnsLookup;
}): Promise<RetrievalObservation> {
  const prompts = input.prompts.map((prompt) => prompt.trim()).filter((prompt) => prompt.length > 0).slice(0, 20);
  if (input.coverage !== "complete") {
    const rows = [];
    for (const prompt of prompts) {
      const walked = await walkPrompt(prompt, input);
      rows.push({ ...walked, state: "unknown" as const });
    }
    return summary(rows, true);
  }
  const rows = [];
  for (const prompt of prompts) rows.push(await walkPrompt(prompt, input));
  return summary(rows, false);
}

export async function openSameSite(input: {
  url: string;
  allowedHost: string;
  lookup: DnsLookup;
  fetchPage: (url: string) => Promise<{ status: number; headers: Record<string, string>; body: string }>;
}): Promise<{ status: number | null; body: string; finalUrl: string; error: string | null; fetched: string[] }> {
  const fetched: string[] = [];
  let current = input.url;
  for (let hop = 0; hop < 2; hop += 1) {
    if (!sameSite(current, input.allowedHost)) {
      return { status: null, body: "", finalUrl: current, error: "Off-site URL was not fetched.", fetched };
    }
    const decision = await assessUrl(current, input.lookup);
    if (!decision.ok) {
      return { status: null, body: "", finalUrl: current, error: decision.reason, fetched };
    }
    fetched.push(current);
    const response = await input.fetchPage(current);
    if (response.status < 300 || response.status >= 400) {
      return { status: response.status, body: response.body, finalUrl: current, error: null, fetched };
    }
    const location = response.headers.location ?? response.headers.Location;
    if (!location) return { status: response.status, body: response.body, finalUrl: current, error: "Redirect was missing a location.", fetched };
    let next: string;
    try {
      next = new URL(location, current).toString();
    } catch {
      return { status: response.status, body: "", finalUrl: current, error: "Redirect URL could not be parsed.", fetched };
    }
    if (!sameSite(next, input.allowedHost)) {
      return { status: response.status, body: "", finalUrl: current, error: "Off-site redirect was not followed.", fetched };
    }
    const hopDecision = await assessUrl(next, input.lookup);
    if (!hopDecision.ok) {
      return { status: response.status, body: "", finalUrl: current, error: `Redirect was not followed. ${hopDecision.reason}`, fetched };
    }
    current = next;
  }
  return { status: null, body: "", finalUrl: current, error: "Too many redirects.", fetched };
}

function summary(
  prompts: RetrievalObservation["prompts"],
  partial: boolean,
): RetrievalObservation {
  if (partial) {
    return {
      label: "On-site retrievability",
      note: NOTE,
      methodId: TOKEN_OVERLAP_V1,
      answered: null,
      measured: null,
      unknown: prompts.length,
      error: 0,
      prompts,
    };
  }
  const answered = prompts.filter((row) => row.state === "answered").length;
  const measured = prompts.filter((row) => row.state === "answered" || row.state === "not_observed").length;
  return {
    label: "On-site retrievability",
    note: NOTE,
    methodId: TOKEN_OVERLAP_V1,
    answered: measured === 0 ? null : answered,
    measured: measured === 0 ? null : measured,
    unknown: prompts.filter((row) => row.state === "unknown").length,
    error: prompts.filter((row) => row.state === "error").length,
    prompts,
  };
}

async function walkPrompt(
  prompt: string,
  input: {
    domain: string;
    pages: RetrievalPage[];
    sitemapUrls?: string[];
    planner?: SiteRetrievalPlanner;
    fetchPage?: (url: string) => Promise<{ status: number; headers: Record<string, string>; body: string }>;
    lookup?: DnsLookup;
  },
): Promise<RetrievalObservation["prompts"][number]> {
  const corpus = new Map<string, RetrievalPage>();
  for (const page of input.pages) {
    const key = canonicalizeUrl(page.url) ?? page.url;
    corpus.set(key, page);
  }
  const candidates = candidateSet(input.pages, input.sitemapUrls ?? [], input.domain);
  const steps: RetrievalStep[] = [];
  const visited = new Set<string>();
  let state: RetrievalPromptState = "unknown";
  let sawMiss = false;
  let uncertain = false;
  let methodId: string = TOKEN_OVERLAP_V1;

  if (input.planner) {
    let suggested: string | null = null;
    try {
      suggested = await input.planner.choose({ prompt, candidates: [...candidates] });
    } catch {
      steps.push(step(prompt, "stop", null, "unknown", "", input.planner.id));
      return { prompt, state: "error", methodId: input.planner.id, steps };
    }
    if (suggested && !sameSite(suggested, input.domain)) {
      steps.push(step(suggested, "stop", null, "unknown", "", input.planner.id));
      suggested = null;
    } else if (suggested) {
      methodId = input.planner.id;
      const opened = await openCandidate(suggested, input, corpus);
      if (opened.error && opened.page === null) {
        steps.push(step(suggested, "open", opened.status, "unknown", "", input.planner.id));
        return { prompt, state: "error", methodId: input.planner.id, steps };
      }
      if (opened.page) {
        visited.add(canonicalizeUrl(opened.page.url) ?? opened.page.url);
        const judged = judge(prompt, opened.page);
        steps.push(step(opened.page.url, "open", opened.page.status, opened.page.renderState, excerpt(opened.page), input.planner.id));
        if (judged === "answered") state = "answered";
        else if (judged === "unknown") uncertain = true;
        else sawMiss = true;
      }
    }
  }

  while (steps.length < RETRIEVAL_MAX_STEPS && visited.size < RETRIEVAL_MAX_PAGES && state !== "answered") {
    const next = pickCandidate(prompt, candidates, corpus, visited, input.domain);
    if (!next) break;
    visited.add(next);
    const opened = await openCandidate(next, input, corpus);
    if (opened.error && opened.page === null) {
      steps.push(step(next, steps.length === 0 ? "open" : "follow", opened.status, "unknown", "", TOKEN_OVERLAP_V1));
      return { prompt, state: "error", methodId: TOKEN_OVERLAP_V1, steps };
    }
    if (!opened.page) break;
    const judged = judge(prompt, opened.page);
    steps.push(step(opened.page.url, steps.length === 0 ? "open" : "follow", opened.page.status, opened.page.renderState, excerpt(opened.page), TOKEN_OVERLAP_V1));
    absorbLinks(opened.page, candidates, input.domain);
    if (judged === "answered") {
      state = "answered";
      break;
    }
    if (judged === "unknown") uncertain = true;
    else sawMiss = true;
  }

  if (state !== "answered") {
    if (uncertain) state = "unknown";
    else if (sawMiss) state = "not_observed";
    else state = "unknown";
  }
  return { prompt, state, methodId, steps };
}

function judge(prompt: string, page: RetrievalPage): "answered" | "unknown" | "miss" {
  if (page.textStored === false) return "unknown";
  if (overlap(prompt, page.rawText) >= ANSWER_THRESHOLD) return "answered";
  if (page.renderedText && overlap(prompt, page.renderedText) >= ANSWER_THRESHOLD) return "answered";
  if (page.renderState === "rendered" && !page.renderedText) return "unknown";
  return "miss";
}

async function openCandidate(
  url: string,
  input: {
    domain: string;
    fetchPage?: (url: string) => Promise<{ status: number; headers: Record<string, string>; body: string }>;
    lookup?: DnsLookup;
  },
  corpus: Map<string, RetrievalPage>,
): Promise<{ page: RetrievalPage | null; status: number | null; error: string | null }> {
  const key = canonicalizeUrl(url) ?? url;
  const stored = corpus.get(key);
  if (stored) return { page: stored, status: stored.status, error: null };
  if (!input.fetchPage || !input.lookup) return { page: null, status: null, error: null };
  if (!sameSite(url, input.domain)) return { page: null, status: null, error: "Off-site URL was not fetched." };
  const opened = await openSameSite({ url, allowedHost: input.domain, lookup: input.lookup, fetchPage: input.fetchPage });
  if (opened.error) return { page: null, status: opened.status, error: opened.error };
  const page: RetrievalPage = {
    url: opened.finalUrl,
    status: opened.status ?? 0,
    renderState: "raw",
    rawText: visibleText(opened.body),
    renderedText: null,
    headings: [],
    links: navigableLinks(opened.body, opened.finalUrl, input.domain),
    fromSitemap: false,
    html: opened.body,
  };
  corpus.set(canonicalizeUrl(page.url) ?? page.url, page);
  return { page, status: page.status, error: null };
}

function candidateSet(pages: RetrievalPage[], sitemapUrls: string[], domain: string): Set<string> {
  const urls = new Set<string>();
  for (const page of pages) addUrl(urls, page.url, domain);
  for (const page of pages) {
    for (const link of page.links) addUrl(urls, link, domain);
    if (page.html) for (const link of navigableLinks(page.html, page.url, domain)) addUrl(urls, link, domain);
  }
  for (const url of sitemapUrls) addUrl(urls, url, domain);
  return urls;
}

function absorbLinks(page: RetrievalPage, candidates: Set<string>, domain: string) {
  for (const link of page.links) addUrl(candidates, link, domain);
  if (page.html) for (const link of navigableLinks(page.html, page.url, domain)) addUrl(candidates, link, domain);
}

export function navigableLinks(html: string, pageUrl: string, domain: string): string[] {
  const $ = cheerio.load(html);
  const blocked = new Set<string>();
  $("form").each((_, form) => {
    const method = ($(form).attr("method") ?? "get").toLowerCase();
    const action = $(form).attr("action");
    if (!action || method === "get") return;
    const absolute = requestUrl(action, pageUrl);
    if (absolute) blocked.add(canonicalizeUrl(absolute) ?? absolute);
  });
  const links: string[] = [];
  $("a[href]").each((_, anchor) => {
    const href = $(anchor).attr("href");
    if (!href || href.startsWith("#") || href.toLowerCase().startsWith("javascript:")) return;
    const absolute = requestUrl(href, pageUrl);
    if (!absolute || !sameSite(absolute, domain)) return;
    const key = canonicalizeUrl(absolute) ?? absolute;
    if (blocked.has(key)) return;
    links.push(absolute);
  });
  return links;
}

function addUrl(urls: Set<string>, raw: string, domain: string) {
  const absolute = requestUrl(raw) ?? raw;
  if (!sameSite(absolute, domain)) return;
  urls.add(canonicalizeUrl(absolute) ?? absolute);
}

function pickCandidate(prompt: string, candidates: Set<string>, corpus: Map<string, RetrievalPage>, visited: Set<string>, domain: string): string | null {
  let best: { url: string; score: number } | null = null;
  for (const url of candidates) {
    if (!sameSite(url, domain) || visited.has(url)) continue;
    const page = corpus.get(url);
    const label = `${url} ${(page?.headings ?? []).join(" ")}`;
    const score = overlap(prompt, label);
    if (!best || score > best.score) best = { url, score };
  }
  return best?.url ?? null;
}

function overlap(prompt: string, text: string): number {
  const need = tokens(prompt);
  if (need.length === 0) return 0;
  const have = new Set(tokens(text));
  const hit = need.filter((token) => have.has(token)).length;
  return hit / need.length;
}

function tokens(text: string): string[] {
  const seen = new Set<string>();
  for (const token of text.toLowerCase().split(/[^a-z0-9]+/)) {
    if (token.length < 3 || STOP.has(token)) continue;
    seen.add(token);
  }
  return [...seen];
}

function excerpt(page: RetrievalPage): string {
  const source = page.renderedText ?? page.rawText;
  return source.slice(0, RETRIEVAL_EXCERPT_CHARS);
}

function step(
  url: string,
  action: RetrievalStep["action"],
  status: number | null,
  renderState: RetrievalStep["renderState"],
  text: string,
  methodId: string,
): RetrievalStep {
  return { url, action, status, renderState, excerpt: text.slice(0, RETRIEVAL_EXCERPT_CHARS), methodId };
}
