import { describe, expect, it, vi } from "vitest";
import { DAY_MS } from "@/lib/cache/ttl";
import { cacheKey } from "@/lib/cache/key";
import { PAID_INFLIGHT_MS } from "@/lib/cost/ledger";
import { DataForSeoClient } from "@/lib/dataforseo/client";
import { estimateLiveOrganic } from "@/lib/cost/estimates";
import { RANK_SERP_CALL_TIMEOUT_MS, rankWeekFreshnessMs, runProjectRankCheck } from "@/lib/ranks/run";
import { createMemoryStores } from "@/lib/store/memory";
import type { Stores } from "@/lib/store/types";

const paidAt = new Date("2026-12-14T22:00:00.000Z");
const monday = new Date("2026-12-21T11:00:00.000Z");
const laterSameWeek = new Date("2026-12-15T16:00:00.000Z");

function fingerprint(keyword: string) {
  return cacheKey("serp.google_organic", {
    keyword,
    location_code: 2840,
    language_code: "en",
    device: "desktop",
    depth: 100,
  }).hash;
}

function serp() {
  return {
    status_code: 20000,
    cost: 0.002,
    tasks: [{
      id: "task-1",
      status_code: 20000,
      cost: 0.002,
      result: [{ items: [{ type: "organic", rank_group: 1, domain: "bakemorepies.com", url: "https://bakemorepies.com/" }] }],
    }],
  };
}

async function project(stores: Stores, keywords: string[]) {
  const created = await stores.projects.create({
    name: "Bake More Pies",
    primaryDomain: "bakemorepies.com",
    competitorDomains: [],
    monthlyApiBudgetUsd: 40,
    locationCode: 2840,
    languageCode: "en",
    seedKeywords: ["bake more pies"],
    businessSummary: "Agency.",
  });
  await stores.ranks.replaceKeywords(
    created.id,
    keywords.map((keyword) => ({ projectId: created.id, keyword, locationCode: 2840, device: "desktop" as const })),
  );
  return created;
}

async function paidRow(stores: Stores, projectId: string, keyword: string, createdAt: Date) {
  await stores.spend.record({
    projectId,
    endpoint: "serp.google_organic",
    cacheHit: false,
    stale: false,
    budgetBlocked: false,
    costUsd: 0.002,
    estimatedCostUsd: 0.002,
    source: "live",
    error: null,
    paramsHash: fingerprint(keyword),
    status: "ok",
    createdAt,
  });
}

function liveClient(fetchImpl: typeof fetch) {
  return new DataForSeoClient({ config: { mode: "live" }, login: "login", password: "secret", fetchImpl });
}

const env = { DATAFORSEO_MODE: "live", DATAFORSEO_LOGIN: "login", DATAFORSEO_PASSWORD: "secret" };

