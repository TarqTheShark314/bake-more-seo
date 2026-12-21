import { citationHost } from "@/lib/aeo/text";

/** Every distinct source an answer cited. Rows saved before cited_urls existed fall back to the single cited_url. */
export function answerCitations(row: { citedUrl: string | null; citedUrls?: readonly string[] | null }): string[] {
  const list = row.citedUrls && row.citedUrls.length > 0 ? row.citedUrls : row.citedUrl ? [row.citedUrl] : [];
  return [...new Set(list)];
}

export function citesHost(row: { citedUrl: string | null; citedUrls?: readonly string[] | null }, host: string | null): boolean {
  if (!host) return false;
  return answerCitations(row).some((url) => citationHost(url) === host);
}
