export function canonicalizeUrl(raw: string, base?: string): string | null {
  return serializeUrl(raw, base, true);
}

/** Fetch form of a URL. Trailing slashes are preserved; dedupe uses canonicalizeUrl. */
export function requestUrl(raw: string, base?: string): string | null {
  return serializeUrl(raw, base, false);
}

export function hostKey(hostname: string): string {
  return hostname.toLowerCase().replace(/^www\./, "");
}

/**
 * Same document for inlinks and sitemap membership.
 * `canonicalizeUrl` keeps `www`; pages and links often disagree on that and on the trailing slash.
 */
export function documentKey(raw: string, base?: string): string | null {
  const canonical = canonicalizeUrl(raw, base);
  if (!canonical) return null;
  try {
    const url = new URL(canonical);
    url.hostname = hostKey(url.hostname);
    return url.toString();
  } catch {
    return canonical;
  }
}

export function sameSite(raw: string, domain: string): boolean {
  try {
    return hostKey(new URL(raw).hostname) === hostKey(domain);
  } catch {
    return false;
  }
}

/** Same host (www-insensitive) and path, ignoring trailing slashes. Query is ignored. */
export function sameDocumentPath(left: string, right: string): boolean {
  try {
    const a = new URL(left);
    const b = new URL(right);
    return hostKey(a.hostname) === hostKey(b.hostname) && slashlessPath(a.pathname) === slashlessPath(b.pathname);
  } catch {
    return false;
  }
}

/**
 * True when `pageUrl` is the clean path plus a query string.
 * Tracking and faceted parameters that canonicalize to that path are not a mismatch.
 */
export function isQueryVariantOf(pageUrl: string, canonicalUrl: string): boolean {
  try {
    const page = new URL(pageUrl);
    const canonical = new URL(canonicalUrl);
    if (!sameDocumentPath(pageUrl, canonicalUrl)) return false;
    return page.search.length > 0 && canonical.search.length === 0;
  } catch {
    return false;
  }
}

export function isSkippableAsset(raw: string): boolean {
  try {
    const path = new URL(raw).pathname;
    return /\.(pdf|jpg|jpeg|png|gif|webp|svg|zip|css|js|mjs|mp4|mp3|woff2?|ico|xml)$/i.test(path);
  } catch {
    return true;
  }
}

export function snippet(value: string, max = 240): string {
  const clean = value.replace(/\s+/g, " ").trim();
  if (clean.length <= max) return clean;
  return `${clean.slice(0, max - 1)}…`;
}

/** Tracking parameters that do not identify a different page. */
const TRACKING_PARAMS = new Set(["_pos", "_sid", "_ss", "_psq", "_v", "srsltid", "gclid", "fbclid", "mc_cid", "mc_eid", "igshid"]);

const SKIPPED_STORE_PATHS = [/^\/cart(?:\/|$)/i, /^\/account(?:\/|$)/i, /^\/customer_authentication(?:\/|$)/i, /^\/policies(?:\/|$)/i];

export function isSkippedStorePath(raw: string): boolean {
  try {
    const path = new URL(raw).pathname;
    return SKIPPED_STORE_PATHS.some((pattern) => pattern.test(path));
  } catch {
    return false;
  }
}

function isTrackingParam(key: string): boolean {
  const name = key.toLowerCase();
  return name.startsWith("utm_") || TRACKING_PARAMS.has(name);
}

function stripTrackingParams(url: URL): void {
  for (const key of [...url.searchParams.keys()]) {
    if (isTrackingParam(key)) url.searchParams.delete(key);
  }
}

/** A second ? in one URL is a join bug. Later pairs belong in the query string. */
export function repairDoubleQuery(raw: string): string {
  const split = raw.indexOf("?");
  if (split < 0) return raw;
  return `${raw.slice(0, split + 1)}${raw.slice(split + 1).replaceAll("?", "&")}`;
}

function serializeUrl(raw: string, base: string | undefined, stripSlash: boolean): string | null {
  try {
    const url = new URL(repairDoubleQuery(raw), base ? repairDoubleQuery(base) : undefined);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    url.hash = "";
    url.hostname = url.hostname.toLowerCase();
    if ((url.protocol === "https:" && url.port === "443") || (url.protocol === "http:" && url.port === "80")) {
      url.port = "";
    }
    stripTrackingParams(url);
    if (stripSlash && url.pathname.length > 1) url.pathname = slashlessPath(url.pathname);
    return uppercasePercents(url.toString());
  } catch {
    return null;
  }
}

function slashlessPath(pathname: string): string {
  if (pathname.length <= 1) return pathname || "/";
  return pathname.replace(/\/+$/, "") || "/";
}

function uppercasePercents(value: string): string {
  return value.replace(/%[0-9a-f]{2}/gi, (token) => token.toUpperCase());
}
