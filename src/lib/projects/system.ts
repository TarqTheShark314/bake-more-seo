import type { Project, Stores } from "@/lib/store/types";

export const PROSPECTS_SYSTEM_KEY = "prospects";

export class SystemProjectConflict extends Error {
  constructor() {
    super("A project with this system key already exists.");
    this.name = "SystemProjectConflict";
  }
}

export function clientProjects<T extends { systemKey: string | null }>(projects: T[]): T[] {
  return projects.filter((project) => project.systemKey === null);
}

export function clientProjectError(project: { systemKey: string | null }, action: "edit" | "delete"): string | null {
  if (project.systemKey === null) return null;
  return action === "delete" ? "The Prospects project cannot be deleted." : "The Prospects project cannot be edited.";
}

export async function ensureProspectsProject(stores: Stores): Promise<Project> {
  const existing = await stores.projects.getBySystemKey(PROSPECTS_SYSTEM_KEY);
  if (existing) return existing;
  try {
    return await stores.projects.insertSystemProject({
      systemKey: PROSPECTS_SYSTEM_KEY,
      name: "Prospects",
      primaryDomain: "prospects.example",
      competitorDomains: [],
      monthlyApiBudgetUsd: 20,
      crawlPageCap: 1,
      gscProperty: null,
    });
  } catch (error) {
    if (error instanceof SystemProjectConflict) {
      const again = await stores.projects.getBySystemKey(PROSPECTS_SYSTEM_KEY);
      if (again) return again;
    }
    throw error;
  }
}
