import { requireUser } from "@/lib/auth/guard";
import { notFound } from "next/navigation";
import { KeywordResearch } from "@/components/keyword-research";
import type { KeywordMetricRow } from "@/lib/dataforseo/types";
import { gscSyncLabel } from "@/lib/gsc/freshness";
import { loadReadyGscQuickWins } from "@/lib/gsc/landing";
import { gscOauthView } from "@/lib/gsc/oauth";
import { loadUnfilteredRanked } from "@/lib/research/ranked-panel";
import { loadLatest } from "@/lib/research/service";
import { scheduledKeywordPlan } from "@/lib/schedule/plan";
import { loadCatalogPhrases } from "@/lib/projects/catalog";
import { loadProject, getWorkspaceRuntime } from "@/server/loaders";
import { isUuid } from "@/server/runtime";

export const metadata = { title: "Keywords" };
export const maxDuration = 180;

export default async function KeywordsPage({ params }: { params: Promise<{ projectId: string }> }) {
  await requireUser();
  const { projectId } = await params;
  if (!isUuid(projectId)) notFound();
  const runtime = await getWorkspaceRuntime();
  const [project, ranked, overview, ideas] = await Promise.all([
    loadProject(projectId),
    loadUnfilteredRanked(runtime.stores, projectId),
    loadLatest<KeywordMetricRow>(runtime.stores, projectId, "labs.keyword_overview"),
    loadLatest<KeywordMetricRow>(runtime.stores, projectId, "labs.keyword_ideas"),
  ]);
  if (!project) notFound();
  const keywordPlan = scheduledKeywordPlan(project);
  const gsc = await loadReadyGscQuickWins(runtime.stores, project, process.env);
  const synced = gscSyncLabel({
    lastSuccessAt: gsc.lastSyncAt,
    status: gsc.status,
    storedError: gsc.storedError,
    periods: gsc.periods,
    now: new Date(),
  });

  return (
    <KeywordResearch
      projectId={project.id}
      domain={project.primaryDomain}
      competitors={project.competitorDomains}
      ranked={ranked}
      overview={overview}
      ideas={ideas}
      gscProperty={project.gscProperty}
      gscPeriod={gsc.period}
      gscRows={gsc.rows}
      gscTables={gsc.tables}
      seedKeywords={project.seedKeywords}
      businessSummary={project.businessSummary}
      catalogPhrases={await loadCatalogPhrases(runtime.stores, project.id)}
      projectName={project.name}
      brandTerms={project.brandTerms}
      competitorBrandTerms={project.competitorBrandTerms}
      keywordPlanNote={keywordPlan.source === "skipped" ? keywordPlan.label : null}
      gscOauth={gscOauthView(process.env)}
      gscSync={{
        live: gsc.live,
        status: gsc.status,
        message: gsc.message,
        canRefresh: gsc.canRefresh,
        hasSnapshot: gsc.hasSnapshot,
        syncedLabel: synced?.label ?? null,
        syncedStale: synced?.stale ?? false,
      }}
    />
  );
}
