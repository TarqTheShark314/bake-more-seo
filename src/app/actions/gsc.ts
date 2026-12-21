"use server";

import { requireUser } from "@/lib/auth/guard";
import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { assignGscProperty } from "@/lib/gsc/assign";
import { gscUsesLiveData } from "@/lib/gsc/mode";
import { GSC_CHOICES_COOKIE, readGscChoicesForProject } from "@/lib/gsc/oauth";
import { handleGscSync } from "@/lib/gsc/sync";
import { getRuntime, isUuid } from "@/server/runtime";

export type GscPropertyFormState = { error: string | null };

export async function saveGscPropertyAction(_prev: GscPropertyFormState, formData: FormData): Promise<GscPropertyFormState> {
  await requireUser();
  const projectId = String(formData.get("projectId") ?? "");
  const property = String(formData.get("gscProperty") ?? "");
  if (!isUuid(projectId)) return { error: "Project not found." };
  const jar = await cookies();
  const choices = readGscChoicesForProject(jar.get(GSC_CHOICES_COOKIE)?.value ?? "", process.env, projectId);
  if (!choices) return { error: "That property list expired. Connect again." };
  const stores = getRuntime().stores;
  const result = await assignGscProperty(stores, { projectId, property, allowed: choices.sites });
  if (result.error) return result;
  if (gscUsesLiveData(process.env) && (await stores.gsc.getConnection(projectId))) {
    await handleGscSync({ stores, projectId, env: process.env, force: true });
  }
  jar.delete(GSC_CHOICES_COOKIE);
  revalidatePath(`/projects/${projectId}`);
  revalidatePath(`/projects/${projectId}/quick-wins`);
  revalidatePath(`/projects/${projectId}/keywords`);
  revalidatePath(`/projects/${projectId}/edit`);
  redirect(`/projects/${projectId}/quick-wins`);
}

export async function refreshGscAction(formData: FormData): Promise<void> {
  await requireUser();
  const projectId = String(formData.get("projectId") ?? "");
  if (!isUuid(projectId)) redirect("/");
  await handleGscSync({ stores: getRuntime().stores, projectId, env: process.env, force: true });
  revalidatePath(`/projects/${projectId}`);
  revalidatePath(`/projects/${projectId}/quick-wins`);
  revalidatePath(`/projects/${projectId}/keywords`);
  redirect(`/projects/${projectId}/quick-wins`);
}
