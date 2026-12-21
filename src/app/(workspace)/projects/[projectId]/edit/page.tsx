import { requireUser } from "@/lib/auth/guard";
import { notFound } from "next/navigation";
import { updateProjectAction } from "@/app/actions/projects";
import { DeleteProject } from "@/components/delete-project";
import { ProjectForm } from "@/components/project-form";
import { loadProject } from "@/server/loaders";
import { isUuid } from "@/server/runtime";

export const metadata = { title: "Edit project" };

export default async function EditProjectPage({ params }: { params: Promise<{ projectId: string }> }) {
  await requireUser();
  const { projectId } = await params;
  if (!isUuid(projectId)) notFound();
  const project = await loadProject(projectId);
  if (!project) notFound();
  if (project.systemKey !== null) {
    return <p className="lede">This is the shared Prospects project. It is not a client, and it cannot be edited or deleted.</p>;
  }
  return (
    <div className="mx-auto max-w-xl space-y-8">
      <div>
        <h2 className="section-title">Edit project</h2>
        <p className="lede mt-1">Changing the domain does not delete older cached snapshots. New runs use the updated domain.</p>
      </div>
      <ProjectForm
        action={updateProjectAction}
        submitLabel="Save changes"
        projectId={project.id}
        initial={{
          name: project.name,
          primaryDomain: project.primaryDomain,
          competitorDomains: project.competitorDomains,
          monthlyApiBudgetUsd: project.monthlyApiBudgetUsd,
          crawlPageCap: project.crawlPageCap,
          cmsProvider: project.cmsProvider,
          gscProperty: project.gscProperty ?? "",
          seedKeywords: project.seedKeywords,
          businessSummary: project.businessSummary,
          brandTerms: project.brandTerms,
          competitorBrandTerms: project.competitorBrandTerms,
          locationCode: project.locationCode,
          languageCode: project.languageCode,
          hasPhysicalLocation: project.hasPhysicalLocation,
          physicalAddress: project.physicalAddress,
          physicalCity: project.physicalCity,
        }}
      />
      <DeleteProject projectId={project.id} name={project.name} />
    </div>
  );
}
