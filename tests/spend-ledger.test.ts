import { describe, expect, it, vi } from "vitest";
import { runCachedQuery } from "@/lib/research/run-query";
import { backlinkTimeseriesCacheParams, backlinkTimeseriesTask } from "@/lib/dataforseo/tasks";
import { cacheKey } from "@/lib/cache/key";
import { CONTENT_SERP_TIMEOUT_MS, DataForSeoClient } from "@/lib/dataforseo/client";
import { VendorError } from "@/lib/dataforseo/types";
import { evaluateProjectAlerts } from "@/lib/alerts/evaluate";
import { deliveryRequests } from "@/lib/alerts/delivery";
import { buildMockSerp } from "@/lib/ranks/mock-serp";
import { runProjectRankCheck } from "@/lib/ranks/run";
import { SPEND_WASTE_ALERT_USD, annotateSpend, claimMonthFreshnessMs, providerForEndpoint, shouldStartPaidCall } from "@/lib/cost/ledger";
import { createMemoryStores } from "@/lib/store/memory";
import type { SpendDraft } from "@/lib/store/types";

const now = new Date("2026-12-02T12:00:00.000Z");

function draft(overrides: Partial<SpendDraft> = {}): SpendDraft {
  return {
    projectId: "project",
    endpoint: "labs.keyword_overview",
    cacheHit: false,
    stale: false,
    budgetBlocked: false,
    costUsd: 0.01,
    estimatedCostUsd: 0.01,
    source: "live",
    error: null,
    paramsHash: "abc",
    freshnessMs: 14 * 24 * 60 * 60 * 1000,
    createdAt: now,
    ...overrides,
  };
}

