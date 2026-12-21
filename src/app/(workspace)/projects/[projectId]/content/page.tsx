import { requireUser } from "@/lib/auth/guard";
import { notFound, redirect } from "next/navigation";
import { domainMarket } from "@/app/actions/domain";
import { ContentBriefWorkspace } from "@/components/content-brief";
import { presentSavedRivals } from "@/lib/content/display";
import { loadBriefJob } from "@/lib/content/jobs";
import { scoreAiSearch } from "@/lib/content/ai-search";
import { savedBriefOpenedNote } from "@/lib/content/saved-note";
import { chooseDisplayedBrief } from "@/lib/content/view";
import { projectNiche } from "@/lib/projects/niche";
import { marketKey } from "@/lib/markets";
import { loadProject, getWorkspaceRuntime } from "@/server/loaders";
import { isUuid } from "@/server/runtime";

export const metadata = { title: "Content" };
export const maxDuration = 180;

export default async function ContentPage({
  params,
  searchParams,
}: {
  params: Promise<{ projectId: string }>;
  searchParams: Promise<{ brief?: string; job?: string }>;
}) {
  await requireUser();
  const { projectId } = await params;
  const query = await searchParams;
  if (!isUuid(projectId)) notFound();
  const project = await loadProject(projectId);
  if (!project) notFound();
  const runtime = await getWorkspaceRuntime();
  const requestedJob = query.job && isUuid(query.job) ? await runtime.stores.content.getBriefJob(query.job) : null;
  const ownedJob = requestedJob?.projectId === project.id ? await loadBriefJob(runtime.stores.content, requestedJob.id, new Date()) : null;
  if (ownedJob?.status === "done" && ownedJob.briefId) {
    redirect(`/projects/${project.id}/content?brief=${ownedJob.briefId}`);
  }
  const briefs = await runtime.stores.content.listBriefs(project.id, 20);
  const niche = projectNiche(project);
  const requestedId = query.brief || undefined;
  const listed = requestedId && isUuid(requestedId) ? briefs.some((brief) => brief.id === requestedId) : false;
  const fetched = requestedId && isUuid(requestedId) && !listed ? await runtime.stores.content.getBrief(project.id, requestedId) : null;
  const choice = chooseDisplayedBrief(briefs, requestedId, fetched, niche);
  const selected = choice.brief;
  const scores = selected ? await runtime.stores.content.listScores(project.id, selected.id, 10) : [];
  const market = await domainMarket(project);
  return (
    <ContentBriefWorkspace
      projectId={project.id}
      marketKey={marketKey(market)}
      briefs={choice.list.map((brief) => ({
        id: brief.id,
        keyword: brief.keyword,
        locationCode: brief.locationCode,
        languageCode: brief.languageCode,
        status: brief.status,
        createdAt: brief.createdAt.toISOString(),
      }))}
      selected={
        selected
          ? { ...selected, createdAt: selected.createdAt.toISOString(), rivals: presentSavedRivals(selected.rivals) }
          : null
      }
      scores={scores.map((score) => ({ ...score, createdAt: score.createdAt.toISOString() }))}
      aiSearch={
        scores[0] && selected
          ? scoreAiSearch({ title: scores[0].title, body: scores[0].draftText, keyword: selected.keyword })
          : null
      }
      seedKeywords={project.seedKeywords}
      businessSummary={project.businessSummary}
      explicitOffNiche={choice.explicitOffNiche}
      missingBrief={choice.missing}
      openedNote={selected ? savedBriefOpenedNote(selected.createdAt) : null}
      pendingJobId={ownedJob?.status === "pending" ? ownedJob.id : null}
      pendingJobError={ownedJob?.status === "error" ? ownedJob.error ?? "Drafting failed. Generate the brief again." : null}
    />
  );
}
