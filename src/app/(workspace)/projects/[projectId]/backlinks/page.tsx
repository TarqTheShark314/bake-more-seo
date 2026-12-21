import { requireUser } from "@/lib/auth/guard";
import { notFound, redirect } from "next/navigation";
import { toxicReview } from "@/lib/backlinks/disavow";
import { loadBacklinkHistory } from "@/lib/backlinks/history";
import { BacklinkHistory } from "@/components/backlink-history";
import { BacklinkResearch } from "@/components/backlink-research";
import { loadBacklinkTarget, reopenBacklinkTarget, storedBacklinkLimit } from "@/lib/research/backlinks";
import { loadProject, getWorkspaceRuntime } from "@/server/loaders";
import { isUuid } from "@/server/runtime";

export const metadata = { title: "Backlinks" };
export const maxDuration = 180;

export default async function BacklinksPage({ params }: { params: Promise<{ projectId: string }> }) {
  await requireUser();
  const { projectId } = await params;
  if (!isUuid(projectId)) notFound();
  const project = await loadProject(projectId);
  if (!project) notFound();
  if (project.systemKey !== null) redirect("/prospects/backlinks");
  const runtime = await getWorkspaceRuntime();
  const saved = await reopenBacklinkTarget(runtime.stores, project.id);
  const target = saved ?? project.primaryDomain;
  const panels = saved ? await loadBacklinkTarget(runtime.stores, project.id, saved) : { summary: null, referring: null, links: null };
  const history = await loadBacklinkHistory(runtime.stores, project.id, target);
  const decisions = await runtime.stores.disavow.list(project.id);
  const toxic = toxicReview({
    spamRows: history.spam?.rows ?? [],
    referring: (panels.referring?.rows ?? []).map((row) => ({ domain: row.domain, spamScore: row.backlinksSpamScore })),
    decisions,
  });
  return (
    <div className="space-y-4">
      <BacklinkResearch
        projectId={project.id}
        initialTarget={target}
        initialLimit={storedBacklinkLimit(panels.referring?.params ?? panels.links?.params)}
        {...panels}
      />
      <BacklinkHistory
        projectId={project.id}
        domain={project.primaryDomain}
        target={target}
        history={history.history?.rows ?? []}
        review={toxic.rows}
        scoresStored={toxic.scoresStored}
        gap={history.gap?.rows ?? []}
        gapError={history.gap?.error ?? null}
        historyError={history.history?.error ?? null}
      />
    </div>
  );
}