describe("spend ledger", () => {
  it("flags a second live purchase and leaves simulated rows unflagged", () => {
    const first = annotateSpend(draft({ status: "ok" }), []);
    expect(first.flag).toBeNull();
    const again = annotateSpend(draft({ status: "ok", createdAt: new Date(now.getTime() + 1000) }), [
      { ...first, id: "1", createdAt: now },
    ]);
    expect(again.flag).toBe("retry-rebuy");
    const afterAbort = annotateSpend(draft({ status: "ok" }), [
      { ...draft({ status: "aborted-after-send", costUsd: null, costState: "unknown" }), id: "2" },
    ]);
    expect(afterAbort.flag).toBeNull();
    const abort = annotateSpend(draft({ status: "aborted-after-send", costUsd: null, costState: "unknown", error: "aborted after send" }), []);
    expect(abort.flag).toBe("aborted-after-send");
    const mock = annotateSpend(draft({ source: "mock", status: "ok" }), [{ ...first, id: "1" }]);
    expect(mock.flag).toBeNull();
  });

  it("does not buy a query again after the provider call was aborted", async () => {
    const stores = createMemoryStores();
    const project = await stores.projects.create({
      name: "Riverbend",
      primaryDomain: "riverbend.example",
      competitorDomains: [],
      monthlyApiBudgetUsd: 10,
      seedKeywords: ["apple pie"],
      businessSummary: "Sells pies.",
    });
    const fetchVendor = vi.fn(async () => {
      throw new VendorError("DataForSEO request timed out after 60000ms and was aborted after send.", null, true);
    });
    const input = {
      stores,
      projectId: project.id,
      endpoint: "labs.keyword_overview" as const,
      params: { keywords: ["apple pie"], location_code: 2840, language_code: "en" },
      ttlMs: 30 * 24 * 60 * 60 * 1000,
      estimateUsd: 0.02,
      budgetSource: "live" as const,
      refresh: false,
      now,
      fetchVendor,
    };
    const first = await runCachedQuery(input);
    const second = await runCachedQuery(input);
    expect(first.error).toContain("aborted after send");
    expect(second.error).toContain("Not bought again");
    expect(fetchVendor).toHaveBeenCalledTimes(1);
    const spend = await stores.spend.list(project.id, 10);
    expect(spend.some((row) => row.status === "aborted-after-send" && row.flag === "aborted-after-send" && row.source === "live")).toBe(true);
    expect(await stores.spend.wasteForProject(project.id, new Date("2026-12-01T00:00:00.000Z"))).toBeGreaterThanOrEqual(SPEND_WASTE_ALERT_USD);
  });

  it("raises an in-app spend alert and keeps it out of email and Slack", async () => {
    const stores = createMemoryStores();
    const project = await stores.projects.create({
      name: "Riverbend",
      primaryDomain: "riverbend.example",
      competitorDomains: [],
      monthlyApiBudgetUsd: 10,
      seedKeywords: ["apple pie"],
      businessSummary: "Sells pies.",
    });
    await stores.spend.record(
      draft({
        projectId: project.id,
        status: "aborted-after-send",
        costUsd: null,
        costState: "unknown",
        estimatedCostUsd: 0.02,
        error: "aborted after send",
        createdAt: now,
      }),
    );
    const notices = await evaluateProjectAlerts(stores, project, now);
    const waste = notices.find((notice) => notice.kind === "spend_waste");
    expect(waste?.title).toContain("paid calls were wasted");
    expect(deliveryRequests({ ALERT_EMAIL_ENABLED: "1", ALERT_EMAIL_TO: "ops@example.com", ALERT_EMAIL_URL: "https://mail.example/send", ALERT_SLACK_ENABLED: "1", ALERT_SLACK_WEBHOOK_URL: "https://hooks.example/slack" }, notices.filter((notice) => notice.kind === "spend_waste"))).toEqual([]);
  });

  it("keeps a backlink timeseries window stable inside one UTC month", () => {
    const dates = [
      new Date("2026-12-02T00:00:00.000Z"),
      new Date("2026-12-28T15:00:00.000Z"),
      new Date("2026-12-31T23:59:59.000Z"),
      new Date("2027-01-01T00:00:00.000Z"),
    ];
    for (const now of dates) {
      const task = backlinkTimeseriesTask({ target: "riverbend.example", now });
      expect(task.date_to <= now.toISOString().slice(0, 10)).toBe(true);
      expect(task.date_to).toBe(now.toISOString().slice(0, 10));
    }
    const early = backlinkTimeseriesCacheParams({ target: "riverbend.example", now: dates[0] });
    const late = backlinkTimeseriesCacheParams({ target: "riverbend.example", now: dates[1] });
    expect(cacheKey("backlinks.timeseries_new_lost", early).hash).toBe(cacheKey("backlinks.timeseries_new_lost", late).hash);
    expect(early).not.toHaveProperty("date_to");
  });

  it("marks a timed-out DataForSEO call as sent and gives content SERP the full window", async () => {
    expect(CONTENT_SERP_TIMEOUT_MS).toBe(120_000);
    expect(shouldStartPaidCall(59_999)).toBe(false);
    expect(shouldStartPaidCall(60_000)).toBe(true);
    const fetchImpl = vi.fn(async () => {
      const error = new Error("The operation was aborted due to timeout");
      error.name = "TimeoutError";
      throw error;
    });
    const client = new DataForSeoClient({ config: { mode: "live" }, login: "login", password: "secret", fetchImpl });
    await expect(
      client.serpOrganic({ keyword: "apple pie", location_code: 2840, language_code: "en", device: "desktop", depth: 100 }),
    ).rejects.toMatchObject({ sent: true, name: "VendorError" });
  });

  it("does not buy an aborted rank keyword again in the same week", async () => {
    const stores = createMemoryStores();
    const project = await stores.projects.create({
      name: "Riverbend",
      primaryDomain: "riverbend.example",
      competitorDomains: [],
      monthlyApiBudgetUsd: 25,
      seedKeywords: ["apple pie"],
      businessSummary: "Sells pies.",
    });
    await stores.ranks.replaceKeywords(project.id, [
      { projectId: project.id, keyword: "apple pie", locationCode: 2840, device: "desktop" },
      { projectId: project.id, keyword: "pecan pie", locationCode: 2840, device: "desktop" },
    ]);
    const payload = buildMockSerp(
      { keyword: "apple pie", location_code: 2840, language_code: "en", device: "desktop", depth: 100 },
      { domains: ["riverbend.example"], weekStamp: "2026-11-30" },
    );
    const fetchImpl = vi.fn(async (_url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as Array<{ keyword?: string }>;
      if (body[0]?.keyword === "pecan pie") {
        const error = new Error("timeout");
        error.name = "TimeoutError";
        throw error;
      }
      return new Response(JSON.stringify(payload), { status: 200 });
    });
    const client = new DataForSeoClient({
      config: { mode: "live" },
      login: "login",
      password: "secret",
      fetchImpl,
    });
    const env = { DATAFORSEO_MODE: "live", DATAFORSEO_LOGIN: "login", DATAFORSEO_PASSWORD: "secret" };
    const first = await runProjectRankCheck({ project, stores, client, env, now, force: true });
    expect(first.status).toBe("failed");
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    const second = await runProjectRankCheck({ project, stores, client, env, now: new Date(now.getTime() + 60_000), force: false });
    expect(second.status).toBe("ran");
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(second.error).toContain("possibly billed (unconfirmed), skipped");
    expect(second.error).not.toContain("Refresh will buy this query again");
    const rows = await stores.spend.list(project.id, 10);
    const buys = rows.filter((row) => row.status === "ok");
    expect(buys.length).toBeGreaterThan(0);
    expect(buys.every((row) => row.paramsHash)).toBe(true);
    expect(rows.filter((row) => (row.costUsd ?? 0) > 0).every((row) => row.status === "ok")).toBe(true);
  });

  it("does not flag a new eastern month as a rebuy of last month", () => {
    const january = new Date("2026-01-28T15:00:00.000Z");
    const february = new Date("2026-02-02T15:00:00.000Z");
    const first = annotateSpend(draft({ createdAt: january, freshnessMs: claimMonthFreshnessMs(january), status: "ok" }), []);
    const nextMonth = annotateSpend(draft({ createdAt: february, freshnessMs: claimMonthFreshnessMs(february), status: "ok" }), [
      { ...first, id: "jan" },
    ]);
    expect(nextMonth.flag).toBeNull();
    const later = new Date("2026-02-10T15:00:00.000Z");
    const sameMonth = annotateSpend(draft({ createdAt: later, freshnessMs: claimMonthFreshnessMs(later), status: "ok" }), [
      { ...nextMonth, id: "feb", createdAt: february },
    ]);
    expect(sameMonth.flag).toBe("retry-rebuy");
  });

  it("does not flag a refresh after a timeout as a second waste row", () => {
    const abort = annotateSpend(draft({ status: "aborted-after-send", costUsd: null, costState: "unknown", error: "aborted after send" }), []);
    const refresh = annotateSpend(draft({ status: "ok", intentional: true, createdAt: new Date(now.getTime() + 1000) }), [
      { ...abort, id: "abort" },
    ]);
    expect(abort.flag).toBe("aborted-after-send");
    expect(refresh.flag).toBe("intentional");
    expect(providerForEndpoint("content.llm", null)).toBe("content-llm");
    expect(providerForEndpoint("aeo.grok", null)).toBe("grok-gateway");
    expect(providerForEndpoint("aeo.grok", "xai")).toBe("xai");
  });

  it("still returns a cached result when the ledger write fails", async () => {
    const stores = createMemoryStores();
    const project = await stores.projects.create({
      name: "Riverbend",
      primaryDomain: "riverbend.example",
      competitorDomains: [],
      monthlyApiBudgetUsd: 10,
      seedKeywords: ["apple pie"],
      businessSummary: "Sells pies.",
    });
    stores.spend.settle = async () => {
      throw new Error("ledger down");
    };
    const outcome = await runCachedQuery({
      stores,
      projectId: project.id,
      endpoint: "labs.keyword_overview",
      params: { keywords: ["apple pie"], location_code: 2840, language_code: "en" },
      ttlMs: 30 * 24 * 60 * 60 * 1000,
      estimateUsd: 0.02,
      budgetSource: "live",
      refresh: false,
      now,
      fetchVendor: async () => ({ raw: { tasks: [{ data: {}, result: [{ items: [] }] }] }, rows: [], meta: { totalCount: 0, itemsCount: 0 }, costUsd: 0.01, dataSource: "live" }),
    });
    expect(outcome.error).toBeNull();
    expect(outcome.servedFrom).toBe("vendor");
    expect(await stores.cache.list(project.id, "labs.keyword_overview", 5)).toHaveLength(1);
  });
});
