export type QueryBrandClass = "own" | "competitor" | "nonbrand";

export function compactBrand(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, "");
}

export function brandTokens(value: string): string[] {
  return value
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .map((token) => token.trim())
    .filter((token) => token.length > 0);
}

export function domainBrandLabel(domain: string): string {
  const host = domain.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").split("/")[0] ?? "";
  return host.split(".")[0] ?? "";
}

/** Full name and full domain label. Short shared prefixes such as "riverbend" are not terms. */
export function defaultOwnBrandTerms(name: string, primaryDomain: string): string[] {
  const terms = [name.trim(), domainBrandLabel(primaryDomain)].filter((term) => compactBrand(term).length >= 4);
  return [...new Set(terms)];
}

export function defaultCompetitorBrandTerms(
  domains: readonly string[],
  niche?: { seedKeywords?: readonly string[] | null; businessSummary?: string | null },
): string[] {
  const words = nicheWords(niche);
  const terms = domains
    .map(domainBrandLabel)
    .filter((term) => compactBrand(term).length >= 4 && !madeOfNicheWords(term, words));
  return [...new Set(terms)];
}

/** Report highlights use only terms a person saved. Domain defaults stay off that list. */
export function explicitCompetitorBrandTerms(terms: readonly string[] | null | undefined): string[] {
  return [...(terms ?? [])];
}

function nicheWords(niche?: { seedKeywords?: readonly string[] | null; businessSummary?: string | null }): string[] {
  const raw = [...(niche?.seedKeywords ?? []), niche?.businessSummary ?? ""].join(" ");
  return [...new Set(brandTokens(raw).filter((word) => word.length >= 3))];
}

function madeOfNicheWords(term: string, words: readonly string[]): boolean {
  if (words.length === 0) return false;
  const compact = compactBrand(term);
  if (!compact) return false;
  const sorted = [...words].sort((left, right) => right.length - left.length);
  function cover(rest: string): boolean {
    if (rest.length === 0) return true;
    return sorted.some((word) => rest.startsWith(word) && cover(rest.slice(word.length)));
  }
  return cover(compact);
}

function termMatches(query: string, term: string): boolean {
  const queryCompact = compactBrand(query);
  const termCompact = compactBrand(term);
  if (queryCompact.length < 4 || termCompact.length < 4) return false;
  if (queryCompact.includes(termCompact) || termCompact === queryCompact) return true;
  const queryTokens = brandTokens(query);
  const termTokens = brandTokens(term);
  if (queryTokens.length < 2 || termTokens.length < 2) return false;
  const shorter = queryTokens.length <= termTokens.length ? queryTokens : termTokens;
  const longer = shorter === queryTokens ? termTokens : queryTokens;
  for (let index = 0; index <= longer.length - shorter.length; index += 1) {
    if (shorter.every((token, offset) => longer[index + offset] === token)) return true;
  }
  return false;
}

export function classifyQueryBrand(query: string, ownTerms: readonly string[], competitorTerms: readonly string[]): QueryBrandClass {
  if (competitorTerms.some((term) => termMatches(query, term))) return "competitor";
  if (ownTerms.some((term) => termMatches(query, term))) return "own";
  return "nonbrand";
}
