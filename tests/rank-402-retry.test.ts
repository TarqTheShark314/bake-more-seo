import { describe, expect, it, vi } from "vitest";
import { summarizeSpend } from "@/lib/cost/money";
import { DataForSeoClient } from "@/lib/dataforseo/client";
import { redactDbError, withDbTimeout } from "@/db/operator-connect";
import { finishPartialRankWeek, RANK_402_RETRY_MARK, retryFailed402RankWeek } from "@/lib/ranks/retry-402";
import { RANK_NO_AUTOMATIC_REBUY, runProjectRankCheck } from "@/lib/ranks/run";
import { createMemoryStores } from "@/lib/store/memory";
import type { Stores } from "@/lib/store/types";

const now = new Date("2026-11-09T11:00:00.000Z");
const env = { DATAFORSEO_MODE: "live", DATAFORSEO_LOGIN: "login", DATAFORSEO_PASSWORD: "secret" };

function serp(cost = 0.002) {
  return {
    status_code: 20000,
    status_message: "Ok.",
    cost,
    tasks: [
      {
        id: "task-1",
        status_code: 20000,
        cost,
        result: [{ items: [{ type: "organic", rank_group: 3, domain: "riverbend.example", url: "https://riverbend.example/pie" }] }],
      },
    ],
  };
}

async function project(stores: Stores) {
  const created = await stores.projects.create({
    name: "Riverbend",
    primaryDomain: "riverbend.example",
    competitorDomains: [],
    monthlyApiBudgetUsd: 40,
    locationCode: 2840,
    languageCode: "en",
    seedKeywords: ["apple pie"],
    businessSummary: "A shop that sells pies.",
  });
  await stores.ranks.replaceKeywords(created.id, [
    { projectId: created.id, keyword: "apple pie", locationCode: 2840, device: "desktop" },
  ]);
  return created;
}

function client(fetchImpl: (url: string, init?: RequestInit) => Promise<Response>) {
  return new DataForSeoClient({ config: { mode: "live" }, login: "login", password: "secret", fetchImpl });
}

