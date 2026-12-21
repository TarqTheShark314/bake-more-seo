import { requireUser } from "@/lib/auth/guard";
import { notFound } from "next/navigation";
import { CompetitorDiscovery } from "@/components/competitor-discovery";
import { CompetitorResearch } from "@/components/competitor-research";
import { EmptyState } from "@/components/empty-state";
import type { CompetitorDomainRow, IntersectionRow } from "@/lib/dataforseo/types";
import { selectSerpCompetitors } from "@/lib/research/competitors";
import { foreignClientPrimaries } from "@/lib/research/tenant";
import { realCompetitorDomains } from "@/lib/projects/setup";
import { trafficScopeNote } from "@/lib/research/compatibility";
import { loadProjectKeywordGap } from "@/lib/research/keyword-gap";
import { loadLatest, loadSavedIntersection } from "@/lib/research/service";
import { loadTrafficLookup } from "@/lib/research/traffic";
import { loadCatalogPhrases } from "@/lib/projects/catalog";
import { loadProject, getWorkspaceRuntime } from "@/server/loaders";
import { isUuid } from "@/server/runtime";

export const metadata = { title: "Competitors" };
export const maxDuration = 180;

export default async function CompetitorsPage({ params }: { params: Promise<{ projectId: string }> }) {
  await requireUser();
  const { projectId } = await params;
  if (!isUuid(projectId)) notFound();
  const runtime = await getWorkspaceRuntime();
  const project = await loadProject(projectId);
  if (!project) notFound();
  const trafficScope = {
    primaryDomain: project.primaryDomain,
    competitorDomains: project.competitorDomains,
    locationCode: project.locationCode,
    languageCode: project.languageCode,
  };
  const [overlap, trafficLookup, gap, discovered] = await Promise.all([
    loadSavedIntersection<IntersectionRow>(runtime.stores, projectId, true),
    loadTrafficLookup(runtime.stores, projectId, trafficScope),
    loadProjectKeywordGap(runtime.stores, project),
    loadLatest<CompetitorDomainRow>(runtime.stores, projectId, "labs.competitors_domain"),
  ]);
  const foreign = foreignClientPrimaries(await runtime.stores.projects.list(), project.id);
  const discoveredRows = selectSerpCompetitors(project.primaryDomain, discovered?.rows ?? [], project.competitorDomains, [...foreign]);
  const competitors = realCompetitorDomains(project.competitorDomains);
  if (competitors.length === 0) {
    const placeholder = project.competitorDomains.length > 0;
    return (
      <div className="space-y-10">
        <CompetitorDiscovery projectId={project.id} rows={discoveredRows} />
        <EmptyState
          title={placeholder ? "Competitor is a placeholder" : "No competitors on this project"}
          description={
            placeholder
              ? `${project.competitorDomains.join(", ")} is not a real competitor. Add a live domain before overlap and gap run.`
              : "Add at least one competitor domain to compare overlap, gaps, and traffic. Find shared-ranking domains above."
          }
          action={{ href: `/projects/${project.id}/edit`, label: "Add a competitor" }}
        />
      </div>
    );
  }

  return (
    <div className="space-y-10">
      <CompetitorDiscovery projectId={project.id} rows={discoveredRows} />
      <CompetitorResearch
      projectId={project.id}
      primary={project.primaryDomain}
      competitors={competitors}
      overlap={overlap}
      gap={{ error: null, missing: gap.missing, weak: gap.weak, runId: gap.runId }}
      checkedCompetitors={gap.checkedCompetitors}
      gapScopeNote={gap.scopeNote}
      legacyGap={gap.legacy}
      traffic={trafficLookup.current}
      trafficScopeNote={trafficLookup.current ? trafficScopeNote(trafficLookup.current.params, trafficScope) : null}
      trafficNote={trafficLookup.current ? null : trafficLookup.legacyNote}
      seedKeywords={project.seedKeywords}
      businessSummary={project.businessSummary}
      catalogPhrases={await loadCatalogPhrases(runtime.stores, project.id)}
    />
    </div>
  );
}
