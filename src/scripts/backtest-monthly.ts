import { config } from "dotenv";
import { drizzle } from "drizzle-orm/postgres-js";
import { inArray } from "drizzle-orm";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";
import { closeDb, getDb } from "@/db/client";
import { apiCache, apiSpend } from "@/db/schema";
import { createPostgresStores } from "@/db/store";
import { utcMonthStart } from "@/lib/cache/ttl";
import { roundUsd } from "@/lib/cost/money";
import { resolveDataForSeoConfig } from "@/lib/dataforseo/config";
import { formatMonthlyBacktest, runMonthlyBacktest } from "@/lib/schedule/backtest";
import { ensureBacktestProjects } from "@/lib/schedule/ensure";
import { BACKTEST_AUDIT_COUNT, BACKTEST_PROJECT_COUNT } from "@/lib/schedule/profile";
import { coldStartInBand, quoteMockExecuted, quoteRoster } from "@/lib/schedule/quote";
import { backtestRoster } from "@/lib/schedule/roster";

config({ path: ".env.local" });
config({ path: ".env" });

async function applyMigrations() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set.");
  const sql = postgres(url, { max: 1, prepare: false });
  await migrate(drizzle(sql), { migrationsFolder: "./drizzle" });
  await sql.end();
}

async function main() {
  const mode = resolveDataForSeoConfig(process.env);
  if (mode.mode !== "mock") {
    throw new Error("backtest:monthly refuses to run unless DATAFORSEO_MODE=mock. No vendor call was made.");
  }
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is not set.");

  await applyMigrations();
  const stores = createPostgresStores();
  const projects = await ensureBacktestProjects(stores);
  if (projects.length !== BACKTEST_PROJECT_COUNT) {
    throw new Error(`Expected ${BACKTEST_PROJECT_COUNT} projects, found ${projects.length}.`);
  }

  const ids = projects.map((project) => project.id);
  const db = getDb();
  await db.delete(apiSpend).where(inArray(apiSpend.projectId, ids));
  await db.delete(apiCache).where(inArray(apiCache.projectId, ids));

  const now = new Date();
  const report = await runMonthlyBacktest({
    stores,
    projects,
    now,
    auditCount: BACKTEST_AUDIT_COUNT,
    env: { ...process.env, AUDIT_MODE: "mock", AUDIT_PLAYWRIGHT: "0", DATAFORSEO_MODE: "mock" },
  });

  let ledger = 0;
  const month = utcMonthStart(now);
  for (const project of projects) {
    ledger = roundUsd(ledger + (await stores.spend.monthSpend(project.id, month, "mock")));
  }

  const planned = quoteRoster(backtestRoster());
  const executed = quoteMockExecuted(backtestRoster());
  console.log(formatMonthlyBacktest(report));
  console.log(`Planned quote if every page is full: ${planned.costUsd.toFixed(4)}`);
  console.log(`Expected mock executed total: ${executed.toFixed(4)}`);
  console.log(`Ledger mock spend after cold + warm + audits: ${ledger.toFixed(4)}`);

  const failures: string[] = [];
  if (!coldStartInBand(planned.costUsd) || planned.costUsd > report.ceilingUsd) {
    failures.push(`Planned quote $${planned.costUsd} is outside $${report.floorUsd}–$${report.ceilingUsd}.`);
  }
  if (executed > planned.costUsd || executed > report.ceilingUsd) {
    failures.push(`Expected mock total $${executed} is above the planned quote $${planned.costUsd}.`);
  }
  if (report.cold.costUsd !== executed) {
    failures.push(`Executed cold start $${report.cold.costUsd} does not match the mock total $${executed}.`);
  }
  if (report.warm.costUsd !== 0 || report.warm.vendorCalls !== 0) {
    failures.push(`Warm pass cost $${report.warm.costUsd} with ${report.warm.vendorCalls} vendor calls.`);
  }
  if (report.audits.ran !== BACKTEST_AUDIT_COUNT || report.audits.failed !== 0) {
    failures.push(`Audits ran ${report.audits.ran}, failed ${report.audits.failed}.`);
  }
  if (report.audits.spendUsd !== 0) failures.push(`Audits recorded $${report.audits.spendUsd} of API spend.`);
  if (ledger !== report.cold.costUsd) {
    failures.push(`Ledger $${ledger} does not match cold pass $${report.cold.costUsd}.`);
  }
  if (failures.length > 0) {
    throw new Error(failures.join(" "));
  }
  await closeDb();
}

main().catch(async (error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  await closeDb().catch(() => undefined);
  process.exit(1);
});
