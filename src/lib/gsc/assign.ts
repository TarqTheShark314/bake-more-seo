import { DomainError } from "@/lib/domains";
import { parseGscProperty } from "@/lib/gsc/property";
import { clientProjectError } from "@/lib/projects/system";
import type { ProjectDraft, Stores } from "@/lib/store/types";
import { isUuid } from "@/server/runtime";

function draftFromProject(project: {
  name: string;
  primaryDomain: string;
  competitorDomains: string[];
  monthlyApiBudgetUsd: number | null;
  crawlPageCap: number;
  cmsProvider: ProjectDraft["cmsProvider"];
  locationCode: number;
  languageCode: string;
  devices: ProjectDraft["devices"];
  rankCompetitorDomains: string[];
  seedKeywords: string[];
  businessSummary: string | null;
}, gscProperty: string): ProjectDraft {
  return {
    name: project.name,
    primaryDomain: project.primaryDomain,
    competitorDomains: project.competitorDomains,
    monthlyApiBudgetUsd: project.monthlyApiBudgetUsd,
    crawlPageCap: project.crawlPageCap,
    cmsProvider: project.cmsProvider,
    locationCode: project.locationCode,
    languageCode: project.languageCode,
    devices: project.devices,
    rankCompetitorDomains: project.rankCompetitorDomains,
    seedKeywords: project.seedKeywords,
    businessSummary: project.businessSummary,
    gscProperty,
  };
}

export async function assignGscProperty(
  stores: Stores,
  input: { projectId: string; property: string; allowed?: readonly string[] },
): Promise<{ error: string | null }> {
  if (!isUuid(input.projectId)) return { error: "Project not found." };
  const project = await stores.projects.get(input.projectId);
  if (!project) return { error: "Project not found." };
  const blocked = clientProjectError(project, "edit");
  if (blocked) return { error: blocked };
  if (input.allowed && !input.allowed.includes(input.property)) return { error: "Pick a property from this Google account." };
  let property: string | null;
  try {
    property = parseGscProperty(input.property);
  } catch (error) {
    if (error instanceof DomainError) return { error: error.message };
    throw error;
  }
  if (!property) return { error: "Pick a Search Console property." };
  const other = await stores.projects.getByGscProperty(property);
  if (other && other.id !== project.id) return { error: `That Search Console property is already on ${other.name}.` };
  const updated = await stores.projects.update(project.id, draftFromProject(project, property));
  if (!updated) return { error: "Project not found." };
  return { error: null };
}
