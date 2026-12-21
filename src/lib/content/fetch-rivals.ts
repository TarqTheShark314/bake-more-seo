import { lookup } from "node:dns/promises";
import * as cheerio from "cheerio";
import { APPLE_PIE_PAGES, swapApplePie } from "@/lib/content/fixtures";
import { resolveDataForSeoConfig } from "@/lib/dataforseo/config";
import { assessUrl, pinnedDispatcher, type DnsLookup } from "@/lib/net/ssrf";

export type { DnsLookup };

export type FetchedRival = {
  url: string;
  fetchStatus: "ok" | "failed";
  title: string | null;
  h2: string[];
  h3: string[];
  visibleText: string;
};

type FetchLike = (input: string, init?: RequestInit & { dispatcher?: unknown }) => Promise<Response>;

const USER_AGENT = "BakeMorePies-ContentBrief/1.0";
const FETCH_TIMEOUT_MS = 8_000;
const MAX_REDIRECTS = 3;
const MAX_IN_FLIGHT = 4;
const MAX_BYTES = 500_000;

function failed(url: string): FetchedRival {
  return { url, fetchStatus: "failed", title: null, h2: [], h3: [], visibleText: "" };
}

function fixtureFor(url: string, keyword: string): FetchedRival | null {
  let pathname = "";
  try {
    pathname = new URL(url).pathname.replace(/\/+$/, "");
  } catch {
    return null;
  }
  const page = APPLE_PIE_PAGES.find((item) => pathname === `/${item.path}`);
  if (!page) return null;
  const title = swapApplePie(page.title, keyword);
  const h2a = swapApplePie(page.h2a, keyword);
  const h2b = swapApplePie(page.h2b, keyword);
  const body = swapApplePie(page.body, keyword);
  const html = `<!DOCTYPE html><html><head><title>${title}</title></head><body><h1>${title}</h1><h2>${h2a}</h2><h2>${h2b}</h2><p>${body}</p></body></html>`;
  return parseHtml(url, html);
}

export function parseHtml(url: string, html: string): FetchedRival {
  const $ = cheerio.load(html);
  $("script, style, noscript, svg, nav, footer, form").remove();
  const textOf = (element: unknown) => $(element as never).text().replace(/\s+/g, " ").trim();
  const h2 = $("h2").toArray().map(textOf).filter(Boolean).slice(0, 40);
  const h3 = $("h3").toArray().map(textOf).filter(Boolean).slice(0, 40);
  const titleTag = $("title").first().text().replace(/\s+/g, " ").trim();
  const h1 = $("h1").first().text().replace(/\s+/g, " ").trim();
  const visible = $("h1, h2, h3, p, li")
    .toArray()
    .filter((element) => {
      const parent = $(element).parent();
      const name = parent.prop("tagName");
      return name !== "H1" && name !== "H2" && name !== "H3" && name !== "P" && name !== "LI";
    })
    .map(textOf)
    .filter(Boolean);
  return {
    url,
    fetchStatus: "ok",
    title: titleTag || h1 || null,
    h2,
    h3,
    visibleText: visible.join("\n"),
  };
}

async function readCap(response: Response): Promise<string> {
  const reader = response.body?.getReader();
  if (!reader) return "";
  const chunks: Uint8Array[] = [];
  let received = 0;
  while (received < MAX_BYTES) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;
    const room = MAX_BYTES - received;
    const slice = value.byteLength > room ? value.subarray(0, room) : value;
    chunks.push(slice);
    received += slice.byteLength;
    if (value.byteLength > room) {
      await reader.cancel().catch(() => undefined);
      break;
    }
  }
  const bytes = new Uint8Array(received);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder("utf-8", { fatal: false }).decode(bytes);
}

async function fetchOne(url: string, fetchImpl: FetchLike, lookupImpl: DnsLookup): Promise<FetchedRival> {
  const signal = AbortSignal.timeout(FETCH_TIMEOUT_MS);
  let current = url;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    const decision = await assessUrl(current, lookupImpl);
    if (!decision.ok) return failed(url);
    const dispatcher = pinnedDispatcher(decision.addresses);
    let response: Response;
    try {
      response = await fetchImpl(current, {
        method: "GET",
        redirect: "manual",
        headers: { "User-Agent": USER_AGENT, Accept: "text/html,application/xhtml+xml" },
        signal,
        dispatcher,
      });
    } catch {
      return failed(url);
    } finally {
      await dispatcher.close();
    }
    if (response.status >= 300 && response.status < 400) {
      if (hop === MAX_REDIRECTS) return failed(url);
      const location = response.headers.get("location");
      if (!location) return failed(url);
      try {
        current = new URL(location, current).toString();
      } catch {
        return failed(url);
      }
      continue;
    }
    if (response.status !== 200) return failed(url);
    const contentType = response.headers.get("content-type");
    const parseable = !contentType || contentType.includes("text/html") || contentType.includes("application/xhtml+xml");
    if (!parseable) return failed(url);
    const html = await readCap(response);
    return parseHtml(url, html);
  }
  return failed(url);
}

async function mapPool<T, R>(items: T[], limit: number, worker: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  async function run() {
    while (next < items.length) {
      const index = next;
      next += 1;
      const item = items[index];
      if (item === undefined) return;
      results[index] = await worker(item);
    }
  }
  const workers = Array.from({ length: Math.min(limit, items.length) }, () => run());
  await Promise.all(workers);
  return results;
}

export async function fetchRivalPages(
  urls: string[],
  options?: { mode?: "mock" | "live"; keyword?: string; fetchImpl?: FetchLike; lookupImpl?: DnsLookup },
): Promise<FetchedRival[]> {
  const mode = options?.mode ?? (resolveDataForSeoConfig(process.env).mode === "live" ? "live" : "mock");
  const keyword = options?.keyword ?? "apple pie";
  if (mode !== "live") {
    return urls.map((url) => fixtureFor(url, keyword) ?? failed(url));
  }
  const fetchImpl = options?.fetchImpl ?? fetch;
  const lookupImpl = options?.lookupImpl ?? ((hostname: string) => lookup(hostname, { all: true, verbatim: true }));
  return mapPool(urls, MAX_IN_FLIGHT, (url) => fetchOne(url, fetchImpl, lookupImpl));
}
