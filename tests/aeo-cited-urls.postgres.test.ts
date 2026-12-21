import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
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

describe.skipIf(!ready)("postgres AEO cited_urls", () => {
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
    const storeModule = await import("@/db/store");
    stores = storeModule.createPostgresStores();
    close = dbModule.closeDb;
  });

  afterAll(async () => {
    await close?.();
  });

  it("stores every cited source and falls back to the single cited url for rows without a list", async () => {
    const project = await stores.projects.create({
      name: "Cited urls",
      primaryDomain: "cited-urls.example",
      competitorDomains: [],
      monthlyApiBudgetUsd: 6,
      seedKeywords: ["agency"],
      businessSummary: "An agency.",
    });
    const check = await stores.aeo.createCheck({ projectId: project.id, mode: "mock", startedAt: new Date("2026-12-01T00:00:00.000Z") });
    const common = { projectId: project.id, checkId: check.id, promptId: null, prompt: "best agency", origin: "live" as const, mentioned: true, rankInAnswer: 1, competitorsNamed: [], excerpt: "x" };
    await stores.aeo.insertResults(project.id, [
      { ...common, engine: "perplexity", citedUrl: "https://cited-urls.example/", citedUrls: ["https://clutch.co/a", "https://cited-urls.example/"] },
      { ...common, engine: "claude", citedUrl: "https://clutch.co/b" },
    ]);
    const rows = await stores.aeo.listResults(project.id, check.id);
    const byEngine = new Map(rows.map((row) => [row.engine, row]));
    expect(byEngine.get("perplexity")?.citedUrls).toEqual(["https://clutch.co/a", "https://cited-urls.example/"]);
    expect(byEngine.get("claude")?.citedUrls).toEqual(["https://clutch.co/b"]);
    const loaded = await stores.aeo.resultsForChecks([check.id]);
    expect(loaded.find((row) => row.engine === "perplexity")?.citedUrls).toHaveLength(2);
  });
});
