import * as cheerio from "cheerio";
import { visibleTitle } from "@/lib/audits/title";
import type { CrawlHit, ParsedPage } from "@/lib/audits/types";
import { canonicalizeUrl, isSkippableAsset, requestUrl, sameSite } from "@/lib/audits/url";

export function canScorePage(hit: Pick<CrawlHit, "offHost" | "fetchFailed" | "jsRenderFailed" | "status">): boolean {
  return !hit.offHost && !hit.fetchFailed && !hit.jsRenderFailed && hit.status >= 200 && hit.status < 300;
}

export function parseHit(hit: CrawlHit, domain: string): ParsedPage {
  const contentType = hit.contentType.toLowerCase();
  const html = contentType.includes("html") || contentType.includes("xml") && hit.body.trim().startsWith("<!");
  const looksHtml = html || /^\s*<!doctype html/i.test(hit.body) || /^\s*<html/i.test(hit.body);
  const $ = looksHtml ? cheerio.load(hit.body) : null;
  const title = visibleTitle($?.("title").first().text() ?? "") || null;
  const metaDescription = clean($?.('meta[name="description"]').attr("content") ?? "") || null;
  const relPrev = relHref($, "prev");
  const relNext = relHref($, "next");
  const canonical = canonicalFrom($, hit.headers);
  const robotsMeta = `${$?.('meta[name="robots"]').attr("content") ?? ""} ${hit.headers["x-robots-tag"] ?? ""}`;
  const h1 = texts($, "h1");
  const h2 = texts($, "h2");
  const content = contentRoot($);
  const bodyText = clean(content?.text() ?? "");
  const words = bodyText.split(" ").filter(Boolean);
  const lead = clean(content?.find("p").first().text() ?? "");
  const ratioText = allVisibleText($);
  const internalLinks: string[] = [];
  const httpLinks: string[] = [];
  const externalLinks: string[] = [];
  const genericAnchors: string[] = [];
  $?.("a[href]").each((_, element) => {
    const href = $(element).attr("href");
    if (!href) return;
    const anchor = clean($(element).text()).toLowerCase();
    if (GENERIC_ANCHORS.has(anchor) && genericAnchors.length < 8) genericAnchors.push(anchor);
    const absolute = requestUrl(href, hit.finalUrl);
    if (!absolute) return;
    if (absolute.startsWith("http://")) httpLinks.push(absolute);
    const key = canonicalizeUrl(absolute);
    if (!key) return;
    if (!sameSite(key, domain)) {
      if (!isSkippableAsset(key) && externalLinks.length < 20 && !externalLinks.includes(key)) externalLinks.push(key);
      return;
    }
    internalLinks.push(key);
  });
  let imagesMissingAlt = 0;
  $?.("img").each((_, element) => {
    if ($(element).attr("alt") === undefined) imagesMissingAlt += 1;
  });
  const jsonLd: ParsedPage["jsonLd"] = [];
  $?.('script[type="application/ld+json"]').each((_, element) => {
    const raw = $(element).text().trim();
    if (!raw) return;
    try {
      jsonLd.push({ error: null, parsed: JSON.parse(raw) as unknown });
    } catch (error) {
      jsonLd.push({ error: error instanceof Error ? error.message : "Invalid JSON-LD", parsed: null });
    }
  });

  return {
    requestedUrl: hit.requestedUrl,
    finalUrl: hit.finalUrl,
    status: hit.status,
    redirectChain: hit.redirectChain,
    contentType: hit.contentType,
    offHost: hit.offHost,
    jsRendered: hit.jsRendered,
    jsRenderFailed: hit.jsRenderFailed,
    fromSitemap: hit.fromSitemap,
    fetchFailed: hit.fetchFailed,
    error: hit.error,
    https: hit.finalUrl.startsWith("https://"),
    html: looksHtml,
    title,
    metaDescription,
    canonical,
    relPrev,
    relNext,
    noindex: /noindex/i.test(robotsMeta),
    h1,
    h2,
    wordCount: words.length,
    leadWords: lead.split(" ").filter(Boolean).length,
    imagesMissingAlt,
    orderedSteps: $?.("ol li").length ?? 0,
    internalLinks,
    externalLinks,
    httpLinks,
    textCharacters: ratioText.length,
    htmlCharacters: hit.body.length,
    hsts: Boolean(hit.headers["strict-transport-security"]?.trim()),
    lastModified: headerValue(hit.headers, "last-modified"),
    hasMain: Boolean($?.("main").length),
    hasArticle: Boolean($?.("article").length),
    genericAnchors,
    jsonLd,
  };
}

const GENERIC_ANCHORS = new Set(["click here", "here", "read more", "learn more", "more", "link", "this", "this page"]);

function headerValue(headers: Record<string, string>, name: string): string | null {
  const found = Object.entries(headers).find(([key]) => key.toLowerCase() === name);
  const value = found?.[1]?.trim() ?? "";
  return value || null;
}

function texts($: cheerio.CheerioAPI | null, selector: string): string[] {
  if (!$) return [];
  const values: string[] = [];
  $(selector).each((_, element) => {
    const value = clean($(element).text());
    if (value) values.push(value);
  });
  return values;
}

/** Main content for word count: main, else every article, else body without chrome. */
function contentRoot($: cheerio.CheerioAPI | null) {
  if (!$) return null;
  const main = $("main").first();
  if (main.length > 0) return stripChrome(main.clone());
  const articles = $("article");
  if (articles.length > 0) {
    const wrap = $("<div></div>");
    articles.each((_, element) => {
      wrap.append($(element).clone());
    });
    return stripChrome(wrap);
  }
  const body = $("body");
  const root = body.length > 0 ? body.clone() : $.root().clone();
  return stripChrome(root);
}

function allVisibleText($: cheerio.CheerioAPI | null): string {
  if (!$) return "";
  const body = $("body");
  if (body.length > 0) {
    const root = body.clone();
    root.find("script, style, noscript").remove();
    return clean(root.text());
  }
  const root = $.root().clone();
  root.find("script, style, noscript").remove();
  return clean(root.text());
}

function stripChrome<T extends { find(selector: string): { remove(): unknown } }>(root: T): T {
  root.find("script, style, noscript, header, nav, footer").remove();
  return root;
}

function relHref($: cheerio.CheerioAPI | null, rel: string): string | null {
  const link = $?.(`link[rel~="${rel}"]`).attr("href")?.trim();
  if (link) return link;
  const anchor = $?.(`a[rel~="${rel}"]`).attr("href")?.trim();
  return anchor || null;
}

function canonicalFrom($: cheerio.CheerioAPI | null, headers: Record<string, string>): string | null {
  const href = $?.('link[rel="canonical"]').attr("href")?.trim();
  if (href) return href;
  const header = headers.link ?? headers.Link;
  if (!header) return null;
  const match = header.match(/<([^>]+)>\s*;\s*rel=["']?canonical/i);
  return match?.[1]?.trim() ?? null;
}

function clean(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}
