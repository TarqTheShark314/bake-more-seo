import { config } from "dotenv";
import { closeDb } from "@/db/client";
import { createPostgresStores } from "@/db/store";
import { projectSetupGaps } from "@/lib/projects/setup";

config({ path: ".env.local" });
config({ path: ".env" });

async function main() {
  const stores = createPostgresStores();
  const projects = await stores.projects.list();
  let flagged = 0;
  for (const project of projects) {
    if (project.systemKey) {
      console.log(`${project.name} (${project.primaryDomain}) is a system project. Seeds stay empty.`);
      continue;
    }
    const gaps = projectSetupGaps(project);
    if (gaps.length === 0) {
      console.log(`${project.name} (${project.primaryDomain}) is ready.`);
      continue;
    }
    flagged += 1;
    console.log(`${project.name} (${project.primaryDomain})`);
    for (const gap of gaps) console.log(`  - ${gap.step}: ${gap.reason}`);
  }
  console.log(`${flagged} project${flagged === 1 ? "" : "s"} need setup. No keywords were written.`);
  await closeDb();
}

main().catch(async (error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  try {
    await closeDb();
  } catch {
    /* already closed */
  }
  process.exit(1);
});
