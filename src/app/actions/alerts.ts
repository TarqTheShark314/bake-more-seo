"use server";

import { requireUser } from "@/lib/auth/guard";
import { revalidatePath } from "next/cache";
import { DomainError } from "@/lib/domains";
import { evaluateClientAlerts } from "@/lib/alerts/evaluate";
import { getRuntime, isUuid } from "@/server/runtime";

export type AlertFormState = { error: string | null; message: string | null };

function numberIn(raw: FormDataEntryValue | null, label: string, min: number, max: number, integer: boolean): number {
  const text = String(raw ?? "").trim();
  if (!/^\d+(\.\d{1,2})?$/.test(text)) throw new DomainError(`${label} must be a number from ${min} to ${max}.`);
  const value = Number(text);
  if (!Number.isFinite(value) || value < min || value > max || (integer && !Number.isInteger(value))) {
    throw new DomainError(`${label} must be a number from ${min} to ${max}.`);
  }
  return value;
}

export async function saveAlertSettingsAction(_prev: AlertFormState, formData: FormData): Promise<AlertFormState> {
  await requireUser();
  const projectId = String(formData.get("projectId") ?? "");
  if (!isUuid(projectId)) return { error: "Choose a project.", message: null };
  try {
    const runtime = getRuntime();
    const project = await runtime.stores.projects.get(projectId);
    if (!project || project.systemKey !== null) return { error: "Choose a client project.", message: null };
    await runtime.stores.alerts.saveSettings({
      projectId,
      rankDropPositions: numberIn(formData.get("rankDrop"), "Rank drop", 1, 50, true),
      healthDropPoints: numberIn(formData.get("healthDrop"), "Site health drop", 1, 50, false),
      trafficDropPct: numberIn(formData.get("trafficDrop"), "Traffic drop", 1, 90, false),
    });
    revalidatePath("/alerts");
    return { error: null, message: `Saved thresholds for ${project.name}.` };
  } catch (error) {
    if (error instanceof DomainError) return { error: error.message, message: null };
    throw error;
  }
}

export async function checkAlertsAction(): Promise<void> {
  await requireUser();
  const runtime = getRuntime();
  await evaluateClientAlerts(runtime.stores);
  revalidatePath("/alerts");
}

export async function markAlertReadAction(formData: FormData): Promise<void> {
  await requireUser();
  const projectId = String(formData.get("projectId") ?? "");
  const id = String(formData.get("id") ?? "");
  if (!isUuid(projectId) || !isUuid(id)) return;
  await getRuntime().stores.alerts.markRead(projectId, id, new Date());
  revalidatePath("/alerts");
}
