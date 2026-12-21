import { domainToASCII } from "node:url";

const HOST = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

/** Common multi-label public suffixes so eTLD+1 stays the registrable site. */
const MULTI_LABEL_SUFFIXES = new Set([
  "ac.uk",
  "co.uk",
  "gov.uk",
  "ltd.uk",
  "me.uk",
  "net.uk",
  "org.uk",
  "plc.uk",
  "com.au",
  "edu.au",
  "gov.au",
  "net.au",
  "org.au",
  "co.nz",
  "govt.nz",
  "net.nz",
  "org.nz",
  "co.za",
  "net.za",
  "org.za",
  "web.za",
  "com.br",
  "com.mx",
  "ac.jp",
  "co.jp",
  "ne.jp",
  "or.jp",
  "co.in",
  "net.in",
  "org.in",
  "com.sg",
  "com.hk",
  "co.kr",
  "com.tr",
  "com.tw",
  "com.ar",
  "com.co",
  "co.il",
  "com.pe",
]);

export type RankedGscProperties = {
  root: string | null;
  /** Same registrable domain, best property first. */
  matched: string[];
  /** Top similar properties when nothing shares the registrable domain. At most 5. */
  closest: string[];
  other: string[];
  preselect: string | null;
};

const CLOSEST_LIMIT = 5;
const CLOSEST_MIN_SCORE = 40;

/**
 * Lowercase host, strip protocol, www, port, path, and a trailing dot.
 * Unicode names become punycode. Returns null when the host is not a domain.
 */
