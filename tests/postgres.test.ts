import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runSiteAudit } from "@/lib/audits/run";
import { DataForSeoClient } from "@/lib/dataforseo/client";
import { DEFAULT_MARKET } from "@/lib/markets";
import { runKeywordOverview } from "@/lib/research/service";
import type { Stores } from "@/lib/store/types";

const url = "postgres://seo:seo@localhost:5432/seo_test";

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

describe.skipIf(!ready)("postgres research cache", () => {
  let stores: Stores;
  let close: () => Promise<void>;

  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    const { drizzle } = await import("drizzle-orm/postgres-js");
    const { migrate } = await import("drizzle-orm/postgres-js/migrator");
    const sql = postgres(url, { max: 1, prepare: false });
    await migrate(drizzle(sql), { migrationsFolder: "./drizzle" });
    await sql`truncate table content_brief_jobs, content_draft_scores, content_briefs, keyword_gap_items, keyword_gap_runs, gsc_query_snapshots, api_spend, api_cache, projects cascade`;
    await sql.end();
    const dbModule = await import("@/db/client");
    const storeModule = await import("@/db/store");
    stores = storeModule.createPostgresStores();
    close = dbModule.closeDb;
  });

  afterAll(async () => {
    await close?.();
  });

  it("stores a mock payload and serves the next run from cache", async () => {
    const project = await stores.projects.create({
      name: "Riverbend",
      primaryDomain: "riverbend.example",
      competitorDomains: ["homeschoolhive.example"],
      monthlyApiBudgetUsd: 40,
    });
    const fetchImpl = async () => {
      throw new Error("mock mode must not call fetch");
    };
    const client = new DataForSeoClient({ config: { mode: "mock", reason: "explicit" }, fetchImpl });
    const ctx = { stores, client, budgetSource: "mock" as const, now: new Date("2026-10-26T12:00:00.000Z") };
    const input = { projectId: project.id, keywords: ["cabin rentals"], market: DEFAULT_MARKET, refresh: false };
    const first = await runKeywordOverview(ctx, input);
    const second = await runKeywordOverview(ctx, input);
    expect(first.cacheHit).toBe(false);
    expect(first.dataSource).toBe("mock");
    expect(first.rows[0]).toMatchObject({ keyword: "cabin rentals" });
    expect(second.cacheHit).toBe(true);
    expect(second.costUsd).toBe(0);
    const saved = await stores.cache.latest(project.id, "labs.keyword_overview");
    expect(saved?.rawPayload).toBeTruthy();
    expect(saved?.projectId).toBe(project.id);
    const removed = await stores.projects.delete(project.id);
    expect(removed).toBe(true);
    expect(await stores.cache.latest(project.id, "labs.keyword_overview")).toBeNull();
  });

  it("persists a mock audit on the project and removes it with the project", async () => {
    const project = await stores.projects.create({
      name: "Audit river",
      primaryDomain: "riverbend.example",
      competitorDomains: [],
      monthlyApiBudgetUsd: null,
      crawlPageCap: 20,
    });
    const result = await runSiteAudit({ project, stores, env: { AUDIT_MODE: "mock", AUDIT_PLAYWRIGHT: "0" } });
    expect(result.mode).toBe("mock");
    expect(result.run.projectId).toBe(project.id);
    const listed = await stores.audits.listIssues(project.id, result.run.id);
    expect(listed.length).toBe(result.issues.length);
    expect(listed.every((issue) => issue.projectId === project.id)).toBe(true);
    expect(await stores.projects.delete(project.id)).toBe(true);
    expect(await stores.audits.latestRun(project.id)).toBeNull();
    expect(await stores.audits.listIssues(project.id, result.run.id)).toEqual([]);
  });

  it("upserts a query-only GSC row onto the coalesce key", async () => {
    const project = await stores.projects.create({
      name: "GSC river",
      primaryDomain: "gsc.example",
      competitorDomains: [],
      monthlyApiBudgetUsd: null,
    });
    await stores.gsc.upsertRows(project.id, "2026-10", [
      { query: "apple pie near me", page: null, clicks: 40, impressions: 900, ctr: 40 / 900, position: 6.2 },
    ]);
    await stores.gsc.upsertRows(project.id, "2026-10", [
      { query: "apple pie near me", page: null, clicks: 44, impressions: 900, ctr: 44 / 900, position: 6.2 },
    ]);
    const rows = await stores.gsc.listPeriod(project.id, "2026-10");
    expect(rows).toHaveLength(1);
    expect(rows[0]?.clicks).toBe(44);
    await stores.projects.delete(project.id);
  });

  it("stores a content brief and a score and removes both with the project", async () => {
    const project = await stores.projects.create({
      name: "Content river",
      primaryDomain: "content.example",
      competitorDomains: [],
      monthlyApiBudgetUsd: 40,
    });
    const brief = await stores.content.insertBrief({
      projectId: project.id,
      keyword: "apple pie",
      locationCode: 2840,
      languageCode: "en",
      device: "desktop",
      status: "incomplete",
      incompleteReason: "thin_sources",
      wordCountTarget: 1200,
      fleschTarget: 60,
      relatedKeywords: [],
      outline: [{ h2: "What apple pie means", h3s: [] }],
      paa: [],
      entities: [],
      faq: [],
      schemaSuggestion: "none",
      rivals: [],
      titleTip: "Use the target keyword near the start. Aim for 50–60 characters.",
      metaTip: "Use the target keyword once in the first 120 characters. Aim for 140–160 characters.",
      llmError: null,
      createdAt: new Date("2026-11-02T12:00:00.000Z"),
    });
    await stores.content.insertScore({
      projectId: project.id,
      briefId: brief.id,
      title: "",
      metaDescription: "",
      body: "apple pie",
      overall: 13,
      seoScore: 17,
      readabilityScore: 8,
      stuffing: true,
      stuffingTerm: "apple pie",
      breakdown: {
        covered: ["apple pie"],
        missing: [],
        termCount: 1,
        draftWords: 2,
        draftFlesch: 100,
        fleschPoints: 0,
        lengthPoints: 26.6,
        titlePoints: 0,
        titleLength: 0,
        metaLength: 0,
        checks: {
          titlePresent: false,
          titleHasKeyword: false,
          titleLengthInRange: false,
          metaPresent: false,
          metaLengthInRange: false,
          metaHasKeyword: false,
        },
      },
      createdAt: new Date("2026-11-02T12:05:00.000Z"),
    });
    expect((await stores.content.getBrief(project.id, brief.id))?.keyword).toBe("apple pie");
    const newer = await stores.content.insertBrief({
      projectId: project.id,
      keyword: "Apple   Pie",
      locationCode: 2840,
      languageCode: "en",
      device: "desktop",
      status: "complete",
      incompleteReason: null,
      wordCountTarget: 300,
      fleschTarget: 80,
      relatedKeywords: [],
      outline: [{ h2: "Crust", h3s: [] }],
      paa: [],
      entities: [],
      faq: [],
      schemaSuggestion: "none",
      rivals: [],
      titleTip: "Title",
      metaTip: "Meta",
      llmError: null,
      createdAt: new Date("2026-11-03T12:00:00.000Z"),
    });
    expect((await stores.content.latestBriefForKeyword(project.id, "  Apple   Pie ", 2840, "en"))?.id).toBe(newer.id);
    expect(await stores.content.latestBriefForKeyword(project.id, "apple pie", 2826, "en")).toBeNull();
    expect(await stores.content.listScores(project.id, brief.id, 10)).toHaveLength(1);
    expect(await stores.projects.delete(project.id)).toBe(true);
    expect(await stores.content.getBrief(project.id, brief.id)).toBeNull();
  });

  it("dashboard live spend equals monthSpend for measured, noted, unknown, and error rows", async () => {
    const project = await stores.projects.create({
      name: "Spend river",
      primaryDomain: "spend.example",
      competitorDomains: [],
      monthlyApiBudgetUsd: 40,
    });
    const createdAt = new Date("2026-11-02T00:00:00.000Z");
    const rows = [
      { endpoint: "aeo.llm_responses" as const, costUsd: 0.03, estimatedCostUsd: 0.03, costState: "measured" as const, error: null, budgetBlocked: false, cacheHit: false, source: "live" as const },
      { endpoint: "aeo.llm_mentions" as const, costUsd: 0.03, estimatedCostUsd: 0.21, costState: "measured" as const, error: "Cost unknown for 3 calls.", budgetBlocked: false, cacheHit: false, source: "live" as const },
      { endpoint: "aeo.llm_responses" as const, costUsd: null, estimatedCostUsd: 0.18, costState: "unknown" as const, error: "engine down", budgetBlocked: false, cacheHit: false, source: "live" as const },
      { endpoint: "serp.google_organic" as const, costUsd: 0, estimatedCostUsd: 0.03, costState: "measured" as const, error: "This engine failed.", budgetBlocked: false, cacheHit: false, source: "live" as const },
      { endpoint: "labs.keyword_overview" as const, costUsd: 0, estimatedCostUsd: 0.21, costState: "measured" as const, error: "budget", budgetBlocked: true, cacheHit: false, source: "live" as const },
      { endpoint: "labs.keyword_overview" as const, costUsd: 0, estimatedCostUsd: 0.21, costState: "measured" as const, error: null, budgetBlocked: false, cacheHit: true, source: "cache" as const },
    ];
    for (const row of rows) {
      await stores.spend.record({ projectId: project.id, stale: false, createdAt, ...row });
    }
    const month = new Date("2026-11-01T00:00:00.000Z");
    const cap = await stores.spend.monthSpend(project.id, month, "live");
    const dashboard = (await stores.spend.summarizeByProject(month)).get(project.id);
    expect(dashboard?.liveSpendUsd).toBe(cap);
    expect(cap).toBe(0.06);
    await stores.projects.delete(project.id);
  });
});
