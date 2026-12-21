import { DomainOverview } from "@/components/domain-overview";
import { getWorkspaceRuntime } from "@/server/loaders";
import { ensureProspectsProject } from "@/lib/projects/system";
import { loadDomainTarget, reopenProspectTarget } from "@/lib/research/domain";


export const metadata = { title: "Prospects" };
export const maxDuration = 180;

export default async function ProspectsPage() {
  const runtime = await getWorkspaceRuntime();
  const project = await ensureProspectsProject(runtime.stores);
  const reopened = await reopenProspectTarget(runtime.stores, project.id);
  const target = reopened && reopened !== "rival.example" ? reopened : null;
  const panels = target ? await loadDomainTarget(runtime.stores, project.id, target) : { overview: null, history: null, pages: null, keywords: null };
  return <DomainOverview projectId={project.id} scope="prospect" initialTarget={target ?? ""} marketKey="2840:en" {...panels} />;
}
