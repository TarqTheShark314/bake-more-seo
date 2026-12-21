import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { CrawlCheckpoint } from "@/lib/audits/checkpoint";
import { storedErrorMessage } from "@/lib/audits/stored-text";
import type { PageCaptureDraft, Stores } from "@/lib/store/types";

const configured = process.env.DATABASE_URL;
const url = configured && /localhost|127\.0\.0\.1/.test(configured) ? configured : "postgres://seo:seo@localhost:5432/seo_test";
const NUL = String.fromCharCode(0);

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

function draft(body: string, extra: Partial<PageCaptureDraft> = {}): PageCaptureDraft {
  return {
    documentKey: "https://shop.example/",
    source: "raw",
    profile: "",
    requestedUrl: "https://shop.example/",
    finalUrl: "https://shop.example/",
    status: 200,
    contentType: "text/html",
    body,
    bodyBytes: body.length,
    storedBytes: body.length,
    truncated: false,
    sha256: "0".repeat(64),
    blockedRequests: [],
    ...extra,
  };
}

const ready = await canConnect();

describe.skipIf(!ready)("postgres page captures", () => {
  let stores: Stores;
  let close: () => Promise<void>;
  let projectId = "";
  let runId = "";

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
    const saved = await stores.projects.create({ name: "Capture shop", primaryDomain: "shop.example", competitorDomains: [], monthlyApiBudgetUsd: null, crawlPageCap: 5 });
    projectId = saved.id;
    runId = (await stores.audits.createRun({ projectId, mode: "live", pageCap: 5, startedAt: new Date() })).id;
  });

  afterAll(async () => {
    if (projectId) await stores.projects.delete(projectId).catch(() => undefined);
    await close?.();
  });

  it("accepts duplicate slots and null bytes, in one save and across saves", async () => {
    const first = await stores.audits.saveCaptures(projectId, runId, [draft(`<p>a${NUL}b</p>`), draft("duplicate")]);
    expect(first.map((row) => row.body)).toEqual(["<p>ab</p>"]);
    const again = await stores.audits.saveCaptures(projectId, runId, [draft("resumed"), draft("rendered", { source: "rendered", profile: "desktop" })]);
    expect(again.map((row) => row.source)).toEqual(["rendered"]);
    expect(await stores.audits.listCaptures(projectId, runId)).toHaveLength(2);
  });

  it("saves a checkpoint whose page text holds a null byte", async () => {
    const checkpoint = { version: 1, llmsTxt: { status: 200, body: `a${NUL}b`, fetchFailed: false } } as unknown as CrawlCheckpoint;
    await expect(stores.audits.saveCheckpoint(projectId, runId, checkpoint)).resolves.not.toThrow();
  });

  it("describes a real failed insert without its values", async () => {
    const error = await stores.audits.saveCaptures(projectId, runId, [draft("<p>private page</p>", { profile: "mobile", status: 99_999_999_999 })]).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toContain("private page");
    expect(storedErrorMessage(error)).toMatch(/^Database insert into audit_page_captures failed( \(\w+\))?\.$/);
  });
});
