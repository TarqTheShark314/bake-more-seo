import { backtestRoster } from "@/lib/schedule/roster";
import type { Project, Stores } from "@/lib/store/types";

/** Insert the 80-project roster. Existing domains are updated to the roster budget and competitors. */
export async function ensureBacktestProjects(stores: Stores): Promise<Project[]> {
  const existing = await stores.projects.list();
  const byDomain = new Map(existing.map((project) => [project.primaryDomain, project]));
  const saved: Project[] = [];
  for (const entry of backtestRoster()) {
    const found = byDomain.get(entry.primaryDomain);
    if (!found) {
      saved.push(
        await stores.projects.create({
          name: entry.name,
          primaryDomain: entry.primaryDomain,
          competitorDomains: entry.competitorDomains,
          monthlyApiBudgetUsd: entry.monthlyApiBudgetUsd,
          crawlPageCap: entry.primaryDomain === "riverbend.example" ? 50 : 25,
          cmsProvider: entry.primaryDomain === "riverbend.example" ? "wordpress" : null,
          seedKeywords: entry.seedKeywords,
          businessSummary: entry.businessSummary,
          locationCode: entry.locationCode,
          languageCode: entry.languageCode,
        }),
      );
      continue;
    }
    if (found.systemKey !== null) continue;
    const updated = await stores.projects.update(found.id, {
      name: entry.name,
      primaryDomain: entry.primaryDomain,
      competitorDomains: entry.competitorDomains,
      monthlyApiBudgetUsd: entry.monthlyApiBudgetUsd,
      crawlPageCap: found.crawlPageCap,
      cmsProvider: found.cmsProvider,
      seedKeywords: entry.seedKeywords,
      businessSummary: entry.businessSummary,
    });
    saved.push(updated ?? found);
  }
  return saved;
}
