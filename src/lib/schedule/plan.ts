import { CACHE_TTL_MS, type EndpointId } from "@/lib/cache/ttl";
import {
  estimateBacklinks,
  estimateBulkTraffic,
  estimateDomainIntersection,
  estimateDomainRankOverview,
  estimateHistoricalRankOverview,
  estimateKeywordIdeas,
  estimateKeywordOverview,
  estimateRankedKeywords,
} from "@/lib/cost/estimates";
import {
  backlinkSummaryTask,
  backlinkTimeseriesCacheParams,
  bulkTrafficTask,
  domainIntersectionTask,
  domainRankOverviewTask,
  historicalRankOverviewTask,
  keywordIdeasTask,
  keywordOverviewTask,
  rankedKeywordsTask,
} from "@/lib/dataforseo/tasks";
import { expandSeedKeywords, normalizeSeedList } from "@/lib/projects/niche";
import { businessSummaryReady, realCompetitorDomains } from "@/lib/projects/setup";
import { intersectionTargets } from "@/lib/research/intersection";
import { IDEAS_PAGES, INTERSECTION_PAGES, LABS_PAGE_LIMIT, OVERVIEW_KEYWORDS, RANKED_PAGES } from "@/lib/schedule/profile";

export type PlannedQuery = {
  endpoint: EndpointId;
  task: Record<string, unknown>;
  ttlMs: number;
  estimateUsd: number;
  label: string;
};

export type KeywordPlanSource = "seeds" | "skipped";

export type ScheduledKeywordPlan = {
  source: KeywordPlanSource;
  label: string;
  overview: string[];
  ideas: string[];
};

/** Ideas and overview come from saved seeds. An empty list skips those calls. The domain stem is not a keyword. */
export function scheduledKeywordPlan(project: {
  seedKeywords?: readonly string[] | null;
  businessSummary?: string | null;
  systemKey?: string | null;
}): ScheduledKeywordPlan {
  const seeds = normalizeSeedList(project.seedKeywords ?? []).slice(0, 5);
  if (seeds.length === 0) {
    return {
      source: "skipped",
      label: project.systemKey
        ? "Keyword ideas and overview were skipped. This system project has no seed keywords."
        : "Keyword ideas and overview were skipped. Add seed keywords. The domain name is not used as a keyword.",
      overview: [],
      ideas: [],
    };
  }
  if (!project.systemKey && !businessSummaryReady(project.businessSummary)) {
    return {
      source: "skipped",
      label: "Keyword ideas and overview were skipped. Add a business summary. Seed keywords were not invented from the domain.",
      overview: [],
      ideas: [],
    };
  }
  return {
    source: "seeds",
    label: "Keyword ideas and overview use the saved seed keywords.",
    overview: expandSeedKeywords(seeds, OVERVIEW_KEYWORDS),
    ideas: seeds,
  };
}

function pageTask(base: Record<string, unknown>, page: number): Record<string, unknown> {
  return {
    ...base,
    limit: LABS_PAGE_LIMIT,
    offset: page * LABS_PAGE_LIMIT,
  };
}

/**
 * Cache-first monthly snapshot. Pages use limit 1,000 (Labs max) plus offset,
 * which the interactive forms do not request, so a small UI query does not
 * satisfy this snapshot and a warm snapshot does not get refetch by the UI.
 */
