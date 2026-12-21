import { describe, expect, it, vi } from "vitest";
import { DataForSeoClient } from "@/lib/dataforseo/client";
import { buildMockPayload } from "@/lib/dataforseo/mock";
import { rankedKeywordsTask } from "@/lib/dataforseo/tasks";
import { DEFAULT_MARKET } from "@/lib/markets";
import { DEFAULT_MONTHLY_API_BUDGET_USD } from "@/lib/projects/budget";
import { validateProjectInput } from "@/lib/projects/validation";
import { STANDARD_MONTHLY_BUDGET_USD } from "@/lib/schedule/profile";
import { runRankedKeywords } from "@/lib/research/service";
import { createMemoryStores } from "@/lib/store/memory";
import type { Stores } from "@/lib/store/types";

const now = new Date("2026-10-26T12:00:00.000Z");

function liveClient(fetchImpl: (input: string, init?: RequestInit) => Promise<Response>) {
  return new DataForSeoClient({
    config: { mode: "live" },
    login: "login",
    password: "password",
    fetchImpl,
  });
}

async function seedProject(stores: Stores, budget: number | null = 25) {
  return stores.projects.create(
    validateProjectInput({
      name: "Riverbend",
      primaryDomain: "https://www.riverbend.example/about",
      competitorDomainsRaw: "homeschoolhive.example",
      monthlyApiBudgetRaw: budget === null ? "none" : String(budget),
    }),
  );
}

describe("cached research", () => {
  it("calls the vendor once, then serves the project cache without another call", async () => {
    const stores = createMemoryStores();
    const project = await seedProject(stores);
    const task = rankedKeywordsTask({ target: project.primaryDomain, market: DEFAULT_MARKET, limit: 50 });
    const payload = buildMockPayload("labs.ranked_keywords", task);
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify(payload), { status: 200 }));
    const ctx = { stores, client: liveClient(fetchImpl), budgetSource: "live" as const, now };

    const first = await runRankedKeywords(ctx, { projectId: project.id, target: project.primaryDomain, market: DEFAULT_MARKET, limit: 50, refresh: false });
    const second = await runRankedKeywords(ctx, { projectId: project.id, target: project.primaryDomain, market: DEFAULT_MARKET, limit: 50, refresh: false });

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(first.cacheHit).toBe(false);
    expect(first.servedFrom).toBe("vendor");
    expect(first.costUsd).toBeGreaterThan(0);
    expect(second.cacheHit).toBe(true);
    expect(second.costUsd).toBe(0);
    expect(second.rows[0]).toMatchObject({ keyword: expect.stringContaining("riverbend") });
    expect(project.primaryDomain).toBe("riverbend.example");
  });

  it("does not reuse another project's cache", async () => {
    const stores = createMemoryStores();
    const firstProject = await seedProject(stores);
    const secondProject = await stores.projects.create(
      validateProjectInput({
        name: "Other",
        primaryDomain: "riverbend.example",
        competitorDomainsRaw: "tracked-rival.com",
        monthlyApiBudgetRaw: "25",
      }),
    );
    const task = rankedKeywordsTask({ target: "riverbend.example", market: DEFAULT_MARKET, limit: 50 });
    const payload = buildMockPayload("labs.ranked_keywords", task);
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify(payload), { status: 200 }));
    const ctx = { stores, client: liveClient(fetchImpl), budgetSource: "live" as const, now };

    await runRankedKeywords(ctx, { projectId: firstProject.id, target: "riverbend.example", market: DEFAULT_MARKET, limit: 50, refresh: false });
    await runRankedKeywords(ctx, { projectId: secondProject.id, target: "riverbend.example", market: DEFAULT_MARKET, limit: 50, refresh: false });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it("stops before a paid call when the budget cannot cover the estimate", async () => {
    const stores = createMemoryStores();
    const project = await seedProject(stores, 0.01);
    const fetchImpl = vi.fn();
    const outcome = await runRankedKeywords(
      { stores, client: liveClient(fetchImpl), budgetSource: "live", now },
      { projectId: project.id, target: project.primaryDomain, market: DEFAULT_MARKET, limit: 50, refresh: false },
    );
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(outcome.budgetBlocked).toBe(true);
    expect(outcome.rows).toEqual([]);
    expect(await stores.spend.monthSpend(project.id, new Date("2026-10-01T00:00:00.000Z"), "live")).toBe(0);
  });

  it("returns the last good cache when a refresh fails, and does not retry", async () => {
    const stores = createMemoryStores();
    const project = await seedProject(stores);
    const task = rankedKeywordsTask({ target: project.primaryDomain, market: DEFAULT_MARKET, limit: 50 });
    const payload = buildMockPayload("labs.ranked_keywords", task);
    let calls = 0;
    const fetchImpl = vi.fn(async () => {
      calls += 1;
      if (calls === 1) return new Response(JSON.stringify(payload), { status: 200 });
      throw new Error("socket hang up");
    });
    const base = { stores, client: liveClient(fetchImpl), budgetSource: "live" as const };
    const saved = await runRankedKeywords(
      { ...base, now },
      { projectId: project.id, target: project.primaryDomain, market: DEFAULT_MARKET, limit: 50, refresh: false },
    );
    const failed = await runRankedKeywords(
      { ...base, now: new Date("2026-11-20T00:00:00.000Z") },
      { projectId: project.id, target: project.primaryDomain, market: DEFAULT_MARKET, limit: 50, refresh: true },
    );
    expect(calls).toBe(2);
    expect(saved.rows.length).toBeGreaterThan(0);
    expect(failed.stale).toBe(true);
    expect(failed.error).toMatch(/socket hang up/);
    expect(failed.rows).toEqual(saved.rows);
    expect(failed.costUsd).toBe(0);
  });

  it("still serves a fresh cache when the project is already over budget", async () => {
    const stores = createMemoryStores();
    const project = await seedProject(stores, 1);
    const task = rankedKeywordsTask({ target: project.primaryDomain, market: DEFAULT_MARKET, limit: 50 });
    const payload = buildMockPayload("labs.ranked_keywords", task);
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify(payload), { status: 200 }));
    await runRankedKeywords(
      { stores, client: liveClient(fetchImpl), budgetSource: "live", now },
      { projectId: project.id, target: project.primaryDomain, market: DEFAULT_MARKET, limit: 50, refresh: false },
    );
    await stores.projects.update(project.id, { ...(await stores.projects.get(project.id))!, monthlyApiBudgetUsd: 0 });
    const hit = await runRankedKeywords(
      { stores, client: liveClient(fetchImpl), budgetSource: "live", now },
      { projectId: project.id, target: project.primaryDomain, market: DEFAULT_MARKET, limit: 50, refresh: false },
    );
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(hit.cacheHit).toBe(true);
    expect(hit.budgetBlocked).toBe(false);
  });
});

