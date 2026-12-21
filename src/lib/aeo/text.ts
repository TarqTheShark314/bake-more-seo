/** First UTC day of the month, `YYYY-MM-DD`. */
export function monthStamp(date: Date): string {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1)).toISOString().slice(0, 10);
}

export function brandToken(domain: string): string {
  return domain.trim().toLowerCase().split(".")[0] ?? "";
}

/**
 * True when the text names the brand behind a domain.
 * Answers write brands with spaces or punctuation ("Riverbend Cattle Company"),
 * so riverbendcattlecompany.com must match that as well as the squashed form.
 */
export function mentionsBrand(text: string, domain: string): boolean {
  const token = brandToken(domain).replace(/[^a-z0-9]/g, "");
  if (token.length < 3) return containsWholeWord(text, token);
  const pattern = [...token].map((char) => char.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("[\\s\\-.&'’]?");
  return new RegExp(`(^|[^a-z0-9])${pattern}([^a-z0-9]|$)`).test(text.toLowerCase());
}

export function citationHost(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return "";
  try {
    const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    return new URL(withScheme).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return trimmed.toLowerCase().replace(/^www\./, "").split("/")[0] ?? "";
  }
}

export function containsWholeWord(text: string, token: string): boolean {
  const needle = token.trim().toLowerCase();
  if (!needle) return false;
  const escaped = needle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(^|[^a-z0-9])${escaped}([^a-z0-9]|$)`).test(text.toLowerCase());
}
