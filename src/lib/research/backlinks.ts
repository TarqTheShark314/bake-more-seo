import { CACHE_TTL_MS, isFresh, type BacklinksEndpointId } from "@/lib/cache/ttl";
import { estimateBacklinks } from "@/lib/cost/estimates";
import { normalizeBacklinkSummary, normalizeBacklinks, normalizeReferringDomains } from "@/lib/dataforseo/normalize";
import { backlinkListTask, backlinkReferringTask, backlinkSummaryTask } from "@/lib/dataforseo/tasks";
import type { BacklinkRow, BacklinkSummaryRow, ReferringDomainRow } from "@/lib/dataforseo/types";
import { VendorError } from "@/lib/dataforseo/types";
import { visibleCacheEntries } from "@/lib/research/live-cache";
import { outcomeFromCache, type QueryOutcome } from "@/lib/research/outcome";
import { PANEL_CACHE_SCAN } from "@/lib/research/panel-cache";
import { runParallelCached, type ParallelCall } from "@/lib/research/parallel";
import type { ResearchContext } from "@/lib/research/service";
import type { CacheEntry, Stores } from "@/lib/store/types";

export type BacklinkPanels = {
  summary: QueryOutcome<BacklinkSummaryRow> | null;
  referring: QueryOutcome<ReferringDomainRow> | null;
  links: QueryOutcome<BacklinkRow> | null;
};

function interactive(params: unknown): boolean {
  if (!params || typeof params !== "object" || Array.isArray(params)) return false;
  const record = params as Record<string, unknown>;
  if (typeof record.offset === "number" && record.offset > 0) return false;
  if (typeof record.limit === "number" && record.limit >= 1000) return false;
  return true;
}

function targetOf(params: unknown): string | null {
  if (!params || typeof params !== "object" || Array.isArray(params)) return null;
  const target = (params as { target?: unknown }).target;
  return typeof target === "string" ? target : null;
}

function callFor(
  ctx: ResearchContext,
  endpoint: BacklinksEndpointId,
  task: object,
  estimateUsd: number,
  refresh: boolean,
): ParallelCall {
  return {
    endpoint,
    params: task,
    ttlMs: CACHE_TTL_MS[endpoint],
    estimateUsd,
    refresh,
    fetchVendor: async () => {
      const raw = await ctx.client.backlinks(endpoint, { ...task });
      const normalized =
        endpoint === "backlinks.summary"
          ? normalizeBacklinkSummary(raw)
          : endpoint === "backlinks.referring_domains"
            ? normalizeReferringDomains(raw)
            : normalizeBacklinks(raw);
      return {
        raw,
        rows: normalized.rows,
        meta: normalized.meta,
        costUsd: normalized.costUsd,
        dataSource: ctx.budgetSource,
      };
    },
  };
}

export async function runBacklinkCheck(
  ctx: ResearchContext,
  input: { projectId: string; target: string; kind: "domain" | "page"; limit: number; refresh: boolean },
): Promise<{
  summary: QueryOutcome<BacklinkSummaryRow>;
  referring: QueryOutcome<ReferringDomainRow>;
  links: QueryOutcome<BacklinkRow>;
}> {
  const summaryTask = backlinkSummaryTask(input);
  const referringTask = backlinkReferringTask(input);
  // Linking pages (url, anchor, follow) are not in the summary or the referring-domain list.
  const linksTask = backlinkListTask(input);
  const outcomes = await runParallelCached(
    { stores: ctx.stores, projectId: input.projectId, budgetSource: ctx.budgetSource, now: ctx.now ?? new Date() },
    [
      callFor(ctx, "backlinks.summary", summaryTask, estimateBacklinks(1), input.refresh),
      callFor(ctx, "backlinks.referring_domains", referringTask, estimateBacklinks(referringTask.limit), input.refresh),
      callFor(ctx, "backlinks.backlinks", linksTask, estimateBacklinks(linksTask.limit), input.refresh),
    ],
  );
  return {
    summary: outcomes[0] as QueryOutcome<BacklinkSummaryRow>,
    referring: outcomes[1] as QueryOutcome<ReferringDomainRow>,
    links: outcomes[2] as QueryOutcome<BacklinkRow>,
  };
}

function fromEntry<T>(entry: CacheEntry, now: Date): QueryOutcome<T> {
  return outcomeFromCache<T>(entry, {
    cacheHit: false,
    stale: !isFresh(entry, now),
    budgetBlocked: false,
    recorded: false,
    error: null,
    estimatedCostUsd: 0,
    costUsd: 0,
  });
}

async function loadOne<T>(stores: Stores, projectId: string, endpoint: BacklinksEndpointId, target: string, now: Date): Promise<QueryOutcome<T> | null> {
  const entries = visibleCacheEntries(await stores.cache.list(projectId, endpoint, PANEL_CACHE_SCAN));
  const matches = entries.filter((entry) => interactive(entry.params) && targetOf(entry.params) === target);
  matches.sort((a, b) => b.fetchedAt.getTime() - a.fetchedAt.getTime());
  const entry = matches[0];
  if (!entry) return null;
  return fromEntry<T>(entry, now);
}

export function storedBacklinkLimit(params: unknown): number | null {
  if (!params || typeof params !== "object" || Array.isArray(params)) return null;
  const limit = (params as { limit?: unknown }).limit;
  return typeof limit === "number" && Number.isInteger(limit) && limit > 0 ? limit : null;
}

export async function reopenBacklinkTarget(stores: Stores, projectId: string): Promise<string | null> {
  const entries = visibleCacheEntries(await stores.cache.list(projectId, "backlinks.summary", PANEL_CACHE_SCAN));
  const rows = entries.filter((entry) => interactive(entry.params));
  rows.sort((a, b) => b.fetchedAt.getTime() - a.fetchedAt.getTime());
  return targetOf(rows[0]?.params);
}

export async function loadBacklinkTarget(stores: Stores, projectId: string, target: string, now = new Date()): Promise<BacklinkPanels> {
  const [summary, referring, links] = await Promise.all([
    loadOne<BacklinkSummaryRow>(stores, projectId, "backlinks.summary", target, now).then(async (outcome) => {
      const row = outcome?.rows[0];
      if (!outcome || !row || (row.referringIps != null && row.nofollowBacklinks != null)) return outcome;
      const entries = visibleCacheEntries(await stores.cache.list(projectId, "backlinks.summary", PANEL_CACHE_SCAN));
      const match = entries
        .filter((entry) => interactive(entry.params) && targetOf(entry.params) === target)
        .sort((a, b) => b.fetchedAt.getTime() - a.fetchedAt.getTime())[0];
      if (!match) return outcome;
      let stored: BacklinkSummaryRow | undefined;
      try {
        const full = await stores.cache.get(projectId, "backlinks.summary", match.paramsHash);
      stored = normalizeBacklinkSummary(full?.rawPayload).rows[0];
      } catch {
        return outcome;
      }
      if (!stored) return outcome;
      return {
        ...outcome,
        rows: [{
          ...row,
          referringIps: row.referringIps ?? stored.referringIps,
          nofollowBacklinks: row.nofollowBacklinks ?? stored.nofollowBacklinks,
        }, ...outcome.rows.slice(1)],
      };
    }),
    loadOne<ReferringDomainRow>(stores, projectId, "backlinks.referring_domains", target, now),
    loadOne<BacklinkRow>(stores, projectId, "backlinks.backlinks", target, now),
  ]);
  return { summary, referring, links };
}

