import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AEO_SAVE_MARGIN_MS, AEO_STOPPED_FOR_TIME, LLM_CALL_TIMEOUT_MS } from "@/lib/aeo/call-window";
import { runProjectAeoCheck, runScheduledAeoBatch } from "@/lib/aeo/run";
import { DataForSeoClient } from "@/lib/dataforseo/client";
import type { AeoMentionSnapshotDraft, Project, Stores } from "@/lib/store/types";

const configured = process.env.DATABASE_URL;
const url =
  configured && /localhost|127\.0\.0\.1/.test(configured) ? configured : "postgres://seo:seo@localhost:5432/seo_test";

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
if (!ready && process.env.CI) {
  throw new Error(`CI could not connect to Postgres at ${url}`);
}
const now = new Date("2026-10-01T12:00:00.000Z");

function textAnswer(cost: number) {
  return {
    status_code: 20000,
    cost,
    tasks: [{ status_code: 20000, cost, result: [{ items: [{ text: "Riverbend pies." }] }] }],
  };
}

function liveClient(fetchImpl: (input: string, init?: RequestInit) => Promise<Response>) {
  return new DataForSeoClient({ config: { mode: "live" }, login: "login", password: "secret", fetchImpl });
}

describe.skipIf(!ready)("postgres AEO purchase guards", () => {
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
    for (const id of created) await stores.projects.delete(id).catch(() => undefined);
    await close?.();
  });

  async function project(): Promise<Project> {
    const row = await stores.projects.create({
      name: "Riverbend",
      primaryDomain: "riverbend.example",
      competitorDomains: ["piedough.example"],
      monthlyApiBudgetUsd: null,
      seedKeywords: ["pies"],
      businessSummary: "Sells pies to households.",
      locationCode: 2840,
      languageCode: "en",
    });
    created.push(row.id);
    await stores.projects.update(row.id, { ...row, rankCompetitorDomains: ["piedough.example"] });
    await stores.aeo.replacePrompts(row.id, [{ text: "Where can I buy a pie?", intent: null, active: true }]);
    return (await stores.projects.get(row.id)) as Project;
  }

  it("upserts snapshots on check and engine and lets one concurrent claim win", async () => {
    const saved = await project();
    const check = await stores.aeo.createCheck({ projectId: saved.id, mode: "live", startedAt: now });
    const other = await stores.aeo.createCheck({ projectId: saved.id, mode: "live", startedAt: now });
    const draft: AeoMentionSnapshotDraft = {
      projectId: saved.id,
      checkId: check.id,
      engine: "chatgpt",
      origin: "derived",
      mentionCount: 1,
      competitors: [],
    };
    await stores.aeo.insertSnapshots(saved.id, [draft]);
    await stores.aeo.insertSnapshots(saved.id, [{ ...draft, origin: "vendor", mentionCount: 7 }]);
    const snapshots = await stores.aeo.listSnapshots(saved.id, check.id);
    expect(snapshots.filter((row) => row.engine === "chatgpt")).toHaveLength(1);
    expect(snapshots.find((row) => row.engine === "chatgpt")).toMatchObject({ origin: "vendor", mentionCount: 7 });

    const [first, second] = await Promise.all([
      stores.aeo.claimEngine(saved.id, check.id, "where can i buy a pie?", "chatgpt"),
      stores.aeo.claimEngine(saved.id, other.id, "where can i buy a pie?", "chatgpt"),
    ]);
    expect([first, second].sort()).toEqual(["blocked", "claimed"]);
    expect(await stores.aeo.claimEngine(saved.id, other.id, "where can i buy a pie?", "grok")).toBe("claimed");
    expect(await stores.aeo.claimEngine(saved.id, check.id, "where can i buy a pie?", "grok")).toBe("blocked");
    expect(await stores.aeo.claimEngine(saved.id, other.id, "where can i buy a pie?", "google_aio")).toBe("claimed");
    expect(await stores.aeo.claimEngine(saved.id, check.id, "where can i buy a pie?", "google_aio")).toBe("blocked");
  });

  it("resumes a stopped check without duplicating snapshots or rebuying vendor mentions", async () => {
    const saved = await project();
    const check = await stores.aeo.createCheck({ projectId: saved.id, mode: "live", startedAt: now });
    await stores.aeo.insertResults(saved.id, [
      {
        projectId: saved.id,
        checkId: check.id,
        promptId: null,
        prompt: "Where can I buy a pie?",
        engine: "chatgpt",
        origin: "live",
        mentioned: true,
        citedUrl: null,
        rankInAnswer: null,
        competitorsNamed: [],
        excerpt: "already saved",
      },
    ]);
    await stores.aeo.insertSnapshots(saved.id, [
      { projectId: saved.id, checkId: check.id, engine: "chatgpt", origin: "vendor", mentionCount: 4, competitors: [] },
      { projectId: saved.id, checkId: check.id, engine: "google_aio", origin: "vendor", mentionCount: 4, competitors: [] },
    ]);
    await stores.aeo.finishCheck(saved.id, check.id, {
      status: "failed",
      promptCount: 1,
      costUsd: 0.03,
      error: AEO_STOPPED_FOR_TIME,
      finishedAt: now,
    });
    const urls: string[] = [];
    await runProjectAeoCheck({
      project: saved,
      stores,
      client: liveClient(async (input) => {
        urls.push(input);
        if (input.includes("llm_mentions")) throw new Error("mentions were bought again");
        return new Response(JSON.stringify(textAnswer(0.03)), { status: 200 });
      }),
      env: { DATAFORSEO_MODE: "live", DATAFORSEO_LOGIN: "login", DATAFORSEO_PASSWORD: "secret" },
      now: new Date(now.getTime() + 60_000),
      force: true,
      clock: () => now.getTime() + 60_000,
      deadlineAt: now.getTime() + 60_000 + LLM_CALL_TIMEOUT_MS * 6 + AEO_SAVE_MARGIN_MS,
    });
    const snapshots = await stores.aeo.listSnapshots(saved.id, check.id);
    expect(snapshots.filter((row) => row.engine === "chatgpt")).toHaveLength(1);
    expect(snapshots.find((row) => row.engine === "chatgpt")?.origin).toBe("vendor");
    expect(urls.some((item) => item.includes("llm_mentions"))).toBe(false);
    expect(urls.some((item) => item.includes("chat_gpt"))).toBe(false);
  });

  it("shares one deadline across the batch", async () => {
    const first = await project();
    const second = await project();
    let clockMs = now.getTime();
    const urls: string[] = [];
    await runScheduledAeoBatch({
      projects: [first, second],
      stores,
      client: liveClient(async (input) => {
        urls.push(input);
        clockMs += LLM_CALL_TIMEOUT_MS;
        return new Response(JSON.stringify(textAnswer(0.03)), { status: 200 });
      }),
      env: { DATAFORSEO_MODE: "live", DATAFORSEO_LOGIN: "login", DATAFORSEO_PASSWORD: "secret" },
      now,
      force: true,
      clock: () => clockMs,
      deadlineAt: now.getTime() + LLM_CALL_TIMEOUT_MS + AEO_SAVE_MARGIN_MS,
    });
    expect(urls.filter((item) => item.includes("chat_gpt"))).toHaveLength(1);
  });
});
