import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { etMonthStart } from "@/lib/cache/ttl";
import { createPostgresStores } from "@/db/store";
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

async function exerciseStores(stores: Stores) {
  const project = await stores.projects.create({
    name: "Riverbend",
    primaryDomain: "riverbend.example",
    competitorDomains: [],
    monthlyApiBudgetUsd: 6,
    seedKeywords: ["grass fed beef"],
    businessSummary: "Sells grass-fed beef boxes to households.",
  });
  const now = new Date("2026-11-09T15:00:00.000Z");
  const check = await stores.ranks.createCheck({ projectId: project.id, mode: "mock", startedAt: now });
  await stores.ranks.insertResults(project.id, [
    {
      projectId: project.id,
      checkId: check.id,
      trackedKeywordId: null,
      keyword: "grass fed beef",
      locationCode: 2840,
      device: "desktop",
      domain: project.primaryDomain,
      role: "primary",
      rank: 4,
      url: "https://riverbend.example/",
      organicCount: 10,
      features: { aio: false, snippet: false, localPack: false, paa: false, aioCitedUrl: null },
    },
  ]);
  await stores.ranks.finishCheck(project.id, check.id, { status: "completed", keywordCount: 1, costUsd: 0, error: null, finishedAt: now });
  expect((await stores.ranks.listResults(project.id, check.id))[0]?.rank).toBe(4);

  await stores.gsc.upsertRows(project.id, "2026-10", [
    { query: "grass fed beef", page: "https://riverbend.example/beef", clicks: 3, impressions: 40, ctr: 0.075, position: 8, source: "live" },
  ]);
  expect((await stores.gsc.listProject(project.id)).some((row) => row.query === "grass fed beef")).toBe(true);

  await stores.spend.record({
    projectId: project.id,
    endpoint: "content.llm",
    cacheHit: false,
    stale: false,
    budgetBlocked: false,
    costUsd: null,
    costState: "unknown",
    estimatedCostUsd: 0.02,
    source: "live",
    error: null,
    createdAt: now,
  });
  expect(await stores.spend.monthSpend(project.id, new Date("2026-11-01T04:00:00.000Z"), "live")).toBeCloseTo(0.02, 5);

  await stores.local.markDealership(project.id, now);
  expect(await stores.local.listDealershipIds()).toContain(project.id);
  const location = await stores.local.saveLocation({
    projectId: project.id,
    label: "Downtown",
    businessName: "Riverbend",
    keyword: "beef",
    address: "1 Main",
    phone: "555-0100",
    latitude: 33.5,
    longitude: -86.8,
    updatedAt: now,
  });
  expect((await stores.local.getLocation(project.id, location.id))?.label).toBe("Downtown");
}

describe("store reads", () => {
  it("covers ranks, search console, spend, and local in memory", async () => {
    await exerciseStores(createMemoryStores());
  });
});

const ready = await canConnect();

describe.skipIf(!ready)("postgres store reads", () => {
  let stores: Stores;
  let close: () => Promise<void>;

  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    const { drizzle } = await import("drizzle-orm/postgres-js");
    const { migrate } = await import("drizzle-orm/postgres-js/migrator");
    const sql = postgres(url, { max: 1, prepare: false });
    await migrate(drizzle(sql), { migrationsFolder: "./drizzle" });
    await sql`truncate table local_locations, local_profiles, rank_results, rank_checks, tracked_keywords, gsc_query_snapshots, gsc_connections, api_spend, projects cascade`;
    await sql.end();
    const dbModule = await import("@/db/client");
    const storeModule = await import("@/db/store");
    stores = storeModule.createPostgresStores();
    close = dbModule.closeDb;
  });

  afterAll(async () => {
    await close?.();
  });

  it("covers ranks, search console, spend, and local in postgres", async () => {
    await exerciseStores(stores);
  });

  it("migrates, accepts a reserved spend row, and keeps one report per period", async () => {
    const project = await stores.projects.create({
      name: "Riverbend farm",
      primaryDomain: "riverbendcattlecompany.com",
      competitorDomains: [],
      monthlyApiBudgetUsd: 6,
      seedKeywords: ["grass fed beef"],
      businessSummary: "Cattle farm selling grass-fed beef.",
      hasPhysicalLocation: true,
      physicalCity: "Floral City",
    });
    expect(project.physicalCity).toBe("Floral City");
    const sql = postgres(url, { max: 1 });
    try {
      const indexes = await sql`select indexname from pg_indexes where schemaname = 'public' and indexname = 'monthly_reports_project_period'`;
      expect(indexes).toHaveLength(1);
      const reserved = await sql`
        insert into api_spend (project_id, endpoint, cache_hit, stale, budget_blocked, cost_usd, cost_state, estimated_cost_usd, source)
        values (${project.id}, 'labs.keyword_overview', false, false, false, 0.010000, 'reserved', 0.010000, 'live')
        returning cost_state
      `;
      expect(reserved[0]?.cost_state).toBe("reserved");
      await sql`
        insert into monthly_reports (project_id, period, token, snapshot, created_at, updated_at)
        values (${project.id}, '2026-11', 'token-a', '{}'::jsonb, now(), now())
      `;
      await expect(
        sql`
          insert into monthly_reports (project_id, period, token, snapshot, created_at, updated_at)
          values (${project.id}, '2026-11', 'token-b', '{}'::jsonb, now(), now())
        `,
      ).rejects.toThrow(/duplicate key|monthly_reports_project_period/);
    } finally {
      await stores.projects.delete(project.id);
      await sql.end({ timeout: 1 });
    }
  });

  it("lets only one of two concurrent reserves pass the same budget", async () => {
    const left = postgres(url, { max: 1, prepare: false });
    const right = postgres(url, { max: 1, prepare: false });
    const firstStore = createPostgresStores(drizzle(left));
    const secondStore = createPostgresStores(drizzle(right));
    const project = await firstStore.projects.create({
      name: "Riverbend lock",
      primaryDomain: "riverbend-lock.example",
      competitorDomains: [],
      monthlyApiBudgetUsd: 0.05,
      seedKeywords: ["grass fed beef"],
      businessSummary: "Cattle farm selling grass-fed beef.",
    });
    const now = new Date("2026-11-09T15:00:00.000Z");
    const entry = {
      projectId: project.id,
      endpoint: "labs.keyword_overview" as const,
      cacheHit: false,
      stale: false,
      budgetBlocked: false,
      costUsd: 0.04,
      estimatedCostUsd: 0.04,
      source: "live" as const,
      error: null,
      createdAt: now,
    };
    try {
      const [first, second] = await Promise.all([
        firstStore.spend.reserve({ entry, monthlyBudgetUsd: 0.05, monthStart: etMonthStart(now) }),
        secondStore.spend.reserve({ entry, monthlyBudgetUsd: 0.05, monthStart: etMonthStart(now) }),
      ]);
      expect([first, second].filter((result) => result.ok)).toHaveLength(1);
    } finally {
      await firstStore.projects.delete(project.id);
      await left.end({ timeout: 1 });
      await right.end({ timeout: 1 });
    }
  });
});
