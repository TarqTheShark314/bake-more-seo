import { DomainError } from "@/lib/domains";
import { normalizeComparableHost } from "@/lib/gsc/match";

export function parseGscProperty(raw: string): string | null {
  const value = raw.trim();
  if (!value) return null;
  if (value.length > 200) throw new DomainError("Search Console property must be 200 characters or fewer.");
  if (/\s/.test(value)) throw new DomainError("Search Console property cannot contain spaces.");
  if (value.toLowerCase().startsWith("sc-domain:")) {
    const host = normalizeComparableHost(value.slice("sc-domain:".length));
    if (!host) throw new DomainError("Search Console property must be sc-domain:host or an http(s) URL prefix.");
    return `sc-domain:${host}`;
  }
  if (!/^https?:\/\//i.test(value)) {
    throw new DomainError("Search Console property must be sc-domain:host or an http(s) URL prefix.");
  }
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new DomainError("Search Console property must be sc-domain:host or an http(s) URL prefix.");
  }
  if ((url.protocol !== "http:" && url.protocol !== "https:") || !url.hostname) {
    throw new DomainError("Search Console property must be sc-domain:host or an http(s) URL prefix.");
  }
  return value;
}
