/**
 * One paid retry of this week's rank check after DataForSEO HTTP 402.
 *
 *   DATABASE_URL='postgres://...' DB_DRIVER=neon-http npm run ranks:retry-402 -- <project-uuid> --complete --budget-seconds 1800
 *
 * DB_DRIVER=neon-http uses Neon's WebSocket pool on port 443. Leave it unset to
 * keep the direct Postgres connection. The argument is the project id, not a
 * rank check id. --complete finishes keywords not yet stored or paid this week.
 */
import { config as loadEnv } from "dotenv";
import { pathToFileURL } from "node:url";
import { openOperatorDatabase, redactDbError } from "@/db/operator-connect";
import { createDataForSeoClient } from "@/lib/dataforseo/client";
import { finishPartialRankWeek, RANK_RETRY_DEFAULT_BUDGET_SECONDS, retryFailed402RankWeek } from "@/lib/ranks/retry-402";
import { isUuid } from "@/server/runtime";

loadEnv({ path: ".env.local" });
loadEnv({ path: ".env" });

function parseArgs(argv: string[]): { projectId: string; complete: boolean; budgetSeconds: number } | { error: string } {
  let projectId = "";
  let complete = false;
  let budgetSeconds = RANK_RETRY_DEFAULT_BUDGET_SECONDS;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index] ?? "";
    if (arg === "--complete") {
      complete = true;
      continue;
    }
    if (arg === "--budget-seconds") {
      const value = Number(argv[index + 1]);
      index += 1;
      if (!Number.isInteger(value) || value < 60 || value > 7200) return { error: "--budget-seconds must be an integer from 60 to 7200." };
      budgetSeconds = value;
      continue;
    }
    if (!projectId) {
      projectId = arg;
      continue;
    }
    return { error: "pass one project id." };
  }
  if (!isUuid(projectId)) return { error: "pass one project id." };
  return { projectId, complete, budgetSeconds };
}

async function main(): Promise<void> {
  const parsed = parseArgs(process.argv.slice(2));
  if ("error" in parsed) {
    console.error(`Failed: ${parsed.error}`);
    process.exitCode = 1;
    return;
  }
  const { projectId, complete, budgetSeconds } = parsed;
  if (!process.env.DATABASE_URL) {
    console.error("Failed: DATABASE_URL is not set.");
    process.exitCode = 1;
    return;
  }
  const opened = await openOperatorDatabase(process.env);
  try {
    const client = createDataForSeoClient(process.env);
    const result = complete
      ? await finishPartialRankWeek({
          projectId,
          stores: opened.stores,
          client,
          env: process.env,
          budgetMs: budgetSeconds * 1000,
        })
      : await retryFailed402RankWeek({
          projectId,
          stores: opened.stores,
          client,
          env: process.env,
          budgetMs: budgetSeconds * 1000,
        });
    if (!result.ok) {
      console.error(`Failed: ${result.error}`);
      process.exitCode = 1;
      return;
    }
    console.log(`Retried ranks for ${result.projectId}. Check ${result.checkId}. Recorded $${result.costUsd.toFixed(4)}.`);
    if (result.note) console.log(result.note);
  } finally {
    await opened.close().catch(() => undefined);
  }
}

function isDirectRun(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  return import.meta.url === pathToFileURL(entry).href;
}

function reportFailure(error: unknown): void {
  const { message, code } = redactDbError(error);
  console.error(`Failed: ${message}${code ? ` (${code})` : ""}`);
  process.exitCode = 1;
}

if (isDirectRun()) {
  main().catch(reportFailure);
}
