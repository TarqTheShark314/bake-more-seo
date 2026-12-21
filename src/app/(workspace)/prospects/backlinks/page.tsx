import { BacklinkResearch } from "@/components/backlink-research";
import { getWorkspaceRuntime } from "@/server/loaders";
import { ensureProspectsProject } from "@/lib/projects/system";
import { loadBacklinkTarget, reopenBacklinkTarget, storedBacklinkLimit } from "@/lib/research/backlinks";


export const metadata = { title: "Prospect backlinks" };
export const maxDuration = 180;

export default async function ProspectBacklinksPage() {
  const runtime = await getWorkspaceRuntime();
  const project = await ensureProspectsProject(runtime.stores);
  const target = await reopenBacklinkTarget(runtime.stores, project.id);
  const panels = target
    ? await loadBacklinkTarget(runtime.stores, project.id, target)
    : { summary: null, referring: null, links: null };
  return (
    <BacklinkResearch
      projectId={project.id}
      scope="prospect"
      initialTarget={target ?? ""}
      initialLimit={storedBacklinkLimit(panels.referring?.params ?? panels.links?.params)}
      {...panels}
    />
  );
}
