import { describe, expect, it, vi } from "vitest";
import { DataForSeoClient } from "@/lib/dataforseo/client";
import { normalizeSerp } from "@/lib/ranks/normalize-serp";
import { rankAbsenceLabel } from "@/lib/ranks/label";
import { RANK_FUNCTION_MS, RANK_KEYWORD_CONCURRENCY, RANK_SAVE_MARGIN_MS, RANK_SERP_CALL_TIMEOUT_MS, RANK_SERP_SLOT_MS, runProjectRankCheck } from "@/lib/ranks/run";
import { createMemoryStores } from "@/lib/store/memory";
import type { Stores } from "@/lib/store/types";

const now = new Date("2026-11-09T11:00:00.000Z");

function serp(items: unknown[], cost = 0.002) {
  return {
    status_code: 20000,
    status_message: "Ok.",
    cost,
    tasks: [{ id: "task-1", status_code: 20000, cost, result: [{ items }] }],
  };
}

async function project(stores: Stores, name: string, domain: string, competitors: string[]) {
  const created = await stores.projects.create({
    name,
    primaryDomain: domain,
    competitorDomains: [],
    rankCompetitorDomains: competitors,
    monthlyApiBudgetUsd: 40,
    locationCode: 2840,
    languageCode: "en",
    seedKeywords: ["grass fed beef"],
    businessSummary: "Cattle farm selling grass-fed beef.",
  });
  await stores.ranks.replaceKeywords(created.id, [
    { projectId: created.id, keyword: "riverbend cattle company", locationCode: 2840, device: "desktop" },
    { projectId: created.id, keyword: "grass fed beef", locationCode: 2840, device: "desktop" },
  ]);
  return created;
}

describe("SERP coverage", () => {
  it("counts organic items that use rank_absolute and matches the branded host", () => {
    const normalized = normalizeSerp(
      serp([
        {
          type: "organic",
          rank_absolute: 1,
          domain: "www.riverbendcattlecompany.com",
          url: "https://www.google.com/url?url=https%3A%2F%2Friverbendcattlecompany.com%2F&ved=token",
        },
      ]),
      [{ domain: "riverbendcattlecompany.com", role: "primary" }],
    );
    expect(normalized.organicCount).toBe(1);
    expect(normalized.placements[0]).toMatchObject({ rank: 1, url: "https://riverbendcattlecompany.com/" });
    expect(rankAbsenceLabel({ rank: normalized.placements[0]?.rank ?? null, organicCount: normalized.organicCount, depth: 100 })).toBeNull();
  });

  it("ranks the breadcrumb host when the organic url is a google.com/goto wrapper", () => {
    const normalized = normalizeSerp(
      serp([
        {
          type: "organic",
          rank_group: 1,
          domain: "google.com",
          url: "https://google.com/goto",
          breadcrumb: "https://bakemorepies.com › pies",
          title: "Bake More Pies",
        },
      ]),
      [{ domain: "bakemorepies.com", role: "primary" }],
    );
    expect(normalized.placements[0]).toMatchObject({ rank: 1, url: "https://bakemorepies.com/" });
    expect(normalized.top[0]?.domain).toBe("bakemorepies.com");
    expect(normalized.top[0]?.url).not.toContain("google.com");
  });

  it("does not rank google.com when a goto wrapper has no breadcrumb", () => {
    const normalized = normalizeSerp(
      serp([
        {
          type: "organic",
          rank_group: 1,
          domain: "google.com",
          url: "https://google.com/goto",
          website_name: "Bake More Pies",
          pre_snippet: "bakemorepies.com",
        },
      ]),
      [{ domain: "bakemorepies.com", role: "primary" }],
    );
    expect(normalized.placements[0]).toMatchObject({ rank: null, url: null });
    expect(normalized.top[0]).toMatchObject({ domain: null, url: "https://google.com/goto" });
  });

  it("reads a goto query parameter when Google still includes one", () => {
    const normalized = normalizeSerp(
      serp([
        {
          type: "organic",
          rank_group: 2,
          domain: "google.com",
          url: "https://www.google.com/goto?q=https%3A%2F%2Fbakemorepies.com%2Fpies",
        },
      ]),
      [{ domain: "bakemorepies.com", role: "primary" }],
    );
    expect(normalized.placements[0]).toMatchObject({ rank: 2, url: "https://bakemorepies.com/pies" });
    expect(normalized.top[0]?.domain).toBe("bakemorepies.com");
  });

  it("asks the live organic endpoint to resolve goto urls", async () => {
    let body = "";
    const client = new DataForSeoClient({
      config: { mode: "live" },
      login: "login",
      password: "secret",
      fetchImpl: async (_url: string, init?: RequestInit) => {
        body = String(init?.body);
        return new Response(JSON.stringify(serp([])), { status: 200 });
      },
    });
    await client.serpOrganic(
      { keyword: "bake more pies", location_code: 2840, language_code: "en", device: "desktop", depth: 100 },
      undefined,
      120_000,
      true,
    );
    expect(JSON.parse(body)[0]).toMatchObject({ resolve_goto_urls: true, keyword: "bake more pies", depth: 100 });
  });
});

