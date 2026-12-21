"use server";

import { requireUser } from "@/lib/auth/guard";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { DomainError } from "@/lib/domains";
import { clientProjectError } from "@/lib/projects/system";
import { validateProjectInput } from "@/lib/projects/validation";
import { getRuntime, isUuid } from "@/server/runtime";

export type ProjectFormState = { error: string | null };

function readDraft(formData: FormData) {
  return validateProjectInput({
    name: String(formData.get("name") ?? ""),
    primaryDomain: String(formData.get("primaryDomain") ?? ""),
    competitorDomainsRaw: String(formData.get("competitorDomains") ?? ""),
    monthlyApiBudgetRaw: String(formData.get("monthlyApiBudget") ?? ""),
    budgetUncapped: formData.get("budgetUncapped") === "on",
    crawlPageCapRaw: String(formData.get("crawlPageCap") ?? ""),
    cmsProviderRaw: String(formData.get("cmsProvider") ?? ""),
    gscPropertyRaw: String(formData.get("gscProperty") ?? ""),
    seedKeywordsRaw: String(formData.get("seedKeywords") ?? ""),
    businessSummaryRaw: String(formData.get("businessSummary") ?? ""),
    brandTermsRaw: String(formData.get("brandTerms") ?? ""),
    competitorBrandTermsRaw: String(formData.get("competitorBrandTerms") ?? ""),
    marketRaw: String(formData.get("market") ?? ""),
    hasPhysicalLocation: formData.get("hasPhysicalLocation") === "on",
    physicalAddressRaw: String(formData.get("physicalAddress") ?? ""),
    physicalCityRaw: String(formData.get("physicalCity") ?? ""),
  });
}

async function propertyConflict(gscProperty: string | null, id?: string): Promise<string | null> {
  if (gscProperty === null) return null;
  const other = await getRuntime().stores.projects.getByGscProperty(gscProperty);
  if (other && other.id !== id) return `That Search Console property is already on ${other.name}.`;
  return null;
}

export async function createProjectAction(_prev: ProjectFormState, formData: FormData): Promise<ProjectFormState> {
  await requireUser();
  try {
    const draft = readDraft(formData);
    const conflict = await propertyConflict(draft.gscProperty);
    if (conflict) return { error: conflict };
    const project = await getRuntime().stores.projects.create({
      ...draft,
      gscProperty: draft.gscProperty,
      locationCode: draft.locationCode ?? undefined,
      languageCode: draft.languageCode ?? undefined,
    });
    revalidatePath("/");
    redirect(`/projects/${project.id}`);
  } catch (error) {
    if (error instanceof DomainError) return { error: error.message };
    throw error;
  }
}

export async function updateProjectAction(_prev: ProjectFormState, formData: FormData): Promise<ProjectFormState> {
  await requireUser();
  const id = String(formData.get("projectId") ?? "");
  if (!isUuid(id)) return { error: "Project not found." };
  const project = await getRuntime().stores.projects.get(id);
  if (!project) return { error: "Project not found." };
  const blocked = clientProjectError(project, "edit");
  if (blocked) return { error: blocked };
  try {
    const draft = readDraft(formData);
    const conflict = await propertyConflict(draft.gscProperty, id);
    if (conflict) return { error: conflict };
    const updated = await getRuntime().stores.projects.update(id, {
      ...draft,
      gscProperty: draft.gscProperty,
      locationCode: draft.locationCode ?? undefined,
      languageCode: draft.languageCode ?? undefined,
    });
    if (!updated) return { error: "Project not found." };
    revalidatePath("/");
    revalidatePath(`/projects/${id}`);
    redirect(`/projects/${id}`);
  } catch (error) {
    if (error instanceof DomainError) return { error: error.message };
    throw error;
  }
}

export async function deleteProjectAction(_prev: ProjectFormState, formData: FormData): Promise<ProjectFormState> {
  await requireUser();
  const id = String(formData.get("projectId") ?? "");
  if (!isUuid(id)) return { error: "Project not found." };
  const project = await getRuntime().stores.projects.get(id);
  if (!project) return { error: "Project not found." };
  const blocked = clientProjectError(project, "delete");
  if (blocked) return { error: blocked };
  if (formData.get("confirm") !== "on") {
    return { error: "Confirm deletion before removing the project and its cached research." };
  }
  const removed = await getRuntime().stores.projects.delete(id);
  if (!removed) return { error: "Project not found." };
  revalidatePath("/");
  redirect("/");
}
