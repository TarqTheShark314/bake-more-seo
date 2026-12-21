import { textTokens } from "@/lib/projects/niche";

/** Seeds, limit, and market stored on a cached Labs task. The form reopens these, not the project defaults. */
export function storedKeywordQuery(params: unknown): {
  keywords: string[] | null;
  limit: number | null;
  marketKey: string | null;
} {
  if (!params || typeof params !== "object" || Array.isArray(params)) {
    return { keywords: null, limit: null, marketKey: null };
  }
  const record = params as Record<string, unknown>;
  const keywords = Array.isArray(record.keywords)
    ? record.keywords.filter((item): item is string => typeof item === "string" && item.trim().length > 0)
    : [];
  const limit = typeof record.limit === "number" && Number.isInteger(record.limit) && record.limit > 0 ? record.limit : null;
  const marketKey =
    typeof record.location_code === "number" && typeof record.language_code === "string" && record.language_code.length > 0
      ? `${record.location_code}:${record.language_code}`
      : null;
  return { keywords: keywords.length > 0 ? keywords : null, limit, marketKey };
}

/** Saved idea rows from a broad query, kept only when they contain every token of one seed. */
export function phraseMatchedIdeas<T extends { keyword: string }>(
  rows: readonly T[],
  seeds: readonly string[],
  lineage: "phrase-relevance" | "other" | "unknown",
): { rows: T[]; dropped: number } {
  if (lineage === "phrase-relevance") return { rows: [...rows], dropped: 0 };
  const groups = seeds
    .map((seed) => textTokens(seed).filter((token) => token.length >= 3))
    .filter((group) => group.length > 0);
  if (groups.length === 0) return { rows: [...rows], dropped: 0 };
  const kept = rows.filter((row) => {
    const tokens = new Set(textTokens(row.keyword));
    return groups.some((group) => group.every((token) => tokens.has(token)));
  });
  return { rows: kept, dropped: rows.length - kept.length };
}

/** Old idea caches predate phrase match and relevance order. Do not describe them as that query. */
export function ideasSortLineage(params: unknown): "phrase-relevance" | "other" | "unknown" {
  if (!params || typeof params !== "object" || Array.isArray(params)) return "unknown";
  const record = params as Record<string, unknown>;
  const phrase = record.closely_variants === true;
  const relevance = Array.isArray(record.order_by) && record.order_by.includes("relevance,desc");
  if (phrase && relevance) return "phrase-relevance";
  return "other";
}