describe("project validation", () => {
  it("rejects a competitor that matches the primary domain", () => {
    expect(() =>
      validateProjectInput({
        name: "Hive",
        primaryDomain: "homeschoolhive.example",
        competitorDomainsRaw: "www.homeschoolhive.example",
        monthlyApiBudgetRaw: "40",
      }),
    ).toThrow(/same as the primary/);
  });

  it("accepts a domain property and a URL prefix, and rejects a bare host", () => {
    expect(validateProjectInput({
      name: "Riverbend",
      primaryDomain: "riverbend.example",
      competitorDomainsRaw: "tracked-rival.com",
      monthlyApiBudgetRaw: "",
      gscPropertyRaw: "sc-domain:WWW.Riverbend.example",
    }).gscProperty).toBe("sc-domain:riverbend.example");
    expect(validateProjectInput({
      name: "Riverbend",
      primaryDomain: "riverbend.example",
      competitorDomainsRaw: "tracked-rival.com",
      monthlyApiBudgetRaw: "",
      gscPropertyRaw: "https://riverbend.example/menu",
    }).gscProperty).toBe("https://riverbend.example/menu");
    expect(() => validateProjectInput({
      name: "Riverbend",
      primaryDomain: "riverbend.example",
      competitorDomainsRaw: "",
      monthlyApiBudgetRaw: "",
      gscPropertyRaw: "riverbend.example",
    })).toThrow(/Search Console property/);
  });

  it("defaults a blank monthly budget to $6 and keeps no cap explicit", () => {
    const base = {
      name: "Riverbend",
      primaryDomain: "riverbend.example",
      competitorDomainsRaw: "tracked-rival.com",
      seedKeywordsRaw: "seo agency",
      businessSummaryRaw: "Marketing agency selling local SEO and content for client websites.",
      marketRaw: "2840:en",
    };
    expect(DEFAULT_MONTHLY_API_BUDGET_USD).toBe(STANDARD_MONTHLY_BUDGET_USD);
    expect(validateProjectInput({ ...base, monthlyApiBudgetRaw: "" }).monthlyApiBudgetUsd).toBe(DEFAULT_MONTHLY_API_BUDGET_USD);
    expect(validateProjectInput({ ...base, monthlyApiBudgetRaw: "none" }).monthlyApiBudgetUsd).toBeNull();
    expect(validateProjectInput({ ...base, monthlyApiBudgetRaw: "", budgetUncapped: true }).monthlyApiBudgetUsd).toBeNull();
    expect(validateProjectInput({ ...base, monthlyApiBudgetRaw: "40.50" }).monthlyApiBudgetUsd).toBe(40.5);
    expect(() => validateProjectInput({ ...base, monthlyApiBudgetRaw: "unlimited" })).toThrow(/explicit option/);
  });
});
