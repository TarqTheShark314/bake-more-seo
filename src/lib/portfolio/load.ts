import { aeoKpis } from "@/lib/aeo/aggregate";
import type { AeoResultLike, MentionSnapshotLike } from "@/lib/aeo/types";
import { completeRuns, projectSiteHealth } from "@/lib/audits/health";
import type { EndpointId } from "@/lib/cache/ttl";
import { historyMetric, metricDelta, EMPTY_METRIC, type Metric } from "@/lib/portfolio/metrics";
import { aggregateRanks } from "@/lib/ranks/aggregate";
import { selectDomainEntry } from "@/lib/research/domain";
import { visibleCacheEntries } from "@/lib/research/live-cache";
import type { BacklinkHistoryPoint, BacklinkSummaryRow, DomainHistoryRow, DomainOverviewRow } from "@/lib/dataforseo/types";
import type { AeoCheck, AeoMentionSnapshot, AeoResult, AuditIssueFlag, AuditRunHead, CacheEntry, Project, RankCheck, RankResult, Stores } from "@/lib/store/types";

export type PortfolioRow = {
  id: string;
  name: string;
  primaryDomain: string;
  aiVisibility: Metric;
  mentions: Metric;
  siteHealth: Metric;
  visibility: Metric;
  traffic: Metric;
  keywords: Metric;
  backlinks: Metric;
  siteHealthLowCoverage?: boolean;
};

const CACHE_ENDPOINTS = ["backlinks.summary", "backlinks.timeseries_new_lost"] as const satisfies readonly EndpointId[];
/** Read by domain, across projects, so this table and the Domain page use the same snapshot. */
const DOMAIN_ENDPOINTS = ["labs.historical_rank_overview", "labs.domain_rank_overview"] as const satisfies readonly EndpointId[];
const DOMAIN_CACHE_LIMIT = 24;

function finite(value: number | null | undefined): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function mentionTotal(snapshots: MentionSnapshotLike[], results: AeoResultLike[]): number | null {
  const measuredSnapshots = snapshots.filter((row) => row.origin !== "unchecked" && row.origin !== "unknown");
  if (measuredSnapshots.length > 0) {
    return measuredSnapshots.reduce((sum, row) => sum + (finite(row.mentionCount) ?? 0), 0);
  }
  const measuredResults = results.filter((row) => row.origin !== "error");
  if (measuredResults.length === 0) return null;
  return measuredResults.filter((row) => row.mentioned).length;
}

function latestPair<T extends { projectId: string; startedAt: Date }>(rows: T[]): Map<string, { latest: T; previous: T | null }> {
  const grouped = new Map<string, T[]>();
  for (const row of rows) {
    const list = grouped.get(row.projectId) ?? [];
    list.push(row);
    grouped.set(row.projectId, list);
  }
  const pairs = new Map<string, { latest: T; previous: T | null }>();
  for (const [projectId, list] of grouped) {
    list.sort((a, b) => b.startedAt.getTime() - a.startedAt.getTime());
    const latest = list[0];
    if (!latest) continue;
    pairs.set(projectId, { latest, previous: list[1] ?? null });
  }
  return pairs;
}

function byCheck<T extends { checkId: string }>(rows: T[]): Map<string, T[]> {
  const grouped = new Map<string, T[]>();
  for (const row of rows) {
    const list = grouped.get(row.checkId) ?? [];
    list.push(row);
    grouped.set(row.checkId, list);
  }
  return grouped;
}

function rowsOf<T>(entry: { rows: unknown[] } | null | undefined): T[] {
  return Array.isArray(entry?.rows) ? (entry.rows as T[]) : [];
}

function targetOf(params: unknown): string | null {
  if (!params || typeof params !== "object" || Array.isArray(params)) return null;
  const target = (params as { target?: unknown }).target;
  return typeof target === "string" ? target : null;
}

/** Current referring-domain count from the summary. The change comes from the newest history month, and only when an earlier month exists. */
export function backlinkTrend(referringDomains: number | null, history: BacklinkHistoryPoint[]): Metric {
  if (referringDomains === null) return EMPTY_METRIC;
  const ordered = [...history].sort((a, b) => a.date.localeCompare(b.date));
  const latest = ordered.length >= 2 ? ordered[ordered.length - 1] : null;
  if (!latest || (latest.newReferringDomains === null && latest.lostReferringDomains === null)) {
    return { value: referringDomains, delta: null };
  }
  return { value: referringDomains, delta: (latest.newReferringDomains ?? 0) - (latest.lostReferringDomains ?? 0) };
}

