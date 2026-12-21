"use server";

import { requireUser } from "@/lib/auth/guard";
import { revalidatePath } from "next/cache";
import { DomainError } from "@/lib/domains";
import { runBrandMentions } from "@/lib/mentions/run";
import { getRuntime, isUuid } from "@/server/runtime";

export async function runBrandMentionsAction(formData: FormData): Promise<void> {
  await requireUser();
  const projectId = String(formData.get("projectId") ?? "");
  if (!isUuid(projectId)) return;
  const runtime = getRuntime();
  const project = await runtime.stores.projects.get(projectId);
  if (!project || project.systemKey !== null || runtime.config.mode === "misconfigured") return;
  try {
    await runBrandMentions(
      { stores: runtime.stores, client: runtime.client, budgetSource: runtime.budgetSource },
      { projectId, domain: project.primaryDomain, keyword: String(formData.get("keyword") ?? ""), refresh: false },
    );
  } catch (error) {
    if (error instanceof DomainError) return;
    throw error;
  }
  revalidatePath(`/projects/${projectId}/mentions`);
}
