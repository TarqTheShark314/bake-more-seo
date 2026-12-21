import { requireUser } from "@/lib/auth/guard";
import { notFound } from "next/navigation";
import { BrandMentions } from "@/components/brand-mentions";
import { PageHeader } from "@/components/page-header";
import { loadBrandMentions, mentionHistory } from "@/lib/mentions/run";
import { loadProject, getWorkspaceRuntime } from "@/server/loaders";
import { isUuid } from "@/server/runtime";

export const metadata = { title: "Brand mentions" };
export const maxDuration = 180;

export default async function MentionsPage({
  params,
  searchParams,
}: {
  params: Promise<{ projectId: string }>;
  searchParams: Promise<{ error?: string }>;
}) {
  await requireUser();
  const { projectId } = await params;
  const query = await searchParams;
  if (!isUuid(projectId)) notFound();
  const project = await loadProject(projectId);
  if (!project || project.systemKey !== null) notFound();
  const runtime = await getWorkspaceRuntime();
  const brandIsDomain = project.name.toLowerCase() === project.primaryDomain.toLowerCase();
  const stored = brandIsDomain ? null : await loadBrandMentions(runtime.stores, project.id, project.name);
  const history = await mentionHistory(runtime.stores, project.id);
  return (
    <div className="space-y-4">
      <PageHeader
        title="Brand mentions"
        description="Web mentions of the brand name from DataForSEO Content Analysis. The check uses the project budget and does not run when the estimate would pass the cap."
      />
      <BrandMentions
        projectId={project.id}
        domain={project.primaryDomain}
        defaultBrand={project.name}
        brandIsDomain={brandIsDomain}
        mentions={stored?.rows ?? []}
        count={stored ? stored.rows.length : null}
        history={history}
        error={query.error ?? stored?.error ?? null}
      />
    </div>
  );
}
