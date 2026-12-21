import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { noticeBody, storedErrorMessage } from "@/lib/audits/stored-text";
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

// The shape of the old rows that bloated the pages: a failed insert with page HTML saved as the error.
const bigError = `Failed query: insert into "audit_page_captures" ("body") values ($1) params: ${"<div>page</div>".repeat(20_000)}`;
const bigBody = `Audit failed: Failed query: insert into "audit_page_captures" params: ${"<p>html</p>".repeat(30_000)}`;
const urls = (n: number) => Array.from({ length: 3_000 }, (_, i) => `https://light-${n}.example/products/item-${i}`);

async function project(stores: Stores) {
  return stores.projects.create({
    name: "Trimmed reads",
    primaryDomain: `trim-${Date.now()}-${Math.random().toString(36).slice(2)}.example`,
    competitorDomains: [],
    monthlyApiBudgetUsd: 6,
    seedKeywords: ["beef"],
    businessSummary: "Sells beef.",
  });
}

describe("run history leaves the crawled URL list out", () => {
  it("memory store", async () => {
    const stores = createMemoryStores();
    const p = await project(stores);
    const run = await stores.audits.createRun({ projectId: p.id, mode: "mock", pageCap: 3000, startedAt: new Date() });
    await stores.audits.finishRun(p.id, run.id, { status: "completed", pagesCrawled: 3000, issueCount: 0, error: null, finishedAt: new Date(), fetchedUrls: urls(0) });
    const [summary] = await stores.audits.listRuns(p.id, 40);
    expect(summary && "fetchedUrls" in summary).toBe(false);
    expect((await stores.audits.getRun(p.id, run.id))?.fetchedUrls).toHaveLength(3_000);
  });
});

describe.skipIf(!ready)("postgres reads stay small and return the same text", () => {
  let stores: Stores;
  let sql: ReturnType<typeof postgres>;
  let close: () => Promise<void>;
  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    const { drizzle } = await import("drizzle-orm/postgres-js");
    const { migrate } = await import("drizzle-orm/postgres-js/migrator");
    sql = postgres(url, { max: 1, prepare: false });
    await migrate(drizzle(sql), { migrationsFolder: "./drizzle" });
    const dbModule = await import("@/db/client");
    stores = (await import("@/db/store")).createPostgresStores();
    close = dbModule.closeDb;
  });
  afterAll(async () => {
    await close?.();
    await sql?.end();
  });

  it("40 bloated runs: history is small, single-run reads keep everything, error text is unchanged", async () => {
    const p = await project(stores);
    const ids: string[] = [];
    for (let i = 0; i < 40; i += 1) {
      const run = await stores.audits.createRun({ projectId: p.id, mode: "live", pageCap: 3000, startedAt: new Date(Date.UTC(2026, 0, 1, 0, i)) });
      await stores.audits.finishRun(p.id, run.id, { status: "completed", pagesCrawled: 3000, issueCount: 0, error: null, finishedAt: new Date(), fetchedUrls: urls(i) });
      await sql`update audit_runs set error = ${bigError} where id = ${run.id}`;
      ids.push(run.id);
    }
    const expectedError = storedErrorMessage(bigError.slice(0, 20_000));
    const history = await stores.audits.listRuns(p.id, 40);
    expect(history).toHaveLength(40);
    expect(history.every((run) => !("fetchedUrls" in run) && run.error === expectedError)).toBe(true);
    expect(history.map((run) => run.id)).toEqual([...ids].reverse());
    // Before: about 40 x (3,000 URLs + 300 KB of error) = over 15 MB for one page load.
    expect(JSON.stringify(history).length).toBeLessThan(100_000);

    const full = await stores.audits.getRun(p.id, ids[39]!);
    expect(full?.fetchedUrls).toEqual(urls(39));
    expect(full?.error).toBe(expectedError);
    expect((await stores.audits.latestCompleted(p.id))?.fetchedUrls).toEqual(urls(39));
    expect((await stores.audits.latestRun(p.id))?.error).toBe(expectedError);
  });

  it("alerts: oversized bodies show the same text, short ones are untouched", async () => {
    const p = await project(stores);
    await stores.alerts.insertNotification({ projectId: p.id, kind: "job_failed", fingerprint: "big", title: "Audit failed", body: "short" });
    await stores.alerts.insertNotification({ projectId: p.id, kind: "job_failed", fingerprint: "small", title: "Ranks", body: "Rank check failed." });
    await sql`update notifications set body = ${bigBody} where project_id = ${p.id} and fingerprint = 'big'`;
    const list = await stores.alerts.listNotifications([p.id], 50);
    const byKey = new Map(list.map((row) => [row.fingerprint, row.body]));
    expect(byKey.get("big")).toBe(noticeBody(bigBody));
    expect(byKey.get("small")).toBe("Rank check failed.");
    expect((await stores.alerts.findByFingerprint(p.id, "big"))?.body).toBe(noticeBody(bigBody));
    expect(JSON.stringify(list).length).toBeLessThan(10_000);
  });
});
