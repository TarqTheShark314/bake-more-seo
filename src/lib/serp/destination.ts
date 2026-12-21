/**
 * Google country hosts: google.com, google.de, google.co.uk, google.com.au, and their subdomains.
 * The host alone is not a redirect.
 */
function isGoogleHost(hostname: string): boolean {
  const host = hostname.replace(/\.$/, "").toLowerCase();
  return /(?:^|\.)google\.(?:[a-z]{2,3}\.[a-z]{2}|[a-z]{2,3})$/.test(host);
}

function isRedirectPath(pathname: string): boolean {
  const path = pathname.toLowerCase();
  return path === "/url" || path === "/goto" || path === "/aclk";
}

/** True when the URL is still a Google /url, /goto, or /aclk wrapper. */
export function isGoogleRedirectUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return isGoogleHost(parsed.hostname) && isRedirectPath(parsed.pathname);
  } catch {
    return false;
  }
}

/**
 * If `url` is a Google /url, /goto, or /aclk redirect, return the http(s) destination.
 * An unreadable redirect returns the host and path only, so ved, usg, sig, and ei stay off the result.
 * Any other URL, including a stored rank or SERP URL that is not a Google redirect, is returned unchanged.
 */
export function organicDestination(url: string): string {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return url;
  }
  if (!isGoogleHost(parsed.hostname) || !isRedirectPath(parsed.pathname)) return url;
  const param = parsed.searchParams.get("url") ?? parsed.searchParams.get("q") ?? parsed.searchParams.get("adurl");
  if (param) {
    const destination = /^https?:\/\//i.test(param) ? param : safeDecode(param);
    if (/^https?:\/\//i.test(destination)) {
      try {
        const target = new URL(destination);
        if (!target.username && !target.password && !isGoogleHost(target.hostname)) return target.toString();
      } catch {
        // The redirect parameter was not a usable http(s) URL.
      }
    }
  }
  return `${parsed.origin}${parsed.pathname}`;
}

/**
 * Rank and content rows. A google.com/goto link that still has no url, q, or adurl
 * uses the breadcrumb host. The vendor domain google.com is not a ranking domain.
 */
export function organicListing(input: { url: string | null; domain: string | null; breadcrumb: string | null }): {
  url: string | null;
  domain: string | null;
} {
  const resolved = input.url ? organicDestination(input.url) : null;
  if (resolved && isGoogleRedirectUrl(resolved)) {
    const fromBreadcrumb = breadcrumbTarget(input.breadcrumb);
    if (fromBreadcrumb) return { url: fromBreadcrumb.url, domain: fromBreadcrumb.host };
    return { url: resolved, domain: null };
  }
  return { url: resolved, domain: rankingDomain(input.domain, resolved) };
}

function rankingDomain(domain: string | null, url: string | null): string | null {
  if (domain && !isGoogleHostname(domain)) return domain;
  if (!url || isGoogleRedirectUrl(url)) return null;
  try {
    const host = new URL(url).hostname.replace(/^www\./, "").toLowerCase();
    if (!host.includes(".") || isGoogleHostname(host)) return null;
    return host;
  } catch {
    return null;
  }
}

function isGoogleHostname(value: string): boolean {
  const host = value.replace(/^www\./, "").replace(/\.$/, "").toLowerCase();
  return isGoogleRedirectUrl(`https://${host}/goto`);
}

/** Google's displayed breadcrumb often still names the site when url is a goto wrapper. */
function breadcrumbTarget(value: string | null): { host: string; url: string } | null {
  if (!value) return null;
  const first = value.split(/\s*(?:›|>|»)\s*/)[0]?.trim() ?? "";
  if (!first) return null;
  const withScheme = /^https?:\/\//i.test(first) ? first : `https://${first}`;
  try {
    const parsed = new URL(withScheme);
    const host = parsed.hostname.replace(/^www\./, "").toLowerCase();
    if (!host.includes(".") || isGoogleRedirectUrl(`https://${host}/goto`)) return null;
    const url = parsed.pathname && parsed.pathname !== "/" ? parsed.toString() : `https://${host}/`;
    return { host, url };
  } catch {
    return null;
  }
}

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}
