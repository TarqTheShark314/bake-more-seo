import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createMemoryStores } from "@/lib/store/memory";
import type { Stores } from "@/lib/store/types";

const url = process.env.CI === "true" && process.env.DATABASE_URL ? process.env.DATABASE_URL : "postgres://seo:seo@localhost:5432/seo_test";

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
if (!ready && process.env.CI) throw new Error(`CI could not connect to Postgres at ${url}`);

async function exercise(stores: Stores) {
  const project = await stores.projects.create({
    name: "Light list",
    primaryDomain: `light-${Date.now()}.example`,
    competitorDomains: [],
    monthlyApiBudgetUsd: 6,
    seedKeywords: ["beef"],
    businessSummary: "Sells beef.",
  });
  const big = { tasks: [{ result: [{ items: Array.from({ length: 500 }, (_, i) => ({ keyword: `kw ${i}`, blob: "x".repeat(200) })) }] }] };
  const fetchedAt = new Date("2026-12-01T00:00:00.000Z");
  await stores.cache.upsert({
    projectId: project.id,
    endpoint: "labs.ranked_keywords",
    paramsHash: "hash-1",
    params: { target: "light.example" },
    rawPayload: big,
    rows: [{ keyword: "kw 0" }],
    meta: { totalCount: 1, itemsCount: 1 },
    costUsd: 0.01,
    source: "live",
    fetchedAt,
    expiresAt: new Date("2027-01-01T00:00:00.000Z"),
  });
  const listed = await stores.cache.list(project.id, "labs.ranked_keywords", 400);
  expect(listed).toHaveLength(1);
  expect(listed[0]!.rows).toEqual([{ keyword: "kw 0" }]);
  expect(listed[0]!.params).toEqual({ target: "light.example" });
  expect(JSON.stringify(listed[0]!.rawPayload)).toBe("{}");
  const full = await stores.cache.get(project.id, "labs.ranked_keywords", "hash-1");
  expect(JSON.stringify(full?.rawPayload).length).toBeGreaterThan(100_000);
}

describe("cache list leaves the raw vendor payload in the database", () => {
  it("memory store", async () => {
    await exercise(createMemoryStores());
  });

  describe.skipIf(!ready)("postgres store", () => {
    let stores: Stores;
    let close: () => Promise<void>;
    beforeAll(async () => {
      process.env.DATABASE_URL = url;
      const { drizzle } = await import("drizzle-orm/postgres-js");
      const { migrate } = await import("drizzle-orm/postgres-js/migrator");
      const sql = postgres(url, { max: 1, prepare: false });
      await migrate(drizzle(sql), { migrationsFolder: "./drizzle" });
      await sql.end();
      const dbModule = await import("@/db/client");
      stores = (await import("@/db/store")).createPostgresStores();
      close = dbModule.closeDb;
    });
    afterAll(async () => {
      await close?.();
    });
    it("postgres", async () => {
      await exercise(stores);
    });
  });
});
