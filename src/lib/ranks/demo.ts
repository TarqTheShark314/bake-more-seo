import { DAY_MS } from "@/lib/cache/ttl";
import { DataForSeoClient } from "@/lib/dataforseo/client";
import { runProjectRankCheck } from "@/lib/ranks/run";
import type { Project, Stores } from "@/lib/store/types";

export const DEMO_RANK_KEYWORDS = [
  "apple pie",
  "pie crust recipe",
  "best pie shop",
  "homemade pie",
  "pecan pie",
  "pumpkin pie",
  "pie delivery",
  "bakery near me",
];

export const DEMO_RANK_COMPETITORS = ["homeschoolhive.example", "piedough.example", "crustlab.example"];

/** Two mock weeks for the Riverbend demo. No network calls. */
export async function ensureDemoRankHistory(stores: Stores, project: Project, now = new Date()): Promise<boolean> {
  const existing = await stores.ranks.latestCompleted(project.id);
  if (existing) return false;
  const updated = await stores.projects.update(project.id, {
    name: project.name,
    primaryDomain: project.primaryDomain,
    competitorDomains: project.competitorDomains,
    monthlyApiBudgetUsd: project.monthlyApiBudgetUsd,
    crawlPageCap: project.crawlPageCap,
    cmsProvider: project.cmsProvider,
    locationCode: 2840,
    languageCode: "en",
    devices: ["desktop", "mobile"],
    rankCompetitorDomains: DEMO_RANK_COMPETITORS,
  });
  if (!updated) return false;
  await stores.ranks.replaceKeywords(
    updated.id,
    DEMO_RANK_KEYWORDS.flatMap((keyword) =>
      (["desktop", "mobile"] as const).map((device) => ({
        projectId: updated.id,
        keyword,
        locationCode: 2840,
        device,
      })),
    ),
  );
  const client = new DataForSeoClient({ config: { mode: "mock", reason: "explicit" } });
  const env = { ...process.env, DATAFORSEO_MODE: "mock" };
  await runProjectRankCheck({
    project: updated,
    stores,
    client,
    env,
    now: new Date(now.getTime() - 7 * DAY_MS),
    force: true,
  });
  await runProjectRankCheck({ project: updated, stores, client, env, now, force: true });
  return true;
}
