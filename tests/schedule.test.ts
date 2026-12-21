import { describe, expect, it } from "vitest";
import { DAY_MS, utcMonthStart } from "@/lib/cache/ttl";
import { roundUsd } from "@/lib/cost/money";
import { DataForSeoClient } from "@/lib/dataforseo/client";
import { createMemoryStores } from "@/lib/store/memory";
import type { Project, Stores } from "@/lib/store/types";
import { runScheduledAudit } from "@/lib/schedule/audits";
import { runMonthlyBacktest } from "@/lib/schedule/backtest";
import { parseScheduleBody, selectScheduleProjects } from "@/lib/schedule/batch";
import { authorizeSchedule } from "@/lib/schedule/auth";
import { handleResearchSchedule } from "@/lib/schedule/http";
import { planProjectRefresh } from "@/lib/schedule/plan";
import { COLD_START_CEILING_USD, COLD_START_FLOOR_USD, OVERVIEW_KEYWORDS } from "@/lib/schedule/profile";
import { quoteActiveEquivalent, quoteMockExecuted, quoteProjectRefresh, quoteRoster } from "@/lib/schedule/quote";
import { refreshProjectResearch } from "@/lib/schedule/refresh";
import { backtestRoster } from "@/lib/schedule/roster";

const now = new Date("2026-10-26T12:00:00.000Z");

function mockClient() {
  return new DataForSeoClient({
    config: { mode: "mock", reason: "explicit" },
    fetchImpl: async () => {
      throw new Error("network");
    },
  });
}

async function createRoster(stores: Stores): Promise<Project[]> {
  const projects: Project[] = [];
  for (const entry of backtestRoster()) {
    projects.push(
      await stores.projects.create({
        name: entry.name,
        primaryDomain: entry.primaryDomain,
        competitorDomains: entry.competitorDomains,
        monthlyApiBudgetUsd: entry.monthlyApiBudgetUsd,
        crawlPageCap: 25,
        seedKeywords: entry.seedKeywords,
        businessSummary: entry.businessSummary,
        locationCode: entry.locationCode,
        languageCode: entry.languageCode,
      }),
    );
  }
  return projects;
}

describe("scheduled gap direction", () => {
  it("matches the competitors panel: the competitor ranks and the primary does not", () => {
    const plan = planProjectRefresh({
      primaryDomain: "client.example",
      competitorDomains: ["rival-a.example", "rival-b.example"],
      locationCode: 2840,
      languageCode: "en",
    });
    const intersections = plan.filter((query) => query.endpoint === "labs.domain_intersection");
    const gaps = intersections.filter((query) => query.task.intersections === false);
    const overlaps = intersections.filter((query) => query.task.intersections === true);

    expect(gaps.length).toBeGreaterThan(0);
    expect(overlaps).toHaveLength(gaps.length);

    for (const query of gaps) {
      expect(query.task.target2).toBe("client.example");
      expect(["rival-a.example", "rival-b.example"]).toContain(query.task.target1);
      expect(query.label.startsWith("Gap ")).toBe(true);
    }
    for (const query of overlaps) {
      expect(query.task).toMatchObject({ target1: "client.example", intersections: true });
      expect(["rival-a.example", "rival-b.example"]).toContain(query.task.target2);
      expect(query.label.startsWith("Overlap ")).toBe(true);
    }

    const firstGap = gaps.find((query) => query.task.offset === 0 && query.task.target1 === "rival-a.example");
    expect(firstGap?.task).toMatchObject({
      target1: "rival-a.example",
      target2: "client.example",
      intersections: false,
      offset: 0,
    });
    expect(firstGap?.label).toBe("Gap rival-a.example page 1");
  });
});