describe("rank week guard", () => {
  it("treats Dec 14 5pm ET through Dec 21 6am ET as a new week, not a rolling seven days", () => {
    expect(monday.getTime() - paidAt.getTime()).toBeLessThan(7 * DAY_MS);
    expect(rankWeekFreshnessMs(monday)).toBe(monday.getTime() - new Date("2026-12-21T00:00:00.000Z").getTime());
    expect(paidAt.getTime()).toBeLessThan(monday.getTime() - rankWeekFreshnessMs(monday));
    expect(rankWeekFreshnessMs(laterSameWeek)).toBeGreaterThan(laterSameWeek.getTime() - paidAt.getTime());
  });

  it("buys a keyword on Monday that was paid the previous Monday evening", async () => {
    const stores = createMemoryStores();
    const row = await project(stores, ["bake more pies"]);
    await paidRow(stores, row.id, "bake more pies", paidAt);
    const fetched: string[] = [];
    const client = liveClient(async (_url, init) => {
      const body = JSON.parse(String(init?.body)) as Array<{ keyword: string }>;
      fetched.push(body[0]?.keyword ?? "");
      return new Response(JSON.stringify(serp()), { status: 200 });
    });
    const same = await runProjectRankCheck({ project: row, stores, client, env, now: laterSameWeek, force: true });
    expect(same.status).toBe("ran");
    expect(same.error).toMatch(/Nothing left to buy this week/);
    expect(fetched).toEqual([]);
    const next = await runProjectRankCheck({ project: row, stores, client, env, now: monday, force: false });
    expect(next.status).toBe("ran");
    expect(fetched).toEqual(["bake more pies"]);
  });

  it("does not let a lock from the killed run block next Monday", async () => {
    const stores = createMemoryStores();
    const row = await project(stores, ["bake more pies"]);
    const locked = await stores.spend.claimLock({
      projectId: row.id,
      fingerprint: fingerprint("bake more pies"),
      endpoint: "serp.google_organic",
      estimatedCostUsd: estimateLiveOrganic(1, 100),
      runId: null,
      now: paidAt,
    });
    expect(locked.ok).toBe(true);
    expect(PAID_INFLIGHT_MS).toBeGreaterThan(RANK_SERP_CALL_TIMEOUT_MS);
    const fetched: string[] = [];
    const client = liveClient(async () => {
      fetched.push("bake more pies");
      return new Response(JSON.stringify(serp()), { status: 200 });
    });
    const result = await runProjectRankCheck({ project: row, stores, client, env, now: monday, force: true });
    expect(result.status).toBe("ran");
    expect(fetched).toEqual(["bake more pies"]);
    const waste = (await stores.spend.list(row.id, 10)).filter((entry) => entry.status === "aborted-after-send");
    expect(waste[0]?.createdAt.toISOString()).toBe(paidAt.toISOString());
    expect(waste[0]?.costUsd).toBeNull();
  });

  it("closes a running check past its guard and does not buy a keyword already reserved this week", async () => {
    const stores = createMemoryStores();
    const row = await project(stores, ["bake more pies", "pecan pie"]);
    const started = new Date("2026-12-14T21:00:00.000Z");
    const open = await stores.ranks.createCheck({ projectId: row.id, mode: "live", startedAt: started });
    await stores.spend.record({
      projectId: row.id,
      endpoint: "serp.google_organic",
      cacheHit: false,
      stale: false,
      budgetBlocked: false,
      costUsd: estimateLiveOrganic(1, 100),
      costState: "reserved",
      estimatedCostUsd: estimateLiveOrganic(1, 100),
      source: "live",
      error: "Sent to DataForSEO. The cost is not settled.",
      paramsHash: fingerprint("bake more pies"),
      createdAt: started,
    });
    const fetched: string[] = [];
    const client = liveClient(async (_url, init) => {
      const body = JSON.parse(String(init?.body)) as Array<{ keyword: string }>;
      fetched.push(body[0]?.keyword ?? "");
      return new Response(JSON.stringify(serp()), { status: 200 });
    });
    const again = new Date("2026-12-14T23:00:00.000Z");
    const result = await runProjectRankCheck({ project: row, stores, client, env, now: again, force: false });
    const closed = (await stores.ranks.listChecks(row.id, 5)).find((check) => check.id === open.id);
    expect(closed?.status).toBe("completed");
    expect(closed?.finishedAt).toBeTruthy();
    expect(closed?.startedAt.toISOString()).toBe(started.toISOString());
    expect(fetched).toEqual(["pecan pie"]);
    expect(result.error).toMatch(/not bought again/);
  });

  it("writes a reserved spend row before the provider responds and settles it", async () => {
    const stores = createMemoryStores();
    const row = await project(stores, ["bake more pies"]);
    let reservedDuringCall = false;
    const client = liveClient(async () => {
      const rows = await stores.spend.list(row.id, 5);
      reservedDuringCall = rows.some((entry) => entry.costState === "reserved" && entry.paramsHash === fingerprint("bake more pies"));
      return new Response(JSON.stringify(serp()), { status: 200 });
    });
    await runProjectRankCheck({ project: row, stores, client, env, now: paidAt, force: true });
    expect(reservedDuringCall).toBe(true);
    const after = await stores.spend.list(row.id, 5);
    expect(after.some((entry) => entry.costState === "reserved")).toBe(false);
    expect(after.some((entry) => entry.status === "ok" && entry.paramsHash === fingerprint("bake more pies"))).toBe(true);
    const killedAt = new Date(paidAt.getTime() - PAID_INFLIGHT_MS - 1_000);
    await stores.spend.record({
      projectId: row.id,
      endpoint: "serp.google_organic",
      cacheHit: false,
      stale: false,
      budgetBlocked: false,
      costUsd: estimateLiveOrganic(1, 100),
      costState: "reserved",
      estimatedCostUsd: estimateLiveOrganic(1, 100),
      source: "live",
      error: "Sent to DataForSEO. The cost is not settled.",
      paramsHash: "left-behind",
      createdAt: killedAt,
    });
    expect(await stores.spend.wasteForProject(row.id, new Date("2026-12-01T00:00:00.000Z"))).toBe(estimateLiveOrganic(1, 100));
  });

  it("finishes a partial week when the only gaps were already billed", async () => {
    const stores = createMemoryStores();
    const row = await project(stores, ["tampa advertising agency", "video company tampa"]);
    const started = new Date("2026-12-14T21:05:00.000Z");
    const open = await stores.ranks.createCheck({ projectId: row.id, mode: "live", startedAt: started });
    const keywords = await stores.ranks.listKeywords(row.id);
    const stored = keywords.find((keyword) => keyword.keyword === "video company tampa");
    await stores.ranks.insertResults(row.id, [
      {
        projectId: row.id,
        checkId: open.id,
        trackedKeywordId: stored?.id ?? null,
        keyword: "video company tampa",
        locationCode: 2840,
        device: "desktop",
        domain: "bakemorepies.com",
        role: "primary",
        rank: 4,
        url: "https://bakemorepies.com/",
        organicCount: 10,
        serpTop: [],
        features: { aio: false, snippet: false, localPack: false, paa: false, aioCitedUrl: null },
      },
    ]);
    await stores.ranks.finishCheck(row.id, open.id, {
      status: "failed",
      keywordCount: 2,
      costUsd: 0.02,
      error: "Coverage is stored for 1 of 2 keywords.",
      finishedAt: started,
    });
    await paidRow(stores, row.id, "tampa advertising agency", new Date("2026-12-14T22:00:00.000Z"));
    const fetched: string[] = [];
    const client = liveClient(async (_url, init) => {
      const body = JSON.parse(String(init?.body)) as Array<{ keyword: string }>;
      fetched.push(body[0]?.keyword ?? "");
      return new Response(JSON.stringify(serp()), { status: 200 });
    });
    const result = await runProjectRankCheck({
      project: row,
      stores,
      client,
      env,
      now: new Date("2026-12-16T16:06:00.000Z"),
      manual: true,
    });
    expect(result.status).toBe("ran");
    expect(result.error).toMatch(/possibly billed \(unconfirmed\), skipped/);
    expect(fetched).toEqual([]);
    const checks = await stores.ranks.listChecks(row.id, 3);
    expect(checks[0]?.status).toBe("completed");
  });

  it("buys on a manual run after a same-week failure that stored and billed nothing", async () => {
    const stores = createMemoryStores();
    const row = await project(stores, ["grass fed beef"]);
    const started = new Date("2026-12-14T21:05:00.000Z");
    const failed = await stores.ranks.createCheck({ projectId: row.id, mode: "live", startedAt: started });
    await stores.ranks.finishCheck(row.id, failed.id, {
      status: "failed",
      keywordCount: 1,
      costUsd: 0,
      error: "Rank vendor failed.",
      finishedAt: started,
    });
    const fetched: string[] = [];
    const client = liveClient(async () => {
      fetched.push("grass fed beef");
      return new Response(JSON.stringify(serp()), { status: 200 });
    });
    const blocked = await runProjectRankCheck({
      project: row,
      stores,
      client,
      env,
      now: new Date("2026-12-16T16:06:00.000Z"),
    });
    expect(blocked.status).toBe("skipped");
    expect(blocked.error).toMatch(/not bought again/);
    expect(fetched).toEqual([]);
    const manual = await runProjectRankCheck({
      project: row,
      stores,
      client,
      env,
      now: new Date("2026-12-16T16:07:00.000Z"),
      manual: true,
    });
    expect(manual.status).toBe("ran");
    expect(fetched).toEqual(["grass fed beef"]);
  });

  it("buys a billed keyword again only when the may-cost refresh is set", async () => {
    const stores = createMemoryStores();
    const row = await project(stores, ["website design tampa"]);
    await paidRow(stores, row.id, "website design tampa", new Date("2026-12-14T22:01:00.000Z"));
    const fetched: string[] = [];
    const client = liveClient(async () => {
      fetched.push("website design tampa");
      return new Response(JSON.stringify(serp()), { status: 200 });
    });
    const held = await runProjectRankCheck({
      project: row,
      stores,
      client,
      env,
      now: new Date("2026-12-16T16:06:00.000Z"),
      manual: true,
    });
    expect(held.status).toBe("ran");
    expect(held.error).toMatch(/Nothing left to buy/);
    expect(fetched).toEqual([]);
    const again = await runProjectRankCheck({
      project: row,
      stores,
      client,
      env,
      now: new Date("2026-12-16T16:08:00.000Z"),
      manual: true,
      rebuyUnstored: true,
    });
    expect(again.status).toBe("ran");
    expect(fetched).toEqual(["website design tampa"]);
  });

  it("keeps an orphan lock as unconfirmed and does not buy that keyword again this week", async () => {
    const stores = createMemoryStores();
    const row = await project(stores, ["virtual studio tampa"]);
    const lockedAt = new Date("2026-12-16T15:00:00.000Z");
    const locked = await stores.spend.claimLock({
      projectId: row.id,
      fingerprint: fingerprint("virtual studio tampa"),
      endpoint: "serp.google_organic",
      estimatedCostUsd: 0.02,
      runId: "21961fc5-orphaned",
      now: lockedAt,
    });
    expect(locked.ok).toBe(true);
    const fetched: string[] = [];
    const client = liveClient(async () => {
      fetched.push("virtual studio tampa");
      return new Response(JSON.stringify(serp()), { status: 200 });
    });
    const result = await runProjectRankCheck({
      project: row,
      stores,
      client,
      env,
      now: new Date(lockedAt.getTime() + PAID_INFLIGHT_MS + 5_000),
      manual: true,
    });
    expect(fetched).toEqual([]);
    expect(result.status).toBe("ran");
    expect(result.error).toMatch(/possibly billed \(unconfirmed\), skipped/);
    const waste = (await stores.spend.list(row.id, 10)).filter((entry) => entry.status === "aborted-after-send");
    expect(waste).toHaveLength(1);
    expect(waste[0]?.costUsd).toBeNull();
    expect(waste[0]?.createdAt.toISOString()).toBe(lockedAt.toISOString());
  });

  it("does not rebuy a stored keyword from another same-week check when may-cost is on", async () => {
    const stores = createMemoryStores();
    const row = await project(stores, ["apple pie", "pecan pie", "cherry pie"]);
    const keywords = await stores.ranks.listKeywords(row.id);
    const byName = new Map(keywords.map((keyword) => [keyword.keyword, keyword]));
    const features = { aio: false, snippet: false, localPack: false, paa: false, aioCitedUrl: null };
    const place = async (checkId: string, name: string) => {
      const keyword = byName.get(name);
      await stores.ranks.insertResults(row.id, [
        {
          projectId: row.id,
          checkId,
          trackedKeywordId: keyword?.id ?? null,
          keyword: name,
          locationCode: 2840,
          device: "desktop",
          domain: "bakemorepies.com",
          role: "primary",
          rank: 3,
          url: "https://bakemorepies.com/",
          organicCount: 8,
          serpTop: [],
          features,
        },
      ]);
    };
    const older = await stores.ranks.createCheck({ projectId: row.id, mode: "live", startedAt: new Date("2026-12-14T21:00:00.000Z") });
    await place(older.id, "apple pie");
    await stores.ranks.finishCheck(row.id, older.id, {
      status: "completed",
      keywordCount: 3,
      costUsd: 0.02,
      error: null,
      finishedAt: new Date("2026-12-14T21:10:00.000Z"),
    });
    const newer = await stores.ranks.createCheck({ projectId: row.id, mode: "live", startedAt: new Date("2026-12-14T22:00:00.000Z") });
    await place(newer.id, "pecan pie");
    await stores.ranks.finishCheck(row.id, newer.id, {
      status: "failed",
      keywordCount: 3,
      costUsd: 0.02,
      error: "Coverage is stored for 1 of 3 keywords.",
      finishedAt: new Date("2026-12-14T22:05:00.000Z"),
    });
    const fetched: string[] = [];
    const client = liveClient(async (_url, init) => {
      const body = JSON.parse(String(init?.body)) as Array<{ keyword: string }>;
      fetched.push(body[0]?.keyword ?? "");
      return new Response(JSON.stringify(serp()), { status: 200 });
    });
    const result = await runProjectRankCheck({
      project: row,
      stores,
      client,
      env,
      now: new Date("2026-12-16T16:06:00.000Z"),
      manual: true,
      rebuyUnstored: true,
    });
    expect(result.status).toBe("ran");
    expect(fetched).toEqual(["cherry pie"]);
  });

  it("does not rebuy a same-week row whose tracked keyword id was cleared", async () => {
    const stores = createMemoryStores();
    const row = await project(stores, ["apple pie", "cherry pie"]);
    const started = new Date("2026-12-16T15:00:00.000Z");
    const check = await stores.ranks.createCheck({ projectId: row.id, mode: "live", startedAt: started });
    await stores.ranks.insertResults(row.id, [
      {
        projectId: row.id,
        checkId: check.id,
        trackedKeywordId: null,
        keyword: "apple pie",
        locationCode: 2840,
        device: "desktop",
        domain: "bakemorepies.com",
        role: "primary",
        rank: 2,
        url: "https://bakemorepies.com/",
        organicCount: 6,
        serpTop: [],
        features: { aio: false, snippet: false, localPack: false, paa: false, aioCitedUrl: null },
      },
    ]);
    await stores.ranks.finishCheck(row.id, check.id, {
      status: "completed",
      keywordCount: 2,
      costUsd: 0.022,
      error: null,
      finishedAt: new Date("2026-12-16T15:05:00.000Z"),
    });
    const fetched: string[] = [];
    const client = liveClient(async (_url, init) => {
      const body = JSON.parse(String(init?.body)) as Array<{ keyword: string }>;
      fetched.push(body[0]?.keyword ?? "");
      return new Response(JSON.stringify(serp()), { status: 200 });
    });
    const result = await runProjectRankCheck({
      project: row,
      stores,
      client,
      env,
      now: new Date("2026-12-16T16:06:00.000Z"),
      manual: true,
      rebuyUnstored: true,
    });
    expect(result.status).toBe("ran");
    expect(fetched).toEqual(["cherry pie"]);
  });
});