export function planProjectRefresh(project: {
  primaryDomain: string;
  competitorDomains: string[];
  seedKeywords?: readonly string[] | null;
  businessSummary?: string | null;
  systemKey?: string | null;
  locationCode: number;
  languageCode: string;
}, now = new Date()): PlannedQuery[] {
  const market = { locationCode: project.locationCode, languageCode: project.languageCode };
  const queries: PlannedQuery[] = [];
  const keywords = scheduledKeywordPlan(project);
  const competitors = realCompetitorDomains(project.competitorDomains);

  for (let page = 0; page < RANKED_PAGES; page += 1) {
    queries.push({
      endpoint: "labs.ranked_keywords",
      task: pageTask(rankedKeywordsTask({ target: project.primaryDomain, market, limit: LABS_PAGE_LIMIT }), page),
      ttlMs: CACHE_TTL_MS["labs.ranked_keywords"],
      estimateUsd: estimateRankedKeywords(LABS_PAGE_LIMIT),
      label: `Ranked keywords page ${page + 1}`,
    });
  }

  if (keywords.ideas.length > 0) {
    for (let page = 0; page < IDEAS_PAGES; page += 1) {
      queries.push({
        endpoint: "labs.keyword_ideas",
        task: pageTask(keywordIdeasTask({ keywords: keywords.ideas, market, limit: LABS_PAGE_LIMIT }), page),
        ttlMs: CACHE_TTL_MS["labs.keyword_ideas"],
        estimateUsd: estimateKeywordIdeas(LABS_PAGE_LIMIT),
        label: `Keyword ideas page ${page + 1}`,
      });
    }
  }

  if (keywords.overview.length > 0) {
    const overview = keywordOverviewTask({ keywords: keywords.overview, market });
    queries.push({
      endpoint: "labs.keyword_overview",
      task: overview,
      ttlMs: CACHE_TTL_MS["labs.keyword_overview"],
      estimateUsd: estimateKeywordOverview(overview.keywords.length),
      label: "Keyword overview",
    });
  }

  for (const competitor of competitors) {
    for (const intersections of [true, false]) {
      const targets = intersectionTargets(project.primaryDomain, competitor, intersections);
      for (let page = 0; page < INTERSECTION_PAGES; page += 1) {
        queries.push({
          endpoint: "labs.domain_intersection",
          task: pageTask(
            domainIntersectionTask({
              target1: targets.target1,
              target2: targets.target2,
              intersections,
              market,
              limit: LABS_PAGE_LIMIT,
            }),
            page,
          ),
          ttlMs: CACHE_TTL_MS["labs.domain_intersection"],
          estimateUsd: estimateDomainIntersection(LABS_PAGE_LIMIT),
          label: `${intersections ? "Overlap" : "Gap"} ${competitor} page ${page + 1}`,
        });
      }
    }
  }

  const traffic = bulkTrafficTask({ targets: [project.primaryDomain, ...competitors], market });
  queries.push({
    endpoint: "labs.bulk_traffic_estimation",
    task: traffic,
    ttlMs: CACHE_TTL_MS["labs.bulk_traffic_estimation"],
    estimateUsd: estimateBulkTraffic(traffic.targets.length),
    label: "Traffic estimate",
  });

  const overview = domainRankOverviewTask({ target: project.primaryDomain, market });
  queries.push({
    endpoint: "labs.domain_rank_overview",
    task: overview,
    ttlMs: CACHE_TTL_MS["labs.domain_rank_overview"],
    estimateUsd: estimateDomainRankOverview(),
    label: "Domain rank overview",
  });
  queries.push({
    endpoint: "labs.historical_rank_overview",
    task: historicalRankOverviewTask({ target: project.primaryDomain, market, now }),
    ttlMs: CACHE_TTL_MS["labs.historical_rank_overview"],
    estimateUsd: estimateHistoricalRankOverview(),
    label: "Historical rank overview",
  });
  const summary = backlinkSummaryTask({ target: project.primaryDomain, kind: "domain" });
  queries.push({
    endpoint: "backlinks.summary",
    task: summary,
    ttlMs: CACHE_TTL_MS["backlinks.summary"],
    estimateUsd: estimateBacklinks(1),
    label: "Backlink summary",
  });
  queries.push({
    endpoint: "backlinks.timeseries_new_lost",
    task: backlinkTimeseriesCacheParams({ target: project.primaryDomain, now }),
    ttlMs: CACHE_TTL_MS["backlinks.timeseries_new_lost"],
    estimateUsd: estimateBacklinks(13),
    label: "Backlink history",
  });

  return queries;
}
