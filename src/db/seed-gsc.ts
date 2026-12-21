import { config } from "dotenv";
import { closeDb } from "@/db/client";
import { createPostgresStores } from "@/db/store";
import { gscAllowsDemoRows } from "@/lib/gsc/mode";
import { seedDemoGscProjects } from "@/lib/gsc/demo";

config({ path: ".env.local" });
config({ path: ".env" });

async function main() {
  if (!gscAllowsDemoRows(process.env)) {
    throw new Error("Refusing to seed demo Search Console rows in production or live mode. No rows were written.");
  }
  const stores = createPostgresStores();
  const gsc = await seedDemoGscProjects(stores);
  for (const domain of gsc.seeded) console.log(`Seeded Search Console rows for ${domain}.`);
  for (const domain of gsc.skipped) console.log(`Search Console rows already present for ${domain}.`);
  for (const domain of gsc.missing) console.log(`No project with primary domain ${domain}.`);
  if (!gsc.seeded.includes("riverbendcattlecompany.com") && !gsc.skipped.includes("riverbendcattlecompany.com")) {
    throw new Error("Riverbend Cattle Company (riverbendcattlecompany.com) was not found. No rows were invented for a new project.");
  }
  await closeDb();
}

main().catch(async (error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  await closeDb().catch(() => undefined);
  process.exit(1);
});
