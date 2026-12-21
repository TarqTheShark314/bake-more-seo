import { normalizeDomain } from "@/lib/domains";
import type { CompetitorDomainRow } from "@/lib/dataforseo/types";

function host(value: string): string | null {
  try {
    return normalizeDomain(value);
  } catch {
    return null;
  }
}

function stem(domain: string): string {
  return host(domain)?.split(".")[0] ?? "";
}

function sharedPrefix(left: string, right: string): number {
  const length = Math.min(left.length, right.length);
  let index = 0;
  while (index < length && left[index] === right[index]) index += 1;
  return index;
}

/**
 * True when two hosts look alike because one stem contains the other or they share a long prefix.
 * riverbendcattlecompany.com and riverbendranch.com match. A shared-ranking domain does not.
 */
export function isNameSimilarDomain(primary: string, candidate: string): boolean {
  const left = stem(primary);
  const right = stem(candidate);
  if (left.length < 6 || right.length < 6) return false;
  if (left.includes(right) || right.includes(left)) return true;
  return sharedPrefix(left, right) >= 8;
}

/** Organic competitors from shared rankings. Name-similar domains and domains already saved are left out. */
export function selectSerpCompetitors(primary: string, rows: CompetitorDomainRow[], saved: readonly string[], blocked: readonly string[] = []): CompetitorDomainRow[] {
  const skip = new Set<string>();
  const primaryHost = host(primary);
  if (primaryHost) skip.add(primaryHost);
  for (const domain of [...saved, ...blocked]) {
    const normalized = host(domain);
    if (normalized) skip.add(normalized);
  }
  return rows.filter((row) => {
    const normalized = host(row.domain);
    if (!normalized || skip.has(normalized)) return false;
    if (isNameSimilarDomain(primary, normalized)) return false;
    return (row.intersections ?? 0) > 0;
  });
}