describe("schedule auth and batching", () => {
  it("fails closed without a secret and rejects a bad bearer token", () => {
    expect(authorizeSchedule({}, "Bearer secret").ok).toBe(false);
    expect(authorizeSchedule({}, "Bearer secret")).toMatchObject({ status: 503 });
    expect(authorizeSchedule({ SCHEDULE_SECRET: "secret" }, "Bearer no").ok).toBe(false);
    expect(authorizeSchedule({ SCHEDULE_SECRET: "secret" }, null)).toMatchObject({ status: 401 });
    expect(authorizeSchedule({ SCHEDULE_SECRET: "secret" }, "Bearer secret").ok).toBe(true);
  });

  it("caps a single webhook call so n8n cannot refresh the whole portfolio at once", () => {
    const ids = Array.from({ length: 11 }, () => crypto.randomUUID());
    const tooMany = parseScheduleBody({ projectIds: ids });
    expect(tooMany.ok).toBe(false);
    const limit = parseScheduleBody({ limit: 6 });
    expect(limit.ok).toBe(false);
    const page = parseScheduleBody({});
    expect(page.ok).toBe(true);
    if (!page.ok) return;
    expect(page.value.limit).toBe(1);
    expect(page.value.force).toBe(false);
  });

  it("does not touch stores when the bearer token is wrong", async () => {
    const stores = {
      projects: { list: async () => { throw new Error("should not list"); } },
    } as unknown as Stores;
    const result = await handleResearchSchedule({
      env: { SCHEDULE_SECRET: "secret", DATAFORSEO_MODE: "mock" },
      authorization: "Bearer wrong",
      body: {},
      stores,
      client: mockClient(),
      budgetSource: "mock",
      now,
    });
    expect(result.status).toBe(401);
  });

  it("refuses force while live mode could spend", async () => {
    const stores = createMemoryStores();
    const result = await handleResearchSchedule({
      env: { SCHEDULE_SECRET: "secret", DATAFORSEO_MODE: "live" },
      authorization: "Bearer secret",
      body: { force: true },
      stores,
      client: mockClient(),
      budgetSource: "live",
      now,
    });
    expect(result.status).toBe(400);
  });

  it("pages projects in a stable order", () => {
    const projects = [{ id: "00000000-0000-4000-8000-000000000002" }, { id: "00000000-0000-4000-8000-000000000001" }];
    const body = parseScheduleBody({ offset: 0, limit: 1 });
    if (!body.ok) throw new Error(body.message);
    const page = selectScheduleProjects(projects, body.value);
    if (!page.ok) throw new Error(page.message);
    expect(page.value.selected[0]?.id.endsWith("1")).toBe(true);
    expect(page.value.nextOffset).toBe(1);
    expect(page.value.done).toBe(false);
  });
});

