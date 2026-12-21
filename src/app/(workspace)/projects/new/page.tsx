import { createProjectAction } from "@/app/actions/projects";
import { requireUser } from "@/lib/auth/guard";
import { PageHeader } from "@/components/page-header";
import { ProjectForm } from "@/components/project-form";

export const metadata = { title: "New project" };

export default async function NewProjectPage() {
  await requireUser();
  return (
    <div className="space-y-4">
        <PageHeader
          title="New project"
          description="Domains are normalized: protocol, path, and a leading www are removed. Seed keywords, a business summary, a market, and at least one real competitor are required."
        />
      <div className="mx-auto max-w-xl">
        <ProjectForm action={createProjectAction} submitLabel="Create project" />
      </div>
    </div>
  );
}
