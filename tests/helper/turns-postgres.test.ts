import { drizzle, type PostgresJsDatabase } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";
import { afterAll, beforeAll, describe } from "vitest";
import * as schema from "@/db/schema";
import { helperTurns } from "@/db/schema";
import { createPostgresTurnStore } from "@/db/helper-turn-store";
import { registerTurnStoreCases } from "./turn-store-suite";

const url = "postgres://seo:seo@localhost:5432/seo_test";

async function canConnect(): Promise<boolean> {
  const sql = postgres(url, { max: 1, connect_timeout: 3 });
  try {
    await sql`select 1`;
    return true;
  } catch {
    return false;
  } finally {
    await sql.end({ timeout: 1 }).catch(() => undefined);
  }
}

const ready = await canConnect();

describe.skipIf(!ready)("postgres helper turn store", () => {
  let sql: ReturnType<typeof postgres>;
  let db: PostgresJsDatabase<typeof schema>;

  beforeAll(async () => {
    sql = postgres(url, { max: 4, prepare: false });
    db = drizzle(sql, { schema });
    await migrate(db, { migrationsFolder: "./drizzle" });
  });

  afterAll(async () => {
    await sql?.end({ timeout: 5 });
  });

  registerTurnStoreCases(async () => {
    let now = 5_000;
    await db.delete(helperTurns);
    return {
      store: createPostgresTurnStore({ db, now: () => now }),
      at(next: number) {
        now = next;
      },
    };
  });
});
