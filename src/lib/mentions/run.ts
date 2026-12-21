import { CACHE_TTL_MS } from "@/lib/cache/ttl";
import { estimateContentAnalysis } from "@/lib/cost/estimates";
import { readEnvelope } from "@/lib/dataforseo/normalize";
import { DomainError } from "@/lib/domains";
import { visibleCacheEntries } from "@/lib/research/live-cache";
import { outcomeFromCache, type QueryOutcome } from "@/lib/research/outcome";
import { PANEL_CACHE_SCAN } from "@/lib/research/panel-cache";
import { runCachedQuery } from "@/lib/research/run-query";
import type { ResearchContext } from "@/lib/research/service";
import type { Stores } from "@/lib/store/types";

export type BrandMention = {
  url: string;
  domain: string;
  title: string | null;
  snippet: string | null;
  publishedAt: string | null;
};

const LIMIT = 20;

export function brandQuery(raw: string, domain: string): string {
  const text = raw.trim().replace(/\s+/g, " ");
  if (text.length < 2 || text.length > 80) throw new DomainError("Enter the brand name customers use. It is not taken from the domain.");
  if (text.toLowerCase() === domain.toLowerCase()) throw new DomainError("The brand name is not the domain. Enter the name customers use.");
  return text;
}

function str(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

export function normalizeMentions(raw: unknown): { costUsd: number; rows: BrandMention[] } {
  const { costUsd, result } = readEnvelope(raw);
  const items = Array.isArray(result.items) ? result.items : [];
  const rows: BrandMention[] = [];
  for (const item of items) {
    if (!item || typeof item !== "object") continue;
    const record = item as Record<string, unknown>;
    const url = str(record.url);
    const domain = str(record.domain);
    if (!url || !domain) continue;
    rows.push({
      url,
      domain,
      title: str(record.title),
      snippet: str(record.snippet),
      publishedAt: str(record.date_published),
    });
  }
  return { costUsd, rows };
}

export function mentionTask(keyword: string) {
  return { keyword, search_mode: "as_is", limit: LIMIT, order_by: ["date_published,desc"] };
}

export async function runBrandMentions(
  ctx: ResearchContext,
  input: { projectId: string; domain: string; keyword: string; refresh: boolean },
): Promise<QueryOutcome<BrandMention>> {
  const keyword = brandQuery(input.keyword, input.domain);
  const task = mentionTask(keyword);
  return runCachedQuery({
    stores: ctx.stores,
    projectId: input.projectId,
    endpoint: "content.analysis_search",
    params: task,
    ttlMs: CACHE_TTL_MS["content.analysis_search"],
    estimateUsd: estimateContentAnalysis(LIMIT),
    budgetSource: ctx.budgetSource,
    refresh: input.refresh,
    now: ctx.now ?? new Date(),
    fetchVendor: async () => {
      const raw = await ctx.client.contentAnalysis({ ...task });
      const normalized = normalizeMentions(raw);
      return {
        raw,
        rows: normalized.rows,
        meta: { totalCount: normalized.rows.length, itemsCount: normalized.rows.length },
        costUsd: normalized.costUsd,
        dataSource: ctx.budgetSource,
      };
    },
  });
}

export async function loadBrandMentions(stores: Stores, projectId: string, keyword: string): Promise<QueryOutcome<BrandMention> | null> {
  const entries = visibleCacheEntries(await stores.cache.list(projectId, "content.analysis_search", PANEL_CACHE_SCAN));
  const matches = entries.filter((entry) => {
    const stored = entry.params && typeof entry.params === "object" ? (entry.params as { keyword?: unknown }).keyword : null;
    return stored === keyword;
  });
  matches.sort((a, b) => b.fetchedAt.getTime() - a.fetchedAt.getTime());
  const entry = matches[0];
  if (!entry) return null;
  return outcomeFromCache(entry, {
    cacheHit: false,
    stale: false,
    budgetBlocked: false,
    recorded: false,
    error: null,
    estimatedCostUsd: 0,
    costUsd: 0,
  });
}

export async function mentionHistory(stores: Stores, projectId: string): Promise<Array<{ keyword: string; fetchedAt: string; count: number | null }>> {
  const entries = visibleCacheEntries(await stores.cache.list(projectId, "content.analysis_search", PANEL_CACHE_SCAN));
  return entries
    .map((entry) => {
      const keyword = entry.params && typeof entry.params === "object" ? (entry.params as { keyword?: unknown }).keyword : null;
      return {
        keyword: typeof keyword === "string" ? keyword : "",
        fetchedAt: entry.fetchedAt.toISOString(),
        count: Array.isArray(entry.rows) ? entry.rows.length : null,
      };
    })
    .filter((row) => row.keyword)
    .sort((a, b) => b.fetchedAt.localeCompare(a.fetchedAt));
}