describe("weekly rank check", () => {
  it("stores coverage for the keyword that finished when a later keyword throws", async () => {
    const stores = createMemoryStores();
    const row = await project(stores, "Riverbend", "riverbendcattlecompany.com", ["rivalranch.com"]);
    let calls = 0;
    const fetchImpl = vi.fn(async (_url: string, init?: RequestInit) => {
      calls += 1;
      const body = JSON.parse(String(init?.body)) as Array<{ keyword: string }>;
      if (body[0]?.keyword === "riverbend cattle company") {
        return new Response(
          JSON.stringify(
            serp([
              { type: "organic", rank_group: 1, domain: "riverbendcattlecompany.com", url: "https://riverbendcattlecompany.com/" },
              { type: "organic", rank_group: 4, domain: "rivalranch.com", url: "https://rivalranch.com/" },
            ]),
          ),
          { status: 200 },
        );
      }
      if (calls < 3) throw new Error("socket hang up");
      return new Response(
        JSON.stringify(serp([{ type: "organic", rank_group: 3, domain: "riverbendcattlecompany.com", url: "https://riverbendcattlecompany.com/beef" }])),
        { status: 200 },
      );
    });
    const client = new DataForSeoClient({ config: { mode: "live" }, login: "login", password: "secret", fetchImpl });
    const first = await runProjectRankCheck({
      project: row,
      stores,
      client,
      env: { DATAFORSEO_MODE: "live", DATAFORSEO_LOGIN: "login", DATAFORSEO_PASSWORD: "secret" },
      now,
      force: true,
    });
    expect(first.status).toBe("failed");
    expect(first.incomplete).toBe(false);
    expect(first.error).toMatch(/Coverage is stored for 1 of 2/);
    expect(first.error).not.toMatch(/this week/);
    expect(first.error).toMatch(/Run the check again/);
    const checks = await stores.ranks.listChecks(row.id, 5);
    const saved = await stores.ranks.listResults(row.id, checks[0]!.id);
    const brand = saved.find((item) => item.keyword === "riverbend cattle company" && item.role === "primary");
    expect(brand).toMatchObject({ rank: 1, organicCount: 2 });
    expect(rankAbsenceLabel({ rank: brand?.rank ?? null, organicCount: brand?.organicCount ?? null, depth: 100 })).toBeNull();

    const second = await runProjectRankCheck({
      project: row,
      stores,
      client,
      env: { DATAFORSEO_MODE: "live", DATAFORSEO_LOGIN: "login", DATAFORSEO_PASSWORD: "secret" },
      now: new Date("2026-11-09T11:05:00.000Z"),
      force: false,
    });
    expect(second.status).toBe("ran");
    expect(calls).toBe(3);
    const after = await stores.ranks.listResults(row.id, checks[0]!.id);
    const beef = after.find((item) => item.keyword === "grass fed beef" && item.role === "primary");
    expect(beef).toMatchObject({ rank: 3, organicCount: 1 });
  });

  it("uses each project's own rank competitors", async () => {
    const stores = createMemoryStores();
    const riverbend = await project(stores, "Riverbend", "riverbendcattlecompany.com", ["rivalranch.com"]);
    const hive = await project(stores, "Hive", "homeschoolhive.com", ["hive-rival.com"]);
    const client = new DataForSeoClient({
      config: { mode: "mock", reason: "explicit" },
    });
    const spy = vi.spyOn(client, "serpOrganic");
    await runProjectRankCheck({ project: riverbend, stores, client, env: { DATAFORSEO_MODE: "mock" }, now, force: true });
    await runProjectRankCheck({ project: hive, stores, client, env: { DATAFORSEO_MODE: "mock" }, now, force: true });
    const contexts = spy.mock.calls.map((call) => call[1]?.domains ?? []);
    expect(contexts.some((domains) => domains.includes("rivalranch.com") && !domains.includes("hive-rival.com"))).toBe(true);
    expect(contexts.some((domains) => domains.includes("hive-rival.com") && !domains.includes("rivalranch.com"))).toBe(true);
    expect(contexts.every((domains) => !(domains.includes("rivalranch.com") && domains.includes("hive-rival.com")))).toBe(true);
  });

  it("stops before the deadline and still keeps the keyword already stored", async () => {
    const stores = createMemoryStores();
    const row = await project(stores, "Riverbend", "riverbendcattlecompany.com", []);
    const client = new DataForSeoClient({ config: { mode: "mock", reason: "explicit" } });
    const result = await runProjectRankCheck({
      project: row,
      stores,
      client,
      env: { DATAFORSEO_MODE: "mock" },
      now,
      force: true,
      budgetMs: 0,
    });
    expect(result.status).toBe("failed");
    expect(result.incomplete).toBe(true);
    expect(result.error).toMatch(/Coverage is stored for 0 of 2/);
    expect(result.error).toMatch(/platform timeout/);
    expect(result.error).not.toMatch(/this week/);
  });

  it("starts a new check the next week instead of reopening last week's partial", async () => {
    const stores = createMemoryStores();
    const row = await project(stores, "Riverbend", "riverbendcattlecompany.com", []);
    let nowMs = 0;
    const keywords: string[] = [];
    const fetchImpl = vi.fn(async (_url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as Array<{ keyword: string }>;
      keywords.push(body[0]?.keyword ?? "");
      nowMs = 60_000;
      return new Response(
        JSON.stringify(serp([{ type: "organic", rank_group: 2, domain: "riverbendcattlecompany.com", url: "https://riverbendcattlecompany.com/" }])),
        { status: 200 },
      );
    });
    const client = new DataForSeoClient({ config: { mode: "live" }, login: "login", password: "secret", fetchImpl });
    const env = { DATAFORSEO_MODE: "live", DATAFORSEO_LOGIN: "login", DATAFORSEO_PASSWORD: "secret" };
    const first = await runProjectRankCheck({
      project: row,
      stores,
      client,
      env,
      now,
      force: true,
      budgetMs: 130_000,
      clock: () => nowMs,
    });
    expect(first.incomplete).toBe(true);
    expect(keywords).toEqual(["grass fed beef"]);
    const checks = await stores.ranks.listChecks(row.id, 5);
    const nextWeek = new Date("2026-11-16T11:00:00.000Z");
    const second = await runProjectRankCheck({ project: row, stores, client, env, now: nextWeek, force: false });
    expect(second.status).toBe("ran");
    expect(keywords).toEqual(["grass fed beef", "grass fed beef", "riverbend cattle company"]);
    const after = await stores.ranks.listChecks(row.id, 5);
    expect(after).toHaveLength(2);
    expect(after.some((check) => check.id === checks[0]?.id && check.status === "failed")).toBe(true);
    expect(after.find((check) => check.id !== checks[0]?.id)?.startedAt.toISOString()).toBe(nextWeek.toISOString());
  });

  it("keeps buying a new week when one keyword always errors", async () => {
    const stores = createMemoryStores();
    const row = await project(stores, "Riverbend", "riverbendcattlecompany.com", []);
    const keywords: string[] = [];
    const fetchImpl = vi.fn(async (_url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as Array<{ keyword: string }>;
      const keyword = body[0]?.keyword ?? "";
      keywords.push(keyword);
      if (keyword === "grass fed beef") throw new Error("vendor down");
      return new Response(
        JSON.stringify(serp([{ type: "organic", rank_group: 2, domain: "riverbendcattlecompany.com", url: "https://riverbendcattlecompany.com/" }])),
        { status: 200 },
      );
    });
    const client = new DataForSeoClient({ config: { mode: "live" }, login: "login", password: "secret", fetchImpl });
    const env = { DATAFORSEO_MODE: "live", DATAFORSEO_LOGIN: "login", DATAFORSEO_PASSWORD: "secret" };
    const first = await runProjectRankCheck({ project: row, stores, client, env, now, force: true });
    expect(first.status).toBe("failed");
    expect(first.incomplete).toBe(false);
    const nextWeek = new Date("2026-11-16T11:00:00.000Z");
    const second = await runProjectRankCheck({ project: row, stores, client, env, now: nextWeek, force: false });
    expect(second.status).toBe("failed");
    const after = await stores.ranks.listChecks(row.id, 5);
    expect(after).toHaveLength(2);
    expect(after[0]?.startedAt.toISOString()).toBe(nextWeek.toISOString());
    expect(keywords.filter((keyword) => keyword === "riverbend cattle company")).toHaveLength(2);
  });

  it("caps each SERP call at the time left in the request budget", async () => {
    const stores = createMemoryStores();
    const row = await project(stores, "Riverbend", "riverbendcattlecompany.com", []);
    const timeouts: number[] = [];
    let nowMs = 0;
    const client = {
      serpOrganic: async (_task: unknown, _ctx: unknown, timeoutMs = 60_000) => {
        expect(200_000 - nowMs).toBeGreaterThanOrEqual(RANK_SERP_SLOT_MS);
        timeouts.push(timeoutMs);
        nowMs = 150_000;
        return serp([{ type: "organic", rank_group: 2, domain: "riverbendcattlecompany.com", url: "https://riverbendcattlecompany.com/" }]);
      },
    } as unknown as DataForSeoClient;
    const result = await runProjectRankCheck({
      project: row,
      stores,
      client,
      env: { DATAFORSEO_MODE: "mock" },
      now,
      force: true,
      budgetMs: 200_000,
      clock: () => nowMs,
    });
    expect(timeouts).toEqual([RANK_FUNCTION_MS - RANK_SAVE_MARGIN_MS]);
    expect(timeouts[0]).toBeGreaterThan(RANK_SERP_SLOT_MS);
    expect(result.incomplete).toBe(true);
    const tooLate = await runProjectRankCheck({
      project: row,
      stores,
      client,
      env: { DATAFORSEO_MODE: "mock" },
      now,
      force: true,
      budgetMs: 30_000,
      clock: () => 0,
    });
    expect(timeouts).toEqual([RANK_FUNCTION_MS - RANK_SAVE_MARGIN_MS]);
    expect(tooLate.incomplete).toBe(true);
  });

  it("marks a same-week resume running before the next SERP call", async () => {
    const stores = createMemoryStores();
    const row = await project(stores, "Riverbend", "riverbendcattlecompany.com", []);
    const env = { DATAFORSEO_MODE: "mock" };
    await runProjectRankCheck({
      project: row,
      stores,
      client: new DataForSeoClient({ config: { mode: "mock", reason: "explicit" } }),
      env,
      now,
      force: true,
      budgetMs: 0,
    });
    let seen = "";
    const client = {
      serpOrganic: async () => {
        seen = (await stores.ranks.listChecks(row.id, 1))[0]?.status ?? "";
        return serp([{ type: "organic", rank_group: 2, domain: "riverbendcattlecompany.com", url: "https://riverbendcattlecompany.com/" }]);
      },
    } as unknown as DataForSeoClient;
    await runProjectRankCheck({
      project: row,
      stores,
      client,
      env,
      now: new Date(now.getTime() + 60_000),
      force: false,
    });
    expect(seen).toBe("running");
  });

  it("does not buy keywords while a check from this week is still running", async () => {
    const stores = createMemoryStores();
    const row = await project(stores, "Riverbend", "riverbendcattlecompany.com", []);
    const open = await stores.ranks.createCheck({ projectId: row.id, mode: "mock", startedAt: now });
    const fetchImpl = vi.fn(async () => new Response("{}", { status: 200 }));
    const client = new DataForSeoClient({ config: { mode: "live" }, login: "login", password: "secret", fetchImpl });
    const result = await runProjectRankCheck({
      project: row,
      stores,
      client,
      env: { DATAFORSEO_MODE: "live", DATAFORSEO_LOGIN: "login", DATAFORSEO_PASSWORD: "secret" },
      now: new Date(now.getTime() + 10_000),
      force: false,
    });
    expect(result.status).toBe("skipped");
    expect(result.error).toMatch(/already running/);
    expect(fetchImpl).not.toHaveBeenCalled();
    const checks = await stores.ranks.listChecks(row.id, 5);
    expect(checks).toHaveLength(1);
    expect(checks[0]).toMatchObject({ id: open.id, status: "running" });
  });

  it("leaves the original start time in place while a long budget is still running", async () => {
    const stores = createMemoryStores();
    const row = await project(stores, "Riverbend", "riverbendcattlecompany.com", []);
    const started = new Date(now.getTime() - 10 * 60_000);
    const open = await stores.ranks.createCheck({ projectId: row.id, mode: "live", startedAt: started });
    await stores.ranks.finishCheck(row.id, open.id, { status: "failed", keywordCount: 1, costUsd: 0, error: null, finishedAt: started });
    const guardMs = 30 * 60_000;
    const claimed = await stores.ranks.markRunning(row.id, open.id, now, guardMs);
    expect(claimed?.startedAt.toISOString()).toBe(started.toISOString());
    expect(await stores.ranks.markRunning(row.id, open.id, new Date(now.getTime() + 60_000), guardMs)).toBeNull();
    expect((await stores.ranks.listChecks(row.id, 1))[0]?.startedAt.toISOString()).toBe(started.toISOString());
  });

  it("gives every operator call the full SERP timeout after the function window would have shrunk", async () => {
    const stores = createMemoryStores();
    const row = await project(stores, "Riverbend", "riverbendcattlecompany.com", []);
    const timeouts: number[] = [];
    let nowMs = 0;
    const client = {
      serpOrganic: async (_task: unknown, _ctx: unknown, timeoutMs = 60_000) => {
        timeouts.push(timeoutMs);
        nowMs += 200_000;
        return serp([{ type: "organic", rank_group: 1, domain: "riverbendcattlecompany.com", url: "https://riverbendcattlecompany.com/" }]);
      },
    } as unknown as DataForSeoClient;
    await runProjectRankCheck({
      project: row,
      stores,
      client,
      env: { DATAFORSEO_MODE: "mock" },
      now,
      force: true,
      budgetMs: 1_800_000,
      clock: () => nowMs,
    });
    expect(timeouts.length).toBeGreaterThan(1);
    expect(timeouts.every((timeout) => timeout === RANK_SERP_CALL_TIMEOUT_MS)).toBe(true);
    expect(RANK_SERP_CALL_TIMEOUT_MS).toBe(RANK_FUNCTION_MS - RANK_SAVE_MARGIN_MS);
  });

  it("keeps nine keywords in flight and does not start a tenth until one finishes", async () => {
    const stores = createMemoryStores();
    const row = await project(stores, "Riverbend", "riverbendcattlecompany.com", []);
    await stores.ranks.replaceKeywords(
      row.id,
      Array.from({ length: RANK_KEYWORD_CONCURRENCY + 1 }, (_, index) => ({
        projectId: row.id,
        keyword: `keyword ${index}`,
        locationCode: 2840,
        device: "desktop" as const,
      })),
    );
    let inFlight = 0;
    let maxInFlight = 0;
    const release: Array<() => void> = [];
    const client = {
      serpOrganic: () =>
        new Promise((resolve) => {
          inFlight += 1;
          maxInFlight = Math.max(maxInFlight, inFlight);
          release.push(() => {
            inFlight -= 1;
            resolve(serp([{ type: "organic", rank_group: 1, domain: "riverbendcattlecompany.com", url: "https://riverbendcattlecompany.com/" }]));
          });
        }),
    } as unknown as DataForSeoClient;
    const running = runProjectRankCheck({
      project: row,
      stores,
      client,
      env: { DATAFORSEO_MODE: "mock" },
      now,
      force: true,
      budgetMs: 200_000,
      clock: () => 0,
    });
    await vi.waitUntil(() => release.length === RANK_KEYWORD_CONCURRENCY);
    expect(maxInFlight).toBe(RANK_KEYWORD_CONCURRENCY);
    for (const finish of release.splice(0)) finish();
    await vi.waitUntil(() => release.length === 1);
    expect(maxInFlight).toBe(RANK_KEYWORD_CONCURRENCY);
    release[0]?.();
    const result = await running;
    expect(result.status).toBe("ran");
    expect(result.uncheckedCount).toBe(0);
  });

  it("flags an aborted live call as waste and does not buy it again", async () => {
    const stores = createMemoryStores();
    const row = await project(stores, "Riverbend", "riverbendcattlecompany.com", []);
    const fetchImpl = vi.fn(async (_url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as Array<{ keyword: string }>;
      if (body[0]?.keyword === "grass fed beef") {
        const error = new Error("The operation was aborted due to timeout");
        error.name = "TimeoutError";
        throw error;
      }
      return new Response(
        JSON.stringify(serp([{ type: "organic", rank_group: 1, domain: "riverbendcattlecompany.com", url: "https://riverbendcattlecompany.com/" }])),
        { status: 200 },
      );
    });
    const client = new DataForSeoClient({ config: { mode: "live" }, login: "login", password: "secret", fetchImpl });
    const env = { DATAFORSEO_MODE: "live", DATAFORSEO_LOGIN: "login", DATAFORSEO_PASSWORD: "secret" };
    const first = await runProjectRankCheck({ project: row, stores, client, env, now, force: true, budgetMs: 500_000 });
    expect(first.status).toBe("failed");
    const waste = (await stores.spend.list(row.id, 10)).filter((entry) => entry.status === "aborted-after-send");
    expect(waste).toHaveLength(1);
    expect(waste[0]?.flag).toBe("aborted-after-send");
    const calls = fetchImpl.mock.calls.length;
    const second = await runProjectRankCheck({
      project: row,
      stores,
      client,
      env,
      now: new Date(now.getTime() + 60_000),
      force: false,
      budgetMs: 500_000,
    });
    expect(second.status).toBe("ran");
    expect(second.error).toMatch(/not bought again/);
    expect(fetchImpl.mock.calls.length).toBe(calls);
    const checks = await stores.ranks.listChecks(row.id, 1);
    const stored = await stores.ranks.listResults(row.id, checks[0]?.id ?? "");
    expect(stored.some((item) => item.keyword === "riverbend cattle company")).toBe(true);
    expect(stored.some((item) => item.keyword === "grass fed beef")).toBe(false);
  });
});
