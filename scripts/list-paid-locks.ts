/**
 * List paid_call_locks. Read-only.
 *
 *   npm run locks:list
 *     Prints the SELECT statements and does not connect.
 *
 *   DATABASE_URL='postgres://...' npm run locks:list -- --execute
 *     Runs those SELECTs inside `begin read only` and prints the rows.
 *     That is BEGIN READ ONLY. SET TRANSACTION READ ONLY is the same mode and is not
 *     sent again, because Postgres only accepts it as the first statement. There is no write.
 *
 * Per project:
 *   select project_id, count(*)::int as lock_count,
 *          min(acquired_at) as oldest_acquired_at,
 *          max(acquired_at) as newest_acquired_at
 *   from paid_call_locks
 *   group by project_id
 *   order by project_id;
 *
 * Every lock:
 *   select project_id, fingerprint, endpoint, estimated_cost_usd, run_id, acquired_at
 *   from paid_call_locks
 *   order by project_id, acquired_at;
 */
import { PAID_CALL_LOCK_ROWS_SQL, PAID_CALL_LOCKS_BY_PROJECT_SQL } from "@/lib/cost/paid-locks";

async function main(): Promise<void> {
  const execute = process.argv.includes("--execute");
  console.log("-- paid_call_locks by project");
  console.log(PAID_CALL_LOCKS_BY_PROJECT_SQL + ";");
  console.log("");
  console.log("-- paid_call_locks rows");
  console.log(PAID_CALL_LOCK_ROWS_SQL + ";");
  if (!execute) {
    console.log("");
    console.log("No database connection. Pass --execute with DATABASE_URL to run the SELECTs.");
    return;
  }
  const url = process.env.DATABASE_URL;
  if (!url) {
    console.error("DATABASE_URL is required with --execute.");
    process.exitCode = 1;
    return;
  }
  const postgres = (await import("postgres")).default;
  const sql = postgres(url, { max: 1, prepare: false });
  try {
    const result = await sql.begin("read only", async (tx) => {
      const byProject = await tx.unsafe(PAID_CALL_LOCKS_BY_PROJECT_SQL);
      const rows = await tx.unsafe(PAID_CALL_LOCK_ROWS_SQL);
      return { byProject, rows };
    });
    console.log("");
    console.log(JSON.stringify(result, null, 2));
  } finally {
    await sql.end({ timeout: 1 });
  }
}

void main();