export function normalizeComparableHost(raw: string): string | null {
  let value = raw.trim().toLowerCase();
  if (!value) return null;
  if (value.startsWith("sc-domain:")) value = value.slice("sc-domain:".length);
  value = value.replace(/^[a-z][a-z0-9+.-]*:\/\//, "");
  value = value.split(/[/?#]/)[0] ?? value;
  value = value.replace(/:\d+$/, "");
  value = value.replace(/\.+$/, "");
  if (!value) return null;
  let ascii = "";
  try {
    ascii = domainToASCII(value);
  } catch {
    ascii = "";
  }
  let host = (ascii || value).toLowerCase().replace(/\.+$/, "");
  if (host.startsWith("www.")) host = host.slice("www.".length);
  if (!HOST.test(host)) return null;
  return host;
}

export function registrableDomain(host: string): string {
  const labels = host.split(".").filter(Boolean);
  if (labels.length <= 2) return labels.join(".");
  const lastTwo = labels.slice(-2).join(".");
  if (MULTI_LABEL_SUFFIXES.has(lastTwo)) return labels.slice(-3).join(".");
  return lastTwo;
}

type ParsedProperty = {
  kind: "domain" | "url";
  host: string;
  https: boolean;
  path: string;
};

function parseListedProperty(site: string): ParsedProperty | null {
  const trimmed = site.trim();
  if (trimmed.toLowerCase().startsWith("sc-domain:")) {
    const host = normalizeComparableHost(trimmed.slice("sc-domain:".length));
    if (!host) return null;
    return { kind: "domain", host, https: true, path: "" };
  }
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  const host = normalizeComparableHost(url.hostname);
  if (!host) return null;
  return { kind: "url", host, https: url.protocol === "https:", path: url.pathname.replace(/\/+$/, "") };
}

function sameRegistrable(host: string, registrable: string): boolean {
  return host === registrable || host.endsWith(`.${registrable}`);
}

type Classified = ParsedProperty & { site: string; tier: number; strong: boolean };

function classify(site: string, root: string, registrable: string): Classified | null {
  const parsed = parseListedProperty(site);
  if (!parsed || !sameRegistrable(parsed.host, registrable)) return null;
  if (parsed.kind === "domain" && parsed.host === root) return { ...parsed, site, tier: 0, strong: true };
  if (parsed.kind === "domain") return { ...parsed, site, tier: 1, strong: false };
  const apex = parsed.host === root;
  if (apex && parsed.path === "") return { ...parsed, site, tier: parsed.https ? 2 : 3, strong: true };
  if (apex) return { ...parsed, site, tier: 4, strong: false };
  return { ...parsed, site, tier: 5, strong: false };
}

function preference(row: Classified): number {
  if (!row.strong) return 9;
  if (row.kind === "domain") return 0;
  const www = /:\/\/www\./i.test(row.site);
  if (row.https && !www) return 1;
  if (row.https) return 2;
  return 3;
}

/** sc-domain for the root, otherwise the https apex, then www, then http. */
function preselectSite(matched: Classified[]): string | null {
  const strong = matched.filter((row) => preference(row) < 9);
  if (strong.length === 0) return null;
  strong.sort((a, b) => preference(a) - preference(b) || a.site.localeCompare(b.site));
  return strong[0]?.site ?? null;
}

function brandLabel(host: string): string {
  return registrableDomain(host).split(".")[0] ?? host;
}

function compactLabel(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]/g, "");
}

function projectTokens(projectName: string | null | undefined): string[] {
  if (!projectName) return [];
  const stop = new Set(["the", "and", "inc", "llc", "ltd", "company", "group"]);
  const tokens = projectName
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((part) => part.length >= 4 && !stop.has(part));
  return [...new Set(tokens)];
}

function sharedPrefixLength(left: string, right: string): number {
  const limit = Math.min(left.length, right.length);
  let index = 0;
  while (index < limit && left[index] === right[index]) index += 1;
  return index;
}

function editDistance(left: string, right: string): number {
  if (left === right) return 0;
  if (left.length === 0) return right.length;
  if (right.length === 0) return left.length;
  const row = new Array<number>(right.length + 1);
  for (let column = 0; column <= right.length; column += 1) row[column] = column;
  for (let i = 1; i <= left.length; i += 1) {
    let previous = row[0] ?? 0;
    row[0] = i;
    for (let j = 1; j <= right.length; j += 1) {
      const current = row[j] ?? 0;
      const cost = left[i - 1] === right[j - 1] ? 0 : 1;
      row[j] = Math.min((row[j - 1] ?? 0) + 1, current + 1, previous + cost);
      previous = current;
    }
  }
  return row[right.length] ?? 0;
}

function closestScore(host: string, root: string, tokens: readonly string[]): number {
  const brand = compactLabel(brandLabel(host));
  const rootBrand = compactLabel(brandLabel(root));
  if (!brand || !rootBrand) return 0;
  let score = 0;
  if (brand === rootBrand) score += 100;
  else {
    const distance = editDistance(brand, rootBrand);
    const limit = Math.max(brand.length, rootBrand.length);
    if (distance > 0 && distance <= 2 && distance / limit <= 0.34) score += 80 - distance * 5;
    const prefix = sharedPrefixLength(brand, rootBrand);
    if (prefix >= 5) score += prefix * 2;
    if (brand.startsWith(rootBrand) || rootBrand.startsWith(brand)) score += 30;
  }
  const labels = host.split(".").map(compactLabel);
  if (labels.length > 2 && (labels.includes(rootBrand) || tokens.some((token) => labels.includes(compactLabel(token))))) score += 25;
  let tokenHits = 0;
  for (const token of tokens) {
    const compact = compactLabel(token);
    if (compact.length >= 4 && (brand.includes(compact) || labels.includes(compact))) tokenHits += 1;
  }
  score += tokenHits * 15;
  const joined = compactLabel(tokens.join(""));
  if (joined.length >= 6 && (brand.includes(joined) || joined.includes(brand))) score += 20;
  return score;
}

/**
 * Exact `sc-domain:<root>` first, then other domain properties on the same
 * registrable domain, then URL prefixes (https before http, apex before
 * subpaths and other subdomains). When several apex or www or sc-domain
 * variants match, preselect sc-domain, otherwise the https apex.
 * When nothing shares the registrable domain, `closest` is up to five
 * similar properties (TLD, brand, name tokens, subdomain). The rest stay in `other`.
 */
export function rankGscProperties(
  projectDomain: string,
  sites: readonly string[],
  options?: { projectName?: string | null },
): RankedGscProperties {
  const unique: string[] = [];
  for (const site of sites) {
    if (!unique.includes(site)) unique.push(site);
  }
  const root = normalizeComparableHost(projectDomain);
  if (!root) return { root: null, matched: [], closest: [], other: unique, preselect: null };
  const registrable = registrableDomain(root);
  const matched: Classified[] = [];
  const unmatched: string[] = [];
  for (const site of unique) {
    const row = classify(site, root, registrable);
    if (row) matched.push(row);
    else unmatched.push(site);
  }
  matched.sort(
    (a, b) =>
      a.tier - b.tier ||
      Number(b.https) - Number(a.https) ||
      a.path.length - b.path.length ||
      a.path.localeCompare(b.path) ||
      a.host.localeCompare(b.host) ||
      a.site.localeCompare(b.site),
  );
  const preselect = preselectSite(matched);
  if (matched.length > 0) {
    return { root, matched: matched.map((row) => row.site), closest: [], other: unmatched, preselect };
  }
  const tokens = projectTokens(options?.projectName);
  const scored = unmatched
    .map((site) => {
      const parsed = parseListedProperty(site);
      return { site, score: parsed ? closestScore(parsed.host, root, tokens) : 0 };
    })
    .filter((row) => row.score >= CLOSEST_MIN_SCORE)
    .sort((a, b) => b.score - a.score || a.site.localeCompare(b.site));
  const closest = scored.slice(0, CLOSEST_LIMIT).map((row) => row.site);
  const closestSet = new Set(closest);
  return { root, matched: [], closest, other: unmatched.filter((site) => !closestSet.has(site)), preselect: null };
}
