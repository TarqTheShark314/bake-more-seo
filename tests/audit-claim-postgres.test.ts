import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createPostgresAuditStore } from "@/db/audit-store";
import * as schema from "@/db/schema";
import { projects } from "@/db/schema";
import type { CrawlCheckpoint } from "@/lib/audits/checkpoint";
import type { AuditStore } from "@/lib/store/types";

/**
 * CI's Postgres service only. A developer DATABASE_URL is not used, so this file
 * cannot write to a real environment. Locally it uses seo_test and skips when that
 * database is down.
 */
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

type Opened = { sql: ReturnType<typeof postgres>; audits: AuditStore; close: () => Promise<void> };

function openStore(): Opened {
  const sql = postgres(url, { max: 1, prepare: false });
  const audits = createPostgresAuditStore(drizzle(sql, { schema }));
  return { sql, audits, close: () => sql.end({ timeout: 5 }) };
}

const projectIds: string[] = [];

describe.skipIf(!ready)("postgres audit claim lease", () => {
  let left: Opened;
  let right: Opened;

  beforeAll(async () => {
    const sql = postgres(url, { max: 1, prepare: false });
    await migrate(drizzle(sql), { migrationsFolder: "./drizzle" });
    await sql.end();
    left = openStore();
    right = openStore();
  });

  afterAll(async () => {
    if (projectIds.length > 0 && left) {
      await left.sql`delete from projects where id in ${left.sql(projectIds)}`;
    }
    await left?.close();
    await right?.close();
  });

  it("gives exactly one ready claim and one busy claim when two calls race", async () => {
    const domain = "race.example";
    const projectId = await insertProject(left.sql, domain);
    const now = new Date("2026-12-16T12:00:00.000Z");
    const [first, second] = await Promise.all([
      left.audits.claimAuditRun(claim(projectId, domain, now, "left-token")),
      right.audits.claimAuditRun(claim(projectId, domain, now, "right-token")),
    ]);
    expect([first.outcome, second.outcome].sort()).toEqual(["busy", "ready"]);
    const readyClaim = first.outcome === "ready" ? first : second;
    const runs = await left.audits.listRuns(projectId, 10);
    expect(runs).toHaveLength(1);
    expect(runs[0]?.id).toBe(readyClaim.run.id);
    expect(runs[0]?.status).toBe("running");
  });

  it("resumes the same run when the lease expired and a checkpoint was saved", async () => {
    const domain = "resume.example";
    const projectId = await insertProject(left.sql, domain);
    const now = new Date("2026-12-16T15:00:00.000Z");
    const crashed = await left.audits.createRun({
      projectId,
      mode: "live",
      pageCap: 20,
      startedAt: new Date(now.getTime() - 60_000),
    });
    await left.audits.saveCheckpoint(projectId, crashed.id, checkpoint(domain));
    const claimed = await right.audits.claimAuditRun(claim(projectId, domain, now, "resume-token", 1_000));
    expect(claimed.outcome).toBe("ready");
    if (claimed.outcome !== "ready") return;
    expect(claimed.resumedSameRun).toBe(true);
    expect(claimed.run.id).toBe(crashed.id);
    expect(claimed.run.startedAt).toEqual(now);
    const runs = await left.audits.listRuns(projectId, 10);
    expect(runs).toHaveLength(1);
    expect(runs[0]?.status).toBe("running");
    expect(runs[0]?.id).toBe(crashed.id);
  });

  it("fails a stale running row with no checkpoint and inserts exactly one new row", async () => {
    const domain = "fresh.example";
    const projectId = await insertProject(left.sql, domain);
    const now = new Date("2026-12-16T18:00:00.000Z");
    const stale = await left.audits.createRun({
      projectId,
      mode: "live",
      pageCap: 20,
      startedAt: new Date(now.getTime() - 60_000),
    });
    const [first, second] = await Promise.all([
      left.audits.claimAuditRun(claim(projectId, domain, now, "fresh-left", 1_000)),
      right.audits.claimAuditRun(claim(projectId, domain, now, "fresh-right", 1_000)),
    ]);
    expect([first.outcome, second.outcome].sort()).toEqual(["busy", "ready"]);
    const runs = await left.audits.listRuns(projectId, 10);
    expect(runs).toHaveLength(2);
    const failed = runs.find((run) => run.id === stale.id);
    const created = runs.filter((run) => run.id !== stale.id);
    expect(failed?.status).toBe("failed");
    expect(created).toHaveLength(1);
    expect(created[0]?.status).toBe("running");
    const readyClaim = first.outcome === "ready" ? first : second;
    expect(readyClaim.run.id).toBe(created[0]?.id);
  });
});

function claim(projectId: string, domain: string, now: Date, token: string, leaseMs = 60_000) {
  return {
    projectId,
    mode: "live" as const,
    pageCap: 20,
    domain,
    now,
    leaseMs,
    token,
  };
}

async function insertProject(sql: ReturnType<typeof postgres>, domain: string): Promise<string> {
  const db = drizzle(sql, { schema });
  const rows = await db
    .insert(projects)
    .values({
      name: "Claim",
      primaryDomain: domain,
      competitorDomains: [],
    })
    .returning({ id: projects.id });
  const id = rows[0]?.id;
  if (!id) throw new Error("Could not insert the test project.");
  projectIds.push(id);
  return id;
}

function checkpoint(domain: string): CrawlCheckpoint {
  return {
    version: 1,
    domain,
    targetCap: 20,
    pass: 1,
    sitemapFound: false,
    robots: { status: null, body: null, fetchFailed: true },
    llmsTxt: { status: null, body: null, fetchFailed: true },
    blocked: [],
    frontier: {
      primary: [{ url: `https://${domain}/guide`, key: `https://${domain}/guide`, fromSitemap: false, seed: false }],
      deferred: [],
      queued: [`https://${domain}/`, `https://${domain}/guide`],
      completed: [`https://${domain}/`],
    },
    pages: [],
  };
}
