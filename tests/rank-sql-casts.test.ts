import { readFileSync } from "node:fs";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PAID_INFLIGHT_MS } from "@/lib/cost/ledger";
import { RANK_402_RETRY_MARK } from "@/lib/ranks/retry-mark";
import type { RankStore, Stores } from "@/lib/store/types";

const rankSql = readFileSync("src/db/rank-store.ts", "utf8");
const spendSql = readFileSync("src/db/store.ts", "utf8");

describe("rank and spend SQL casts", () => {
  it("sends dates as ISO strings and keeps column comparisons on the driver helpers", () => {
    expect(rankSql).toContain("${now.toISOString()}::timestamptz - make_interval(secs => ${guardSeconds}::int)");
    expect(rankSql).toContain("gte(rankChecks.startedAt, weekStart)");
    expect(rankSql).toContain("lt(rankChecks.startedAt, weekEnd)");
    expect(rankSql).toContain("lt(rankChecks.startedAt, before)");
    expect(rankSql).not.toContain(".set({ status: \"running\", startedAt");
    expect(spendSql).toContain("${PAID_INFLIGHT_MS / 1000}::int");
    expect(spendSql).toContain("${RANK_402_RETRY_MARK}::text");
    expect(spendSql).toContain("hashtext(${`spend:${input.entry.projectId}`}::text)");
    expect(rankSql).not.toMatch(/\$\{now\} - make_interval/);
    expect(rankSql).not.toMatch(/\$\{startedAt\}::timestamptz/);
    expect(spendSql).not.toMatch(/make_interval\(secs => \$\{PAID_INFLIGHT_MS \/ 1000\}\)/);
  });
});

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

const ready = process.env.CI === "true" ? true : await canConnect();

