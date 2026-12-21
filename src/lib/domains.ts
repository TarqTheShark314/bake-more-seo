const HOSTNAME = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

export class DomainError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DomainError";
  }
}

/** Strip protocol, path, port, and a leading www. Lowercase the host. */
export function normalizeDomain(raw: string): string {
  let value = raw.trim().toLowerCase();
  if (!value) throw new DomainError("Domain is required.");
  value = value.replace(/^https?:\/\//, "");
  value = value.split("/")[0] ?? value;
  value = value.split("?")[0] ?? value;
  value = value.replace(/:\d+$/, "");
  value = value.replace(/\.$/, "");
  value = value.replace(/^www\./, "");
  if (!HOSTNAME.test(value)) {
    throw new DomainError(`"${raw.trim()}" is not a domain. Use a host like example.com, without a path.`);
  }
  return value;
}

/** Domain without a scheme, or an absolute page URL. www is stripped. Query and hash are dropped. */
export function parseBacklinkTarget(raw: string): { target: string; kind: "domain" | "page" } {
  const trimmed = raw.trim();
  if (!trimmed) throw new DomainError("Enter a domain or a page URL.");
  if (/^(javascript|data):/i.test(trimmed)) throw new DomainError("Enter a domain like example.com or a page URL.");
  const hasScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed);
  if (hasScheme && !/^https?:\/\//i.test(trimmed)) throw new DomainError("Use http or https for a page URL.");
  let url: URL;
  try {
    url = new URL(hasScheme ? trimmed : `https://${trimmed}`);
  } catch {
    throw new DomainError("Enter a domain like example.com or a page URL.");
  }
  if (url.username || url.password) throw new DomainError("Enter a domain like example.com or a page URL.");
  const host = normalizeDomain(url.hostname);
  let decoded = url.pathname;
  try {
    decoded = decodeURIComponent(url.pathname);
  } catch {
    throw new DomainError("Enter a domain like example.com or a page URL.");
  }
  const segments = decoded
    .replace(/\/+$/, "")
    .split("/")
    .filter(Boolean)
    .map((segment) => encodeURIComponent(segment.toLowerCase()));
  if (segments.length === 0) return { target: host, kind: "domain" };
  const scheme = url.protocol === "http:" ? "http" : "https";
  return { target: `${scheme}://${host}/${segments.join("/")}`, kind: "page" };
}

export function normalizeKeyword(raw: string): string {
  const value = raw.trim().toLowerCase().replace(/\s+/g, " ");
  if (!value) throw new DomainError("Keyword is empty.");
  if (value.length > 80) throw new DomainError(`"${value.slice(0, 40)}…" is longer than 80 characters.`);
  if (value.split(" ").length > 10) throw new DomainError(`"${value}" has more than 10 words.`);
  return value;
}

export function parseKeywordList(raw: string, max: number): string[] {
  const parts = raw
    .split(/[\n,]/)
    .map((part) => part.trim())
    .filter(Boolean);
  if (parts.length === 0) throw new DomainError("Enter at least one keyword.");
  if (parts.length > max) throw new DomainError(`Enter at most ${max} keywords per run.`);
  const keywords = parts.map(normalizeKeyword);
  return [...new Set(keywords)].sort();
}
