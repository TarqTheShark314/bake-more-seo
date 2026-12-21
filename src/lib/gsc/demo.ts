import { gscAllowsDemoRows } from "@/lib/gsc/mode";
import type { Project, Stores } from "@/lib/store/types";

export const RIVERBEND_DEMO_DOMAIN = "riverbend.example";
export const RIVERBEND_CATTLE_DOMAIN = "riverbendcattlecompany.com";
export const RIVERBEND_GSC_PROPERTY = "sc-domain:riverbend.example";
export const RIVERBEND_CATTLE_GSC_PROPERTY = "sc-domain:riverbendcattlecompany.com";
export const RIVERBEND_GSC_PERIOD = "2026-10";

export const RIVERBEND_GSC_ROWS = [
  { query: "apple pie near me", page: "https://riverbend.example/order", clicks: 40, impressions: 900, ctr: 40 / 900, position: 6.2 },
  { query: "pecan pie", page: null, clicks: 12, impressions: 500, ctr: 12 / 500, position: 14 },
  { query: "order pumpkin pie", page: null, clicks: 4, impressions: 120, ctr: 4 / 120, position: 20 },
  { query: "pie shop", page: null, clicks: 3, impressions: 80, ctr: 3 / 80, position: 4 },
  { query: "bakery", page: null, clicks: 90, impressions: 2000, ctr: 90 / 2000, position: 2.1 },
  { query: "best pie", page: null, clicks: 20, impressions: 1000, ctr: 20 / 1000, position: 3.9 },
  { query: "pie crust recipe", page: null, clicks: 6, impressions: 300, ctr: 6 / 300, position: 22.4 },
] as const;

const DEMO_GSC_DOMAINS = [RIVERBEND_DEMO_DOMAIN, RIVERBEND_CATTLE_DOMAIN] as const;

export type DemoGscSeedResult = {
  seeded: string[];
  skipped: string[];
  missing: string[];
  blocked: boolean;
};

/** Fixture rows. Live rows are never treated as fixtures. Manual leftovers match the October 2026 pie snapshot exactly. */
export function isSeededDemoSnapshot(row: {
  source?: string;
  period: string;
  query: string;
  clicks?: number;
  impressions?: number;
  position?: number;
}): boolean {
  if (row.source === "live") return false;
  if (row.source === "demo") return true;
  if (row.period !== RIVERBEND_GSC_PERIOD) return false;
  return RIVERBEND_GSC_ROWS.some(
    (fixture) => fixture.query === row.query && fixture.clicks === row.clicks && fixture.impressions === row.impressions && fixture.position === row.position,
  );
}

export function demoGscPropertyFor(primaryDomain: string): string {
  return primaryDomain === RIVERBEND_CATTLE_DOMAIN ? RIVERBEND_CATTLE_GSC_PROPERTY : RIVERBEND_GSC_PROPERTY;
}

export function demoGscRowsFor(primaryDomain: string) {
  return RIVERBEND_GSC_ROWS.map((row) => ({
    ...row,
    page: primaryDomain === RIVERBEND_CATTLE_DOMAIN ? row.page?.replaceAll(RIVERBEND_DEMO_DOMAIN, RIVERBEND_CATTLE_DOMAIN) ?? null : row.page,
  }));
}

export async function ensureDemoGsc(
  stores: Stores,
  project: Project,
  env: Record<string, string | undefined> = process.env,
): Promise<boolean> {
  if (!gscAllowsDemoRows(env)) return false;
  if ((await stores.gsc.countRows(project.id)) > 0) return false;
  if (project.gscProperty === null) {
    await stores.projects.update(project.id, {
      name: project.name,
      primaryDomain: project.primaryDomain,
      competitorDomains: project.competitorDomains,
      monthlyApiBudgetUsd: project.monthlyApiBudgetUsd,
      crawlPageCap: project.crawlPageCap,
      cmsProvider: project.cmsProvider,
      gscProperty: demoGscPropertyFor(project.primaryDomain),
    });
  }
  await stores.gsc.upsertRows(
    project.id,
    RIVERBEND_GSC_PERIOD,
    demoGscRowsFor(project.primaryDomain).map((row) => ({ ...row, source: "demo" as const })),
  );
  return true;
}

/** Attach the October 2026 pie snapshot to an existing Riverbend project. Does not create projects. */
export async function seedDemoGscProjects(
  stores: Stores,
  env: Record<string, string | undefined> = process.env,
): Promise<DemoGscSeedResult> {
  if (!gscAllowsDemoRows(env)) return { seeded: [], skipped: [], missing: [], blocked: true };
  const projects = await stores.projects.list();
  const seeded: string[] = [];
  const skipped: string[] = [];
  const missing: string[] = [];
  for (const domain of DEMO_GSC_DOMAINS) {
    const project = projects.find((item) => item.primaryDomain === domain && item.systemKey === null);
    if (!project) {
      missing.push(domain);
      continue;
    }
    if (await ensureDemoGsc(stores, project, env)) seeded.push(domain);
    else skipped.push(domain);
  }
  return { seeded, skipped, missing, blocked: false };
}
