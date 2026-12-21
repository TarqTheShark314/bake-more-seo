import { latestReadableRun } from "@/lib/audits/health";
import { etMonthStart } from "@/lib/cache/ttl";
import type { IntersectionRow, KeywordMetricRow, RankedKeywordRow } from "@/lib/dataforseo/types";
import type { QueryOutcome } from "@/lib/research/outcome";
import { keywordGapCardOutcome, loadProjectKeywordGap } from "@/lib/research/keyword-gap";
import { loadLatest, loadSavedIntersection } from "@/lib/research/service";
import { trafficScopeNote } from "@/lib/research/compatibility";
import { loadTrafficLookup } from "@/lib/research/traffic";
import { countIssues, type IssueCounts } from "@/lib/schedule/audits";
import { clientProjects } from "@/lib/projects/system";
import { EMPTY_SPEND, projectUtilization, rollupAccount, type AccountRollup } from "@/lib/reports/account";
import type { AuditRun, StoredAuditIssue } from "@/lib/audits/types";
import type { EndpointId } from "@/lib/cache/ttl";
import type { SpendSummary } from "@/lib/cost/money";
import type { Project, SpendEntry, Stores } from "@/lib/store/types";

export type ResearchCard = {
  label: string;
  endpoint: EndpointId;
  outcome: QueryOutcome<unknown> | null;
  sample: string[];
  alignment: "current" | "legacy" | null;
  note: string | null;
};

export type ProjectReport = {
  project: Project;
  summary: SpendSummary;
  utilization: number | null;
  lastResearchAt: Date | null;
  lastByEndpoint: Partial<Record<EndpointId, Date>>;
  audit: Omit<AuditRun, "fetchedUrls"> | null;
  issues: StoredAuditIssue[];
  counts: IssueCounts;
  cards: ResearchCard[];
};

export type PortfolioRow = {
  project: Project;
  summary: SpendSummary;
  utilization: number | null;
  lastResearchAt: Date | null;
  audit: Omit<AuditRun, "fetchedUrls"> | null;
  counts: IssueCounts;
};

function sampleKeywords(rows: unknown[]): string[] {
  const labels: string[] = [];
  for (const row of rows) {
    if (!row || typeof row !== "object" || !("keyword" in row)) continue;
    const keyword = (row as { keyword?: unknown }).keyword;
    if (typeof keyword === "string") labels.push(keyword);
    if (labels.length >= 5) break;
  }
  return labels;
}

function card(label: string, endpoint: EndpointId, outcome: QueryOutcome<unknown> | null, alignment: ResearchCard["alignment"] = null, note: string | null = null): ResearchCard {
  return { label, endpoint, outcome, sample: outcome ? sampleKeywords(outcome.rows) : [], alignment, note };
}

export async function loadProjectReport(stores: Stores, project: Project, now = new Date(), activeSource: "live" | "mock" = "mock"): Promise<ProjectReport> {
  const month = etMonthStart(now);
  const [summaries, ranked, ideas, overview, overlap, gapView, trafficLookup, spend, audit, lastMap] = await Promise.all([
    stores.spend.summarizeByProject(month),
    loadLatest<RankedKeywordRow>(stores, project.id, "labs.ranked_keywords", now),
    loadLatest<KeywordMetricRow>(stores, project.id, "labs.keyword_ideas", now),
    loadLatest<KeywordMetricRow>(stores, project.id, "labs.keyword_overview", now),
    loadSavedIntersection<IntersectionRow>(stores, project.id, true, now),
    loadProjectKeywordGap(stores, project),
    loadTrafficLookup(stores, project.id, {
      primaryDomain: project.primaryDomain,
      competitorDomains: project.competitorDomains,
      locationCode: project.locationCode,
      languageCode: project.languageCode,
    }, now),
    stores.spend.list(project.id, 400),
    stores.audits.listRuns(project.id, 40).then(latestReadableRun),
    stores.spend.latestCreatedAtByProject(),
  ]);
  const issues = audit ? await stores.audits.listIssues(project.id, audit.id) : [];
  const summary = summaries.get(project.id) ?? EMPTY_SPEND;
  return {
    project,
    summary,
    utilization: projectUtilization(project.monthlyApiBudgetUsd, summary, activeSource),
    lastResearchAt: lastMap.get(project.id) ?? null,
    lastByEndpoint: latestByEndpoint(spend),
    audit,
    issues,
    counts: countIssues(issues),
    cards: [
      card("Ranked keywords", "labs.ranked_keywords", ranked),
      card("Keyword ideas", "labs.keyword_ideas", ideas),
      card("Keyword overview", "labs.keyword_overview", overview),
      card("Competitor overlap", "labs.domain_intersection", overlap),
      card(
        "Keyword gap",
        "labs.domain_intersection",
        keywordGapCardOutcome(gapView),
        gapView.runId ? "current" : null,
        gapView.runId ? gapView.scopeNote : null,
      ),
      card(
        "Traffic",
        "labs.bulk_traffic_estimation",
        trafficLookup.current ?? trafficLookup.legacy,
        trafficLookup.current ? "current" : trafficLookup.legacy ? "legacy" : null,
        trafficLookup.current
          ? trafficScopeNote(trafficLookup.current.params, {
              primaryDomain: project.primaryDomain,
              competitorDomains: project.competitorDomains,
              locationCode: project.locationCode,
              languageCode: project.languageCode,
            })
          : trafficLookup.legacyNote,
      ),
    ],
  };
}