function aeoMetrics(
  project: Project,
  pair: { latest: AeoCheck; previous: AeoCheck | null } | undefined,
  results: Map<string, AeoResult[]>,
  snapshots: Map<string, AeoMentionSnapshot[]>,
): { aiVisibility: Metric; mentions: Metric } {
  if (!pair) return { aiVisibility: EMPTY_METRIC, mentions: EMPTY_METRIC };
  const currentResults = results.get(pair.latest.id) ?? [];
  const currentSnapshots = snapshots.get(pair.latest.id) ?? [];
  const previousResults = pair.previous ? results.get(pair.previous.id) ?? [] : [];
  const previousSnapshots = pair.previous ? snapshots.get(pair.previous.id) ?? [] : [];
  const currentKpis = aeoKpis({ results: currentResults, slots: currentResults.length, primaryDomain: project.primaryDomain });
  const previousKpis = pair.previous
    ? aeoKpis({ results: previousResults, slots: previousResults.length, primaryDomain: project.primaryDomain })
    : null;
  return {
    aiVisibility: metricDelta(currentKpis.mentionRatePct, previousKpis?.mentionRatePct ?? null),
    mentions: metricDelta(mentionTotal(currentSnapshots, currentResults), pair.previous ? mentionTotal(previousSnapshots, previousResults) : null),
  };
}

function healthMetric(pair: { latest: AuditRunHead; previous: AuditRunHead | null } | undefined, flags: AuditIssueFlag[]): { metric: Metric; lowCoverage: boolean } {
  if (!pair) return { metric: EMPTY_METRIC, lowCoverage: false };
  const latestIssues = flags.filter((issue) => issue.runId === pair.latest.id);
  const previousIssues = pair.previous ? flags.filter((issue) => issue.runId === pair.previous?.id) : [];
  const current = projectSiteHealth({ pagesCrawled: pair.latest.pagesCrawled, pageCap: pair.latest.pageCap, issues: latestIssues });
  const prior = pair.previous
    ? projectSiteHealth({ pagesCrawled: pair.previous.pagesCrawled, pageCap: pair.previous.pageCap, issues: previousIssues })
    : null;
  return { metric: metricDelta(current?.score ?? null, prior?.score ?? null), lowCoverage: current?.lowCoverage ?? false };
}

function visibilityMetric(project: Project, pair: { latest: RankCheck; previous: RankCheck | null } | undefined, results: Map<string, RankResult[]>): Metric {
  if (!pair) return EMPTY_METRIC;
  const currentRows = results.get(pair.latest.id) ?? [];
  const previousRows = pair.previous ? results.get(pair.previous.id) ?? [] : [];
  const current = aggregateRanks({
    primaryDomain: project.primaryDomain,
    competitors: project.rankCompetitorDomains,
    current: currentRows,
    previous: previousRows,
  });
  const prior = pair.previous
    ? aggregateRanks({
        primaryDomain: project.primaryDomain,
        competitors: project.rankCompetitorDomains,
        current: previousRows,
        previous: [],
      })
    : null;
  return metricDelta(current.kpis.visibilityPct, prior?.kpis.visibilityPct ?? null);
}

