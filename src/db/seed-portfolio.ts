import { config } from "dotenv";
import { closeDb } from "@/db/client";
import { createPostgresStores } from "@/db/store";
import { ensureBacktestProjects } from "@/lib/schedule/ensure";
import { BACKTEST_PROJECT_COUNT } from "@/lib/schedule/profile";

config({ path: ".env.local" });
config({ path: ".env" });

async function main() {
  const stores = createPostgresStores();
  const projects = await ensureBacktestProjects(stores);
  console.log(`Portfolio has ${projects.length} projects (roster size ${BACKTEST_PROJECT_COUNT}). No research calls were made.`);
  await closeDb();
}

main().catch(async (error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  await closeDb().catch(() => undefined);
  process.exit(1);
});