describe.skipIf(!ready)("rank and spend SQL on postgres", () => {
  let stores: Stores;
  let close: () => Promise<void>;

  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    const { drizzle } = await import("drizzle-orm/postgres-js");
    const { migrate } = await import("drizzle-orm/postgres-js/migrator");
    const sql = postgres(url, { max: 1, prepare: false });
    await migrate(drizzle(sql), { migrationsFolder: "./drizzle" });
    await sql`truncate table paid_call_locks, rank_results, rank_checks, tracked_keywords, api_spend, projects cascade`;
    await sql.end();
    const dbModule = await import("@/db/client");
    const storeModule = await import("@/db/store");
    stores = storeModule.createPostgresStores();
    close = dbModule.closeDb;
  });

  afterAll(async () => {
    await close?.();
  });

  it("rejects an untyped date minus an interval and accepts the cast", async () => {
    const sql = postgres(url, { max: 1, prepare: false });
    const stamp = "2026-11-09T11:00:00.000Z";
    await expect(sql.unsafe("select $1 - make_interval(secs => $2)", [stamp, "300"])).rejects.toThrow();
    const [row] = await sql.unsafe("select $1::timestamptz - make_interval(secs => $2::int) as at", [stamp, "300"]);
    expect(row?.at).toBeInstanceOf(Date);
    await sql.end();
  });

  it("runs markRunning, the 402 claim, and the lock expiry with ISO timestamps", async () => {
    const project = await stores.projects.create({
      name: "Casts",
      primaryDomain: "casts.example",
      competitorDomains: [],
      monthlyApiBudgetUsd: 40,
      seedKeywords: ["grass fed beef"],
      businessSummary: "Cattle farm selling grass-fed beef.",
    });
    const started = new Date("2026-11-09T11:00:00.000Z");
    const check = await stores.ranks.createCheck({ projectId: project.id, mode: "live", startedAt: started });
    await stores.ranks.finishCheck(project.id, check.id, {
      status: "failed",
      keywordCount: 1,
      costUsd: 0,
      error: "DataForSEO returned HTTP 402.",
      finishedAt: new Date("2026-11-09T11:05:00.000Z"),
    });
    const weekStart = new Date("2026-11-09T00:00:00.000Z");
    const weekEnd = new Date("2026-11-16T00:00:00.000Z");
    const claimed = await stores.ranks.claim402Retry(project.id, weekStart, weekEnd, RANK_402_RETRY_MARK);
    expect(claimed.map((item) => item.id)).toEqual([check.id]);
    expect(await stores.ranks.claim402Retry(project.id, weekStart, weekEnd, RANK_402_RETRY_MARK)).toEqual([]);

    const guardMs = 2 * 60 * 60 * 1000;
    const running = await stores.ranks.markRunning(project.id, check.id, new Date("2026-11-09T12:00:00.000Z"), guardMs);
    expect(running?.status).toBe("running");
    expect(running?.startedAt.toISOString()).toBe(started.toISOString());
    expect(await stores.ranks.markRunning(project.id, check.id, new Date("2026-11-09T12:11:00.000Z"), guardMs)).toBeNull();

    await stores.spend.record({
      projectId: project.id,
      endpoint: "serp.google_organic",
      cacheHit: false,
      stale: false,
      budgetBlocked: false,
      costUsd: 0,
      estimatedCostUsd: 0,
      source: "live",
      error: `${RANK_402_RETRY_MARK} This row is not a purchase.`,
      createdAt: started,
    });
    await stores.spend.record({
      projectId: project.id,
      endpoint: "serp.google_organic",
      cacheHit: false,
      stale: false,
      budgetBlocked: false,
      costUsd: 0.02,
      estimatedCostUsd: 0.02,
      source: "live",
      error: null,
      createdAt: started,
    });
    expect(await stores.spend.monthSpend(project.id, weekStart, "live")).toBe(0.02);

    const lock = {
      projectId: project.id,
      fingerprint: "cast-lock",
      endpoint: "serp.google_organic" as const,
      estimatedCostUsd: 0.02,
      runId: check.id,
      now: started,
    };
    expect((await stores.spend.claimLock(lock)).ok).toBe(true);
    const sql = postgres(url, { max: 1, prepare: false });
    await sql`update paid_call_locks set acquired_at = now() - (${PAID_INFLIGHT_MS / 1000 + 5} * interval '1 second') where project_id = ${project.id} and fingerprint = 'cast-lock'`;
    await sql.end();
    await stores.spend.expireStaleLock({ ...lock, now: new Date("2026-11-09T18:00:00.000Z") });
    const waste = (await stores.spend.list(project.id, 10)).filter((row) => row.paramsHash === "cast-lock");
    expect(waste[0]?.status).toBe("aborted-after-send");
    expect(waste[0]?.flag).toBe("aborted-after-send");
    expect(waste[0]?.costUsd).toBeNull();
  });

  it("runs the same rank queries through the neon serverless driver", async () => {
    const { createNeonOperatorDb } = await import("@/db/neon-operator");
    const { createPostgresRankStore } = await import("@/db/rank-store");
    const { sql } = await import("drizzle-orm");
    const neon = createNeonOperatorDb(url);
    try {
      const probe = neon.db.execute(sql`select 1 as ok`).then(
        () => true,
        () => false,
      );
      const up = await Promise.race([
        probe,
        new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 3000)),
      ]);
      if (!up) return;
      const ranks: RankStore = createPostgresRankStore(neon.db as never);
      const project = await stores.projects.create({
        name: "Neon casts",
        primaryDomain: "neon-casts.example",
        competitorDomains: [],
        monthlyApiBudgetUsd: 40,
        seedKeywords: ["grass fed beef"],
        businessSummary: "Cattle farm selling grass-fed beef.",
      });
      const started = new Date("2026-11-09T11:00:00.000Z");
      const check = await ranks.createCheck({ projectId: project.id, mode: "live", startedAt: started });
      await ranks.finishCheck(project.id, check.id, {
        status: "failed",
        keywordCount: 1,
        costUsd: 0,
        error: "DataForSEO returned HTTP 402.",
        finishedAt: new Date("2026-11-09T11:05:00.000Z"),
      });
      const claimed = await ranks.claim402Retry(
        project.id,
        new Date("2026-11-09T00:00:00.000Z"),
        new Date("2026-11-16T00:00:00.000Z"),
        RANK_402_RETRY_MARK,
      );
      expect(claimed.map((item) => item.id)).toEqual([check.id]);
      const guardMs = 2 * 60 * 60 * 1000;
      const running = await ranks.markRunning(project.id, check.id, new Date("2026-11-09T12:00:00.000Z"), guardMs);
      expect(running?.startedAt.toISOString()).toBe(started.toISOString());
      expect(await ranks.markRunning(project.id, check.id, new Date("2026-11-09T12:11:00.000Z"), guardMs)).toBeNull();
    } finally {
      await neon.close().catch(() => undefined);
    }
  });
});