describe("monthly backtest", () => {
  it("prices an 80-project cold start inside the lean band and a warm pass at $0", async () => {
    expect(backtestRoster()).toHaveLength(80);
    expect(backtestRoster().filter((entry) => entry.tight)).toHaveLength(2);
    const seeded = backtestRoster().find((entry) => entry.primaryDomain === "client-01.example");
    if (!seeded) throw new Error("missing roster row");
    const seededPlan = planProjectRefresh(seeded);
    const seededOverview = seededPlan.find((query) => query.endpoint === "labs.keyword_overview");
    expect(seededOverview?.task.keywords).toHaveLength(OVERVIEW_KEYWORDS);
    expect(seededOverview?.task.location_code).toBe(seeded.locationCode);
    expect(String(seededOverview?.task.keywords)).not.toContain("client-01");
    for (const endpoint of ["labs.domain_rank_overview", "labs.historical_rank_overview", "backlinks.summary", "backlinks.timeseries_new_lost"] as const) {
      const query = seededPlan.find((item) => item.endpoint === endpoint);
      expect(query?.estimateUsd).toBeGreaterThan(0);
    }

    const quote = quoteRoster(backtestRoster());
    const active = quoteActiveEquivalent(backtestRoster());
    expect(quote.costUsd).toBeGreaterThanOrEqual(COLD_START_FLOOR_USD);
    expect(quote.costUsd).toBeLessThanOrEqual(COLD_START_CEILING_USD);
    expect(COLD_START_CEILING_USD).toBe(700);
    const one = quoteProjectRefresh(seeded);
    expect(active.projects).toBe(25);
    expect(active.costUsd).toBe(roundUsd(one.costUsd * 25));
    expect(active.costUsd).toBeLessThan(quote.costUsd);

    const stores = createMemoryStores();
    const projects = await createRoster(stores);
    const report = await runMonthlyBacktest({ stores, projects, now, auditCount: 4 });

    expect(report.cold.costUsd).toBe(quoteMockExecuted(backtestRoster()));
    expect(report.cold.costUsd).toBeLessThanOrEqual(quote.costUsd);
    expect(quote.costUsd).toBeLessThanOrEqual(COLD_START_CEILING_USD);
    expect(report.cold.vendorCalls).toBeLessThanOrEqual(quote.vendorCalls);
    expect(report.cold.budgetStops).toBeLessThanOrEqual(quote.budgetStops);
    expect(report.cold.errors).toBe(0);
    expect(report.warm.costUsd).toBe(0);
    expect(report.warm.vendorCalls).toBe(0);
    expect(report.warm.errors).toBe(0);
    expect(report.warm.cacheHits).toBeGreaterThan(0);
    expect(report.activeEquivalent.costUsd).toBeGreaterThan(0);
    expect(report.activeEquivalent.costUsd).toBeLessThanOrEqual(active.costUsd);
    expect(report.audits.ran).toBe(4);
    expect(report.audits.failed).toBe(0);
    expect(report.audits.issueCount).toBeGreaterThan(0);
    expect(report.audits.spendUsd).toBe(0);
    expect(report.audits.high + report.audits.medium + report.audits.low).toBe(report.audits.issueCount);

    const month = utcMonthStart(now);
    let ledger = 0;
    for (const project of projects) {
      ledger = roundUsd(ledger + (await stores.spend.monthSpend(project.id, month, "mock")));
    }
    expect(ledger).toBe(report.cold.costUsd);
  }, 60_000);

  it("charges only the expired 14-day endpoints on a later pass", async () => {
    const stores = createMemoryStores();
    const project = await stores.projects.create({
      name: "Client 01",
      primaryDomain: "client-01.example",
      competitorDomains: ["client-01-rival.example"],
      monthlyApiBudgetUsd: 20,
      crawlPageCap: 25,
      seedKeywords: ["local service"],
      businessSummary: "Local service business used only for the monthly cost fixture.",
      locationCode: 2840,
      languageCode: "en",
    });
    const ctx = { stores, client: mockClient(), budgetSource: "mock" as const, now };
    const first = await refreshProjectResearch(ctx, project, { now, force: false });
    expect(first.keywordSource).toBe("seeds");
    const later = new Date(now.getTime() + 15 * DAY_MS);
    const second = await refreshProjectResearch({ ...ctx, now: later }, project, { now: later, force: false });
    const plan = planProjectRefresh(project);
    const expired = plan.filter((query) => query.endpoint !== "labs.keyword_overview" && query.endpoint !== "labs.keyword_ideas");
    const expected = expired.reduce((sum, query) => roundUsd(sum + query.estimateUsd), 0);
    expect(second.cacheHits).toBeGreaterThan(0);
    expect(second.vendorCalls).toBeGreaterThan(0);
    expect(second.vendorCalls).toBeLessThan(expired.length);
    expect(second.budgetStops).toBe(0);
    expect(second.costUsd).toBeLessThan(expected);
    expect(second.costUsd).toBeGreaterThan(0);
    expect(second.costUsd).toBeLessThan(quoteProjectRefresh({ ...project, monthlyApiBudgetUsd: 20 }).costUsd);
  });

  it("stops a second cold pull when the project budget cannot cover it", async () => {
    const stores = createMemoryStores();
    const project = await stores.projects.create({
      name: "Client 01",
      primaryDomain: "client-01.example",
      competitorDomains: ["client-01-rival.example"],
      monthlyApiBudgetUsd: 0.8,
      crawlPageCap: 25,
      seedKeywords: ["local service"],
      businessSummary: "Local service business used only for the monthly cost fixture.",
    });
    const ctx = { stores, client: mockClient(), budgetSource: "mock" as const, now };
    const first = await refreshProjectResearch(ctx, project, { now, force: false });
    const forced = await refreshProjectResearch(ctx, project, { now, force: true });
    const month = utcMonthStart(now);
    const spent = await stores.spend.monthSpend(project.id, month, "mock");
    expect(first.budgetStops).toBe(0);
    expect(first.costUsd).toBeGreaterThan(0);
    expect(first.costUsd).toBeLessThanOrEqual(0.8);
    expect(forced.budgetStops).toBeGreaterThan(0);
    expect(spent).toBeLessThanOrEqual(0.8);
    expect(spent).toBe(roundUsd(first.costUsd + forced.costUsd));
  });

  it("skips a fresh audit and does not call DataForSEO", async () => {
    const stores = createMemoryStores();
    const project = await stores.projects.create({
      name: "Client 01",
      primaryDomain: "client-01.example",
      competitorDomains: [],
      monthlyApiBudgetUsd: 6,
      crawlPageCap: 25,
    });
    const env = { AUDIT_MODE: "mock", AUDIT_PLAYWRIGHT: "0" };
    const clock = new Date();
    const first = await runScheduledAudit({ project, stores, env, now: clock, force: false });
    const second = await runScheduledAudit({ project, stores, env, now: clock, force: false });
    const forced = await runScheduledAudit({ project, stores, env, now: clock, force: true });
    const stale = await runScheduledAudit({
      project,
      stores,
      env,
      now: new Date(clock.getTime() + 31 * DAY_MS),
      force: false,
    });
    expect(first.status).toBe("ran");
    expect(first.issueCount).toBeGreaterThan(0);
    expect(second.status).toBe("skipped");
    expect(forced.status).toBe("ran");
    expect(stale.status).toBe("ran");
    expect(await stores.spend.list(project.id, 10)).toEqual([]);
  });
});

