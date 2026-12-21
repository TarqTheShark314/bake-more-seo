import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Stores } from "@/lib/store/types";
import { expectNoCrossProjectData, seedCrossProjectLeak } from "./cross-project-scope";

const configured = process.env.DATABASE_URL;
const url =
  configured && /localhost|127\.0\.0\.1/.test(configured)
    ? configured
    : "postgres://seo:seo@localhost:5432/seo_test";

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

describe.skipIf(!ready)("postgres saved results stay on the project", () => {
  let stores: Stores;
  let close: () => Promise<void>;
  const created: string[] = [];

  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    const { drizzle } = await import("drizzle-orm/postgres-js");
    const { migrate } = await import("drizzle-orm/postgres-js/migrator");
    const sql = postgres(url, { max: 1, prepare: false });
    await migrate(drizzle(sql), { migrationsFolder: "./drizzle" });
    await sql.end();
    const dbModule = await import("@/db/client");
    const storeModule = await import("@/db/store");
    stores = storeModule.createPostgresStores();
    close = dbModule.closeDb;
  });

  afterAll(async () => {
    for (const id of created) {
      await stores.projects.delete(id).catch(() => undefined);
    }
    await close?.();
  });

  it("does not return the other project's traffic, gap, or report rows", async () => {
    const { river, hive } = await seedCrossProjectLeak(stores);
    created.push(river.id, hive.id);
    await expectNoCrossProjectData(stores, river);
    const hiveGap = await stores.keywordGaps.listRuns(hive.id, 10);
    expect(hiveGap.some((run) => run.competitors.includes("curriculum.example"))).toBe(true);
    const riverGap = await stores.keywordGaps.listRuns(river.id, 10);
    expect(riverGap.every((run) => run.projectId === river.id)).toBe(true);
  });
});