function researchMetrics(project: Project, entries: CacheEntry[]): { traffic: Metric; keywords: Metric; backlinks: Metric } {
  const visible = visibleCacheEntries(entries);
  const history = selectDomainEntry(
    visible.filter((entry) => entry.endpoint === "labs.historical_rank_overview"),
    project.primaryDomain,
  );
  const overview = selectDomainEntry(
    visible.filter((entry) => entry.endpoint === "labs.domain_rank_overview"),
    project.primaryDomain,
  );
  const overviewRow = rowsOf<DomainOverviewRow>(overview)[0] ?? null;
  const historyRows = rowsOf<DomainHistoryRow>(history);
  const summaries = visible
    .filter((entry) => entry.endpoint === "backlinks.summary" && targetOf(entry.params) === project.primaryDomain)
    .sort((a, b) => b.fetchedAt.getTime() - a.fetchedAt.getTime());
  const latestSummary = rowsOf<BacklinkSummaryRow>(summaries[0])[0] ?? null;
  const timeseries = visible
    .filter((entry) => entry.endpoint === "backlinks.timeseries_new_lost" && targetOf(entry.params) === project.primaryDomain)
    .sort((a, b) => b.fetchedAt.getTime() - a.fetchedAt.getTime());
  return {
    traffic: historyMetric(historyRows, overviewRow, "organicEtv"),
    keywords: historyMetric(historyRows, overviewRow, "organicCount"),
    backlinks: backlinkTrend(finite(latestSummary?.referringDomains), rowsOf<BacklinkHistoryPoint>(timeseries[0])),
  };
}

export async function loadPortfolio(stores: Stores, projects: Project[]): Promise<PortfolioRow[]> {
  const clients = projects.filter((project) => project.systemKey === null);
  if (clients.length === 0) return [];
  const ids = clients.map((project) => project.id);
  const [cacheRows, rankChecks, auditRuns, aeoChecks, domainRows] = await Promise.all([
    stores.cache.listForProjects(ids, CACHE_ENDPOINTS),
    stores.ranks.completedChecksForProjects(ids),
    stores.audits.completedRunsForProjects(ids),
    stores.aeo.completedChecksForProjects(ids),
    Promise.all(
      clients.map(async (project) => ({
        id: project.id,
        rows: (await Promise.all(DOMAIN_ENDPOINTS.map((endpoint) => stores.cache.listByTarget(endpoint, project.primaryDomain, DOMAIN_CACHE_LIMIT)))).flat(),
      })),
    ),
  ]);
  const domainByProject = new Map(domainRows.map((item) => [item.id, item.rows]));
  const rankPairs = latestPair(rankChecks);
  const auditPairs = latestPair(completeRuns(auditRuns));
  const aeoPairs = latestPair(aeoChecks);
  const rankCheckIds = [...rankPairs.values()].flatMap((pair) => [pair.latest.id, pair.previous?.id].filter((id): id is string => Boolean(id)));
  const aeoCheckIds = [...aeoPairs.values()].flatMap((pair) => [pair.latest.id, pair.previous?.id].filter((id): id is string => Boolean(id)));
  const auditRunIds = [...auditPairs.values()].flatMap((pair) => [pair.latest.id, pair.previous?.id].filter((id): id is string => Boolean(id)));
  const [rankResults, aeoResults, aeoSnapshots, issueFlags] = await Promise.all([
    stores.ranks.resultsForChecks(rankCheckIds),
    stores.aeo.resultsForChecks(aeoCheckIds),
    stores.aeo.snapshotsForChecks(aeoCheckIds),
    stores.audits.issueFlagsForRuns(auditRunIds),
  ]);
  const ranksByCheck = byCheck(rankResults);
  const aeoByCheck = byCheck(aeoResults);
  const snapshotsByCheck = byCheck(aeoSnapshots);
  const cacheByProject = new Map<string, CacheEntry[]>();
  for (const entry of cacheRows) {
    const list = cacheByProject.get(entry.projectId) ?? [];
    list.push(entry);
    cacheByProject.set(entry.projectId, list);
  }
  return clients.map((project) => {
    const aeo = aeoMetrics(project, aeoPairs.get(project.id), aeoByCheck, snapshotsByCheck);
    const siteHealth = healthMetric(auditPairs.get(project.id), issueFlags);
    const research = researchMetrics(project, [...(cacheByProject.get(project.id) ?? []), ...(domainByProject.get(project.id) ?? [])]);
    return {
      id: project.id,
      name: project.name,
      primaryDomain: project.primaryDomain,
      aiVisibility: aeo.aiVisibility,
      mentions: aeo.mentions,
      siteHealth: siteHealth.metric,
      siteHealthLowCoverage: siteHealth.lowCoverage,
      visibility: visibilityMetric(project, rankPairs.get(project.id), ranksByCheck),
      traffic: research.traffic,
      keywords: research.keywords,
      backlinks: research.backlinks,
    };
  });
}
