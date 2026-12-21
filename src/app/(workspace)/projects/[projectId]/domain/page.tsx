import { requireUser } from "@/lib/auth/guard";
import { notFound, redirect } from "next/navigation";
import { DomainOverview } from "@/components/domain-overview";
import { loadDomainTarget } from "@/lib/research/domain";
import { domainMarket } from "@/app/actions/domain";
import { loadProject, getWorkspaceRuntime } from "@/server/loaders";
import { isUuid } from "@/server/runtime";

export const metadata = { title: "Domain" };
export const maxDuration = 180;

export default async function DomainPage({ params }: { params: Promise<{ projectId: string }> }) {
  await requireUser();
  const { projectId } = await params;
  if (!isUuid(projectId)) notFound();
  const project = await loadProject(projectId);
  if (!project) notFound();
  if (project.systemKey !== null) redirect("/prospects");
  const panels = await loadDomainTarget((await getWorkspaceRuntime()).stores, project.id, project.primaryDomain);
  const market = await domainMarket(project);
  return <DomainOverview projectId={project.id} initialTarget={project.primaryDomain} marketKey={`${market.locationCode}:${market.languageCode}`} {...panels} />;
}