describe("HTTP 402 rank retry", () => {
  it("saves the Monday message when a 402 stores no ranks", async () => {
    const stores = createMemoryStores();
    const row = await project(stores);
    const fetchImpl = vi.fn(async () => new Response("no funds", { status: 402 }));
    const failed = await runProjectRankCheck({
      project: row,
      stores,
      client: client(fetchImpl),
      env,
      now,
      force: true,
    });
    expect(failed.status).toBe("failed");
    expect(failed.error).toContain("HTTP 402");
    expect(failed.error).toContain(RANK_NO_AUTOMATIC_REBUY);
    expect(failed.error).not.toContain("continues this week");
    expect(failed.error).not.toContain("Run the check again");
  });

  it("allows one retry after HTTP 402 with no stored results, and records the spend once", async () => {
    const stores = createMemoryStores();
    const row = await project(stores);
    let calls = 0;
    const fetchImpl = vi.fn(async () => {
      calls += 1;
      if (calls === 1) return new Response("no funds", { status: 402 });
      return new Response(JSON.stringify(serp()), { status: 200 });
    });
    const paid = client(fetchImpl);
    const failed = await runProjectRankCheck({ project: row, stores, client: paid, env, now, force: true });
    expect(failed.status).toBe("failed");
    const before = await stores.spend.list(row.id, 10);
    expect(before.some((entry) => entry.costState === "measured" && entry.costUsd === 0 && entry.status === "failed")).toBe(true);

    const retried = await retryFailed402RankWeek({ projectId: row.id, stores, client: paid, env, now });
    expect(retried.ok).toBe(true);
    if (!retried.ok) return;
    expect(calls).toBe(2);
    const checks = await stores.ranks.listChecks(row.id, 10);
    const superseded = checks.find((check) => (check.error ?? "").includes(RANK_402_RETRY_MARK));
    expect(superseded?.error).toContain("HTTP 402");
    expect(await stores.ranks.listResults(row.id, superseded?.id ?? "")).toEqual([]);
    const current = checks.find((check) => check.id === retried.checkId);
    expect(current?.status).toBe("completed");
    expect(await stores.ranks.listResults(row.id, retried.checkId)).toHaveLength(1);

    const spend = await stores.spend.list(row.id, 10);
    const purchases = spend.filter((entry) => entry.status === "ok" && entry.costUsd === 0.002);
    const note = spend.filter((entry) => (entry.error ?? "").includes(RANK_402_RETRY_MARK));
    expect(purchases).toHaveLength(1);
    expect(note).toHaveLength(1);
    expect(note[0]?.costUsd).toBe(0);
    expect(note[0]?.status).toBe("failed");
    expect(note[0]?.flag ?? null).toBeNull();
    expect(summarizeSpend(spend, new Date("2026-11-01T00:00:00.000Z")).vendorCalls).toBe(1);
    const billed = await stores.spend.findBilled(row.id, purchases[0]?.paramsHash ?? "", new Date("2026-11-01T00:00:00.000Z"));
    expect(billed?.id).toBe(purchases[0]?.id);
    expect(billed?.error ?? "").not.toContain(RANK_402_RETRY_MARK);

    const second = await retryFailed402RankWeek({ projectId: row.id, stores, client: paid, env, now });
    expect(second).toEqual({ ok: false, error: "A retry was already used for this project this week." });
    expect(calls).toBe(2);
    expect((await stores.spend.list(row.id, 10)).filter((entry) => entry.status === "ok" && entry.costUsd === 0.002)).toHaveLength(1);
  });

  it("refuses a non-402 failure without another purchase", async () => {
    const stores = createMemoryStores();
    const row = await project(stores);
    let calls = 0;
    const fetchImpl = vi.fn(async () => {
      calls += 1;
      throw new Error("serp down");
    });
    const paid = client(fetchImpl);
    const failed = await runProjectRankCheck({ project: row, stores, client: paid, env, now, force: true });
    expect(failed.error).toContain(RANK_NO_AUTOMATIC_REBUY);
    const retried = await retryFailed402RankWeek({ projectId: row.id, stores, client: paid, env, now });
    expect(retried).toEqual({ ok: false, error: "This week's rank check did not fail with HTTP 402. It was not retried." });
    expect(calls).toBe(1);
    expect(await stores.spend.list(row.id, 10)).toHaveLength(1);
  });

  it("refuses a 402 week that already stored a rank", async () => {
    const stores = createMemoryStores();
    const row = await project(stores);
    await stores.ranks.replaceKeywords(row.id, [
      { projectId: row.id, keyword: "apple pie", locationCode: 2840, device: "desktop" },
      { projectId: row.id, keyword: "pecan pie", locationCode: 2840, device: "desktop" },
    ]);
    let calls = 0;
    const fetchImpl = vi.fn(async (_url: string, init?: RequestInit) => {
      calls += 1;
      const body = JSON.parse(String(init?.body)) as Array<{ keyword: string }>;
      if (body[0]?.keyword === "apple pie") return new Response(JSON.stringify(serp()), { status: 200 });
      return new Response("no funds", { status: 402 });
    });
    const paid = client(fetchImpl);
    const failed = await runProjectRankCheck({ project: row, stores, client: paid, env, now, force: true });
    expect(failed.status).toBe("failed");
    const retried = await retryFailed402RankWeek({ projectId: row.id, stores, client: paid, env, now });
    expect(retried).toEqual({ ok: false, error: "The failed check already stored rank results. It was not retried." });
    expect(calls).toBe(2);
  });

  it("lets only one of two concurrent retries buy the week", async () => {
    const stores = createMemoryStores();
    const row = await project(stores);
    let calls = 0;
    const fetchImpl = vi.fn(async () => {
      calls += 1;
      if (calls === 1) return new Response("no funds", { status: 402 });
      return new Response(JSON.stringify(serp()), { status: 200 });
    });
    const paid = client(fetchImpl);
    await runProjectRankCheck({ project: row, stores, client: paid, env, now, force: true });
    const [first, second] = await Promise.all([
      retryFailed402RankWeek({ projectId: row.id, stores, client: paid, env, now }),
      retryFailed402RankWeek({ projectId: row.id, stores, client: paid, env, now }),
    ]);
    const wins = [first, second].filter((result) => result.ok);
    expect(wins).toHaveLength(1);
    expect(calls).toBe(2);
    expect((await stores.spend.list(row.id, 10)).filter((entry) => (entry.error ?? "").includes(RANK_402_RETRY_MARK))).toHaveLength(1);
  });

  it("finishes a partial week without buying a keyword that was already paid", async () => {
    const stores = createMemoryStores();
    const row = await project(stores);
    await stores.ranks.replaceKeywords(row.id, [
      { projectId: row.id, keyword: "apple pie", locationCode: 2840, device: "desktop" },
      { projectId: row.id, keyword: "pecan pie", locationCode: 2840, device: "desktop" },
    ]);
    const bought: string[] = [];
    let pecanAttempts = 0;
    const fetchImpl = vi.fn(async (_url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as Array<{ keyword: string }>;
      const keyword = body[0]?.keyword ?? "";
      bought.push(keyword);
      if (keyword === "pecan pie") {
        pecanAttempts += 1;
        if (pecanAttempts === 1) return new Response("no funds", { status: 402 });
      }
      return new Response(JSON.stringify(serp()), { status: 200 });
    });
    const paid = client(fetchImpl);
    const first = await runProjectRankCheck({ project: row, stores, client: paid, env, now, force: true, budgetMs: 500_000 });
    expect(first.status).toBe("failed");
    bought.length = 0;
    const finished = await finishPartialRankWeek({
      projectId: row.id,
      stores,
      client: paid,
      env,
      now: new Date(now.getTime() + 60_000),
      budgetMs: 500_000,
    });
    expect(finished.ok).toBe(true);
    expect(bought).toEqual(["pecan pie"]);
    const sent = fetchImpl.mock.calls.at(-1)?.[1]?.body;
    expect(JSON.parse(String(sent))[0]).toMatchObject({ resolve_goto_urls: true, keyword: "pecan pie" });
    const checks = await stores.ranks.listChecks(row.id, 1);
    const stored = new Set((await stores.ranks.listResults(row.id, checks[0]?.id ?? "")).map((item) => item.keyword));
    expect(stored.has("apple pie")).toBe(true);
    expect(stored.has("pecan pie")).toBe(true);
    expect(stored.has(bought[0] ?? "")).toBe(true);
  });

  it("releases a paid-call lock even when the stored timestamp lost a millisecond", async () => {
    const stores = createMemoryStores();
    const row = await project(stores);
    const claimed = await stores.spend.claimLock({
      projectId: row.id,
      fingerprint: "serp-fingerprint",
      endpoint: "serp.google_organic",
      estimatedCostUsd: 0.02,
      runId: null,
      now,
    });
    expect(claimed.ok).toBe(true);
    if (!claimed.ok) return;
    await stores.spend.releaseLock(row.id, "serp-fingerprint", new Date(claimed.acquiredAt.getTime() + 1));
    const again = await stores.spend.claimLock({
      projectId: row.id,
      fingerprint: "serp-fingerprint",
      endpoint: "serp.google_organic",
      estimatedCostUsd: 0.02,
      runId: null,
      now,
    });
    expect(again.ok).toBe(true);
  });

  it("redacts a connection string and fails a hung connect before any purchase", async () => {
    const secret = "postgres://seo:s3cret@ep-example.neon.tech/seo?sslmode=require";
    const redacted = redactDbError(Object.assign(new Error(`connect ECONNREFUSED ${secret}`), { code: "ECONNREFUSED" }));
    expect(redacted.message).not.toContain("s3cret");
    expect(redacted.message).not.toContain(secret);
    expect(redacted.message).toContain("[redacted]");
    expect(redacted.code).toBe("ECONNREFUSED");
    await expect(withDbTimeout(new Promise(() => undefined), 20)).rejects.toMatchObject({ code: "CONNECT_TIMEOUT" });
  });
});
