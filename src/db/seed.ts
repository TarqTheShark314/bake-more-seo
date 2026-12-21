import { config } from "dotenv";
import { eq } from "drizzle-orm";
import { closeDb, getDb } from "@/db/client";
import { projects } from "@/db/schema";
import { createPostgresStores } from "@/db/store";
import { runSiteAudit } from "@/lib/audits/run";
import { ensureDemoAeo } from "@/lib/aeo/demo";
import { seedDemoGscProjects } from "@/lib/gsc/demo";
import { BMP_BUSINESS_SUMMARY, BMP_DOMAIN, BMP_NAME, BMP_SEED_KEYWORDS } from "@/lib/projects/bmp";
import { PROSPECTS_SYSTEM_KEY, ensureProspectsProject } from "@/lib/projects/system";
import { ensureDemoRankHistory } from "@/lib/ranks/demo";

config({ path: ".env.local" });
config({ path: ".env" });

const DEMO_NAME = "Riverbend (demo)";

async function main() {
  const db = getDb();
  const existing = await db.select({ id: projects.id }).from(projects).where(eq(projects.name, DEMO_NAME)).limit(1);
  let projectId = existing[0]?.id;
  if (!projectId) {
    const inserted = await db
      .insert(projects)
      .values({
        name: DEMO_NAME,
        primaryDomain: "riverbend.example",
        competitorDomains: ["homeschoolhive.example"],
        monthlyApiBudgetUsd: "40.00",
        crawlPageCap: 50,
        cmsProvider: "wordpress",
      })
      .returning({ id: projects.id });
    projectId = inserted[0]?.id;
    console.log("Seeded demo project Riverbend. No API calls were made.");
  } else {
    console.log("Demo project already exists. No API calls were made.");
  }
  if (!projectId) throw new Error("Could not seed the demo project.");

  const bmpRows = await db.select().from(projects);
  const bmp = bmpRows.find((row) => row.primaryDomain === BMP_DOMAIN || row.name.toLowerCase() === BMP_NAME.toLowerCase());
  if (!bmp) {
    await db.insert(projects).values({
      name: BMP_NAME,
      primaryDomain: BMP_DOMAIN,
      competitorDomains: [],
      monthlyApiBudgetUsd: "40.00",
      seedKeywords: [...BMP_SEED_KEYWORDS],
      businessSummary: BMP_BUSINESS_SUMMARY,
    });
    console.log("Seeded Bake More Pies with agency seed keywords. No API calls were made.");
  } else {
    await db
      .update(projects)
      .set({
        seedKeywords: [...BMP_SEED_KEYWORDS],
        businessSummary: BMP_BUSINESS_SUMMARY,
        updatedAt: new Date(),
      })
      .where(eq(projects.id, bmp.id));
    console.log("Updated Bake More Pies seed keywords and business summary. No API calls were made.");
  }

  const stores = createPostgresStores();
  const prospectsBefore = await stores.projects.getBySystemKey(PROSPECTS_SYSTEM_KEY);
  await ensureProspectsProject(stores);
  if (!prospectsBefore) console.log("Seeded Prospects project.");
  const project = await stores.projects.get(projectId);
  if (!project) throw new Error("Could not read the demo project.");
  const gsc = await seedDemoGscProjects(stores);
  if (gsc.blocked) console.log("Skipped demo Search Console rows. Production and live mode do not seed fixtures.");
  for (const domain of gsc.seeded) console.log(`Seeded Search Console rows for ${domain}.`);
  for (const domain of gsc.skipped) console.log(`Search Console rows already present for ${domain}.`);
  for (const domain of gsc.missing) console.log(`No project with primary domain ${domain}.`);
  const audit = await stores.audits.latestCompleted(projectId);
  if (!audit) {
    const result = await runSiteAudit({
      project,
      stores,
      env: { ...process.env, AUDIT_MODE: "mock", AUDIT_PLAYWRIGHT: "0" },
    });
    console.log(
      `Seeded demo audit from local HTML fixtures (${result.run.pagesCrawled} pages, ${result.run.issueCount} issues). No network calls were made.`,
    );
  }
  const ranksSeeded = await ensureDemoRankHistory(stores, project);
  if (ranksSeeded) {
    console.log("Seeded two mock rank weeks for Riverbend. No DataForSEO calls were made.");
  }
  const aeoSeeded = await ensureDemoAeo(stores, project);
  if (aeoSeeded) {
    console.log("Seeded two mock AEO checks for Riverbend. No DataForSEO calls were made.");
  }
  await closeDb();
}

main().catch(async (error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  await closeDb().catch(() => undefined);
  process.exit(1);
});
