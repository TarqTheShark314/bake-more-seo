import { notFound } from "next/navigation";
import { BudgetMeter } from "@/components/budget-meter";
import { ProjectPageHeader } from "@/components/project-header";
import { ProjectSyncWarnings } from "@/components/project-warnings";
import { syncWarningFingerprints } from "@/lib/alerts/sync-warnings";
import { requireUser } from "@/lib/auth/guard";
import { resolveDataForSeoConfig } from "@/lib/dataforseo/config";
import { marketLabel } from "@/lib/markets";
import { EMPTY_SUMMARY, getWorkspaceRuntime, loadMonthRollup, loadProject } from "@/server/loaders";
import { isUuid } from "@/server/runtime";

export default async function ProjectLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ projectId: string }>;
}) {
  await requireUser();
  const { projectId } = await params;
  if (!isUuid(projectId)) notFound();
  const project = await loadProject(projectId);
  if (!project) notFound();
  const runtime = await getWorkspaceRuntime();
  const warnings = await runtime.stores.alerts.listByFingerprints(project.id, syncWarningFingerprints());
  const rollup = await loadMonthRollup();
  const summary = rollup.get(project.id) ?? EMPTY_SUMMARY;
  const config = resolveDataForSeoConfig(process.env);
  const activeSource = config.mode === "live" ? "live" : "mock";

  return (
    <div className="space-y-4">
      <ProjectPageHeader
        projectId={project.id}
        name={project.name}
        domain={project.primaryDomain}
        market={marketLabel(project.locationCode, project.languageCode)}
      />
      <BudgetMeter projectId={project.id} budgetUsd={project.monthlyApiBudgetUsd} summary={summary} activeSource={activeSource} />
      <ProjectSyncWarnings notices={warnings} />
      {children}
    </div>
  );
}