function latestByEndpoint(entries: SpendEntry[]): Partial<Record<EndpointId, Date>> {
  const map: Partial<Record<EndpointId, Date>> = {};
  for (const entry of entries) {
    if (
      entry.endpoint === "serp.google_organic" ||
      entry.endpoint === "aeo.llm_responses" ||
      entry.endpoint === "aeo.llm_mentions" ||
      entry.endpoint === "aeo.grok" ||
      entry.endpoint === "aeo.prompt_aio" ||
      entry.endpoint === "aeo.ai_mode" ||
      entry.endpoint === "aeo.ai_keyword_volume" ||
      entry.endpoint === "aeo.visibility" ||
      entry.endpoint === "aeo.mention_index" ||
      entry.endpoint === "aeo.prompt_research" ||
      entry.endpoint === "content.llm"
    ) {
      continue;
    }
    const current = map[entry.endpoint];
    if (!current || entry.createdAt.getTime() > current.getTime()) map[entry.endpoint] = entry.createdAt;
  }
  return map;
}

export async function loadPortfolio(stores: Stores, now = new Date(), activeSource: "live" | "mock" = "mock"): Promise<{
  rows: PortfolioRow[];
  account: AccountRollup;
  prospects: { liveSpendUsd: number; mockSpendUsd: number; budgetUsd: number | null } | null;
  budgetStops: number;
  month: Date;
}> {
  const month = etMonthStart(now);
  const [projects, summaries, lastMap] = await Promise.all([
    stores.projects.list(),
    stores.spend.summarizeByProject(month),
    stores.spend.latestCreatedAtByProject(),
  ]);
  const visible = clientProjects(projects);
  const prospectsProject = projects.find((project) => project.systemKey === "prospects") ?? null;
  const prospectsSummary = prospectsProject ? summaries.get(prospectsProject.id) ?? EMPTY_SPEND : null;
  const budgetStops = await stores.spend.monthBudgetStops(
    month,
    visible.map((project) => project.id),
  );
  const rows = await Promise.all(
    visible.map(async (project) => {
      const audit = await stores.audits.listRuns(project.id, 40).then(latestReadableRun);
      const issues = audit ? await stores.audits.listIssues(project.id, audit.id) : [];
      const summary = summaries.get(project.id) ?? EMPTY_SPEND;
      return {
        project,
        summary,
        utilization: projectUtilization(project.monthlyApiBudgetUsd, summary, activeSource),
        lastResearchAt: lastMap.get(project.id) ?? null,
        audit,
        counts: countIssues(issues),
      } satisfies PortfolioRow;
    }),
  );
  rows.sort((a, b) => a.project.name.localeCompare(b.project.name));
  return {
    rows,
    account: rollupAccount(visible, summaries, activeSource),
    prospects: prospectsProject && prospectsSummary
      ? { liveSpendUsd: prospectsSummary.liveSpendUsd, mockSpendUsd: prospectsSummary.mockSpendUsd, budgetUsd: prospectsProject.monthlyApiBudgetUsd }
      : null,
    budgetStops,
    month,
  };
}
