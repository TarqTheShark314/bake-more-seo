import { requireUser } from "@/lib/auth/guard";
import { notFound } from "next/navigation";
import { MonthlyReportView } from "@/components/monthly-report";
import { loadMonthlyReport, monthPeriod } from "@/lib/reports/monthly";
import { sharePath } from "@/lib/reports/schedule";
import { loadProject, getWorkspaceRuntime } from "@/server/loaders";
import { isUuid } from "@/server/runtime";

export const metadata = { title: "Monthly report" };

export default async function MonthlyReportPage({ params }: { params: Promise<{ projectId: string }> }) {
  await requireUser();
  const { projectId } = await params;
  if (!isUuid(projectId)) notFound();
  const project = await loadProject(projectId);
  if (!project || project.systemKey !== null) notFound();
  const runtime = await getWorkspaceRuntime();
  const now = new Date();
  const snapshot = await loadMonthlyReport(runtime.stores, project, now);
  const saved = await runtime.stores.monthlyReports.getByProjectPeriod(project.id, monthPeriod(now));
  return (
    <MonthlyReportView
      snapshot={snapshot}
      projectId={project.id}
      sharePath={saved ? sharePath(saved.token) : null}
      pdfHref={`/api/projects/${project.id}/reports/monthly`}
      showSave
    />
  );
}