it("refreshes overview and backlink caches the portfolio reads, and does not send a position filter", () => {
  const plan = planProjectRefresh({
    primaryDomain: "client.example",
    competitorDomains: ["tracked-rival.com"],
    seedKeywords: ["local service"],
    businessSummary: "Local service business used only for the monthly cost fixture.",
    locationCode: 2826,
    languageCode: "en",
  });
  expect([...new Set(plan.map((query) => query.endpoint))].sort()).toEqual([
    "backlinks.summary",
    "backlinks.timeseries_new_lost",
    "labs.bulk_traffic_estimation",
    "labs.domain_intersection",
    "labs.domain_rank_overview",
    "labs.historical_rank_overview",
    "labs.keyword_ideas",
    "labs.keyword_overview",
    "labs.ranked_keywords",
  ]);
  expect(plan.some((query) => query.endpoint === "labs.relevant_pages")).toBe(false);
  expect(plan.some((query) => query.endpoint === "serp.content_top10")).toBe(false);
  expect(plan.some((query) => query.endpoint.startsWith("backlinks."))).toBe(true);
  expect(plan.filter((query) => query.endpoint === "labs.ranked_keywords").every((query) => !("filters" in query.task))).toBe(true);
  expect(plan.filter((query) => "location_code" in query.task).every((query) => query.task.location_code === 2826 && query.task.language_code === "en")).toBe(true);
  expect(plan.filter((query) => query.endpoint.startsWith("backlinks.")).every((query) => query.task.target === "client.example")).toBe(true);
  const gaps = plan.filter((query) => query.endpoint === "labs.domain_intersection" && query.task.intersections === false);
  expect(gaps).toHaveLength(8);
    expect(new Set(gaps.map((query) => query.task.target1))).toEqual(new Set(["tracked-rival.com"]));
});
