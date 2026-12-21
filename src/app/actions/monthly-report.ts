"use server";

import { requireUser } from "@/lib/auth/guard";
import { revalidatePath } from "next/cache";
import { monthPeriod } from "@/lib/reports/monthly";
import { saveMonthlyReport } from "@/lib/reports/schedule";
import { getRuntime, isUuid } from "@/server/runtime";

export async function saveMonthlyReportAction(formData: FormData): Promise<void> {
  await requireUser();
  const projectId = String(formData.get("projectId") ?? "");
  if (!isUuid(projectId)) return;
  const runtime = getRuntime();
  const project = await runtime.stores.projects.get(projectId);
  if (!project || project.systemKey !== null) return;
  await saveMonthlyReport(runtime.stores, project, new Date());
  revalidatePath(`/projects/${projectId}/report/monthly`);
  revalidatePath(`/projects/${projectId}/report`);
}

export async function revokeMonthlyReportAction(formData: FormData): Promise<void> {
  await requireUser();
  const projectId = String(formData.get("projectId") ?? "");
  if (!isUuid(projectId)) return;
  const runtime = getRuntime();
  const project = await runtime.stores.projects.get(projectId);
  if (!project || project.systemKey !== null) return;
  const now = new Date();
  await runtime.stores.monthlyReports.revoke(project.id, monthPeriod(now), now);
  revalidatePath(`/projects/${projectId}/report/monthly`);
  revalidatePath(`/projects/${projectId}/report`);
  revalidatePath("/share/reports/[token]", "page");
}
