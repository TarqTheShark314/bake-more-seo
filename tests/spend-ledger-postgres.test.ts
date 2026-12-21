import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PAID_INFLIGHT_MS } from "@/lib/cost/ledger";
import { createPostgresStores } from "@/db/store";
import type { SpendDraft, Stores } from "@/lib/store/types";

const ci = process.env.CI === "true";
const url = ci && process.env.DATABASE_URL ? process.env.DATABASE_URL : "postgres://seo:seo@localhost:5432/seo_test";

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

const ready = ci ? true : await canConnect();

function bill(projectId: string, hash: string, createdAt: Date, overrides: Partial<SpendDraft> = {}): SpendDraft {
  return {
    projectId,
    endpoint: "labs.keyword_overview",
    cacheHit: false,
    stale: false,
    budgetBlocked: false,
    costUsd: 0.02,
    estimatedCostUsd: 0.02,
    source: "live",
    error: null,
    provider: "dataforseo",
    paramsHash: hash,
    status: "ok",
    freshnessMs: 60_000,
    createdAt,
    ...overrides,
  };
}

describe.skipIf(!ready)("postgres spend ledger", () => {
  let stores: Stores;
  let close: () => Promise<void>;

  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    const { drizzle } = await import("drizzle-orm/postgres-js");
    const { migrate } = await import("drizzle-orm/postgres-js/migrator");
    const sql = postgres(url, { max: 1, prepare: false });
    await migrate(drizzle(sql), { migrationsFolder: "./drizzle" });
    await sql`truncate table paid_call_locks, api_spend, projects cascade`;
    await sql.end();
    const dbModule = await import("@/db/client");
    const storeModule = await import("@/db/store");
    stores = storeModule.createPostgresStores();
    close = dbModule.closeDb;
  });

  afterAll(async () => {
    await close?.();
  });

  it("lets exactly one of two concurrent claims win", async () => {
    const project = await stores.projects.create({
      name: "Locks",
      primaryDomain: "locks.example",
      competitorDomains: [],
      monthlyApiBudgetUsd: 10,
    });
    const claim = {
      projectId: project.id,
      fingerprint: "concurrent",
      endpoint: "labs.keyword_overview" as const,
      estimatedCostUsd: 0.01,
      runId: null,
      now: new Date("2020-01-01T00:00:00.000Z"),
    };
    const [left, right] = await Promise.all([stores.spend.claimLock(claim), stores.spend.claimLock(claim)]);
    expect([left.ok, right.ok].filter(Boolean)).toHaveLength(1);
  });

  it("turns one stale lock with no reservation into one unconfirmed aborted-after-send row", async () => {
    const project = await stores.projects.create({
      name: "Stale",
      primaryDomain: "stale.example",
      competitorDomains: [],
      monthlyApiBudgetUsd: 10,
    });
    const claim = {
      projectId: project.id,
      fingerprint: "stale-lock",
      endpoint: "labs.keyword_overview" as const,
      estimatedCostUsd: 0.03,
      runId: "run-1",
      now: new Date("2020-01-01T00:00:00.000Z"),
    };
    const locked = await stores.spend.claimLock(claim);
    expect(locked.ok).toBe(true);
    const sql = postgres(url, { max: 1, prepare: false });
    await sql`update paid_call_locks set acquired_at = now() - (${PAID_INFLIGHT_MS / 1000 + 5} * interval '1 second') where project_id = ${project.id} and fingerprint = 'stale-lock'`;
    await sql.end();
    await stores.spend.expireStaleLock(claim);
    await stores.spend.expireStaleLock(claim);
    const rows = (await stores.spend.list(project.id, 10)).filter((row) => row.status === "aborted-after-send");
    expect(rows).toHaveLength(1);
    expect(rows[0]?.flag).toBe("aborted-after-send");
    expect(rows[0]?.paramsHash).toBe("stale-lock");
    expect(rows[0]?.costUsd).toBeNull();
    const again = await stores.spend.expireStaleLock(claim);
    expect(again).toBeUndefined();
    expect((await stores.spend.list(project.id, 10)).filter((row) => row.status === "aborted-after-send")).toHaveLength(1);
  });

  it("includes a bill at the window start and excludes one from before it", async () => {
    const project = await stores.projects.create({
      name: "Window",
      primaryDomain: "window.example",
      competitorDomains: [],
      monthlyApiBudgetUsd: 10,
    });
    const at = new Date("2026-12-02T12:00:00.000Z");
    await stores.spend.record(bill(project.id, "edge", at));
    await stores.spend.record(bill(project.id, "before", new Date(at.getTime() - 1)));
    expect((await stores.spend.findBilled(project.id, "edge", at))?.paramsHash).toBe("edge");
    expect(await stores.spend.findBilled(project.id, "edge", new Date(at.getTime() + 1))).toBeNull();
    expect(await stores.spend.findBilled(project.id, "before", at)).toBeNull();
  });

  it("sets waste flags on record and on settle, and leaves a refresh unflagged as waste", async () => {
    const project = await stores.projects.create({
      name: "Flags",
      primaryDomain: "flags.example",
      competitorDomains: [],
      monthlyApiBudgetUsd: 20,
    });
    const at = new Date("2026-12-02T12:00:00.000Z");
    const first = await stores.spend.record(bill(project.id, "again", at));
    const second = await stores.spend.record(bill(project.id, "again", new Date(at.getTime() + 1000)));
    expect(first.flag).toBeNull();
    expect(second.flag).toBe("retry-rebuy");

    const reserved = await stores.spend.reserve({
      monthlyBudgetUsd: 20,
      monthStart: new Date("2026-12-01T00:00:00.000Z"),
      entry: bill(project.id, "settled", at, { costState: "reserved", costUsd: 0.02 }),
    });
    expect(reserved.ok).toBe(true);
    if (!reserved.ok) return;
    await stores.spend.record(bill(project.id, "settled", at));
    await stores.spend.settle(reserved.id, {
      costUsd: 0.02,
      costState: "measured",
      error: null,
      paramsHash: "settled",
      status: "ok",
      freshnessMs: 60_000,
    });
    const settled = (await stores.spend.list(project.id, 10)).find((row) => row.id === reserved.id);
    expect(settled?.flag).toBe("retry-rebuy");
    expect(settled?.status).toBe("ok");

    const abort = await stores.spend.record(
      bill(project.id, "timeout", at, { status: "aborted-after-send", costUsd: null, costState: "unknown", error: "aborted after send" }),
    );
    const refresh = await stores.spend.record(
      bill(project.id, "timeout", new Date(at.getTime() + 1000), { intentional: true }),
    );
    expect(abort.flag).toBe("aborted-after-send");
    expect(refresh.flag).toBe("intentional");
    const waste = await stores.spend.wasteForProject(project.id, new Date("2026-12-01T00:00:00.000Z"));
    const rows = await stores.spend.list(project.id, 20);
    const flagged = rows.filter((row) => row.flag === "duplicate" || row.flag === "aborted-after-send" || row.flag === "retry-rebuy");
    const intentional = rows.filter((row) => row.flag === "intentional");
    expect(intentional).toHaveLength(1);
    expect(flagged.some((row) => row.paramsHash === "timeout" && row.flag === "duplicate")).toBe(false);
    expect(waste).toBeGreaterThan(0);
  });

  it("counts a null-cost abort as unconfirmed and a measured abort as confirmed", async () => {
    const project = await stores.projects.create({
      name: "Totals",
      primaryDomain: "totals.example",
      competitorDomains: [],
      monthlyApiBudgetUsd: 10,
    });
    const at = new Date("2026-12-03T12:00:00.000Z");
    await stores.spend.record(bill(project.id, "measured", at, { costUsd: 0.05, costState: "measured", status: "ok" }));
    await stores.spend.record(
      bill(project.id, "abort-open", new Date(at.getTime() + 1000), {
        costUsd: null,
        costState: "unknown",
        status: "aborted-after-send",
        estimatedCostUsd: 0.02,
        error: "aborted after send",
      }),
    );
    await stores.spend.record(
      bill(project.id, "abort-measured", new Date(at.getTime() + 2000), {
        costUsd: 0.03,
        costState: "measured",
        status: "aborted-after-send",
        estimatedCostUsd: 0.02,
        error: "aborted after send",
      }),
    );
    const totals = await stores.spend.monthTotals(project.id, new Date("2026-12-01T00:00:00.000Z"));
    expect(totals.liveUsd).toBeCloseTo(0.08, 6);
    expect(totals.unconfirmedUsd).toBeCloseTo(0.02, 6);
  });
});
