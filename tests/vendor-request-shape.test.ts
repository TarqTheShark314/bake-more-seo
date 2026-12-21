import { describe, expect, it } from "vitest";
import { keepStoredPagespeed, type PagespeedLoad, type PagespeedReading } from "@/lib/audits/pagespeed";
import { DataForSeoClient, localFinderCoordinate } from "@/lib/dataforseo/client";
import { estimateStandardOrganic } from "@/lib/cost/estimates";
import { runQueuedRankBatch } from "@/lib/ranks/queue";
import { RANK_SERP_EXTRAS } from "@/lib/ranks/serp-flags";
import { createMemoryStores } from "@/lib/store/memory";

function liveClient(fetchImpl: typeof fetch) {
  return new DataForSeoClient({ config: { mode: "live" }, login: "login", password: "secret", fetchImpl });
}

function ok(body: unknown): Response {
  return new Response(JSON.stringify(body), { status: 200 });
}

describe("vendor request shape", () => {
  it("sends resolve_poisoned_results on a rank SERP and leaves async AI Overview off", async () => {
    const sent: { body: Record<string, unknown> | null } = { body: null };
    const client = liveClient(async (_url, init) => {
      sent.body = (JSON.parse(String(init?.body)) as Array<Record<string, unknown>>)[0] ?? null;
      return ok({ status_code: 20000, cost: 0.022, tasks: [{ status_code: 20000, cost: 0.022, result: [{ items: [] }] }] });
    });
    await client.serpOrganic(
      { keyword: "bake more pies", location_code: 2840, language_code: "en", device: "desktop", depth: 100 },
      undefined,
      1_000,
      true,
      RANK_SERP_EXTRAS.loadAsyncAiOverview,
      RANK_SERP_EXTRAS.resolvePoisonedResults,
    );
    expect(sent.body?.resolve_poisoned_results).toBe(true);
    expect(sent.body).not.toHaveProperty("load_async_ai_overview");
  });

  it("searches listings by title and asks local finder for a zoom, not a radius", async () => {
    const bodies: Array<Record<string, unknown>> = [];
    const client = liveClient(async (_url, init) => {
      bodies.push((JSON.parse(String(init?.body)) as Array<Record<string, unknown>>)[0] ?? {});
      return ok({ status_code: 20000, cost: 0, tasks: [{ status_code: 20000, cost: 0, result: [{ items: [] }] }] });
    });
    const place = {
      business_name: "Northside Ford",
      keyword: "ford dealer",
      address: "10 Main St",
      phone: "555-0100",
      latitude: 33.52,
      longitude: -86.8,
      language_code: "en",
      limit: 20,
    };
    await client.businessListings(place);
    await client.localFinder(place);
    expect(bodies[0]).toMatchObject({ title: "Northside Ford", location_coordinate: "33.52,-86.8,5" });
    expect(bodies[0]).not.toHaveProperty("description");
    expect(bodies[1]?.location_coordinate).toBe(localFinderCoordinate(33.52, -86.8));
    expect(String(bodies[1]?.location_coordinate)).toMatch(/,15z$/);
  });

  it("gets one standard-queue task by id and keeps a not-ready task at the posted charge", async () => {
    const stores = createMemoryStores();
    const project = await stores.projects.create({
      name: "Bake More Pies",
      primaryDomain: "bakemorepies.com",
      competitorDomains: [],
      monthlyApiBudgetUsd: 40,
      locationCode: 2840,
      languageCode: "en",
      seedKeywords: ["bake more pies"],
      businessSummary: "Agency.",
    });
    await stores.ranks.replaceKeywords(project.id, [
      { projectId: project.id, keyword: "bake more pies", locationCode: 2840, device: "desktop" },
    ]);
    const urls: string[] = [];
    const postedCost = estimateStandardOrganic(1, 100, RANK_SERP_EXTRAS);
    let gets = 0;
    const client = liveClient(async (input, init) => {
      const url = String(input);
      urls.push(url);
      if (url.endsWith("/task_post")) {
        const body = JSON.parse(String(init?.body)) as Array<Record<string, unknown>>;
        expect(body[0]?.resolve_poisoned_results).toBe(true);
        expect(body[0]).not.toHaveProperty("load_async_ai_overview");
        return ok({
          status_code: 20000,
          cost: postedCost,
          tasks: [{ id: "task-99", status_code: 20100, cost: postedCost }],
        });
      }
      gets += 1;
      expect(init?.method).toBe("GET");
      expect(url).toBe("https://api.dataforseo.com/v3/serp/google/organic/task_get/advanced/task-99");
      if (gets === 1) {
        return ok({ status_code: 20000, cost: 0, tasks: [{ id: "task-99", status_code: 40602, status_message: "Task In Queue." }] });
      }
      return ok({
        status_code: 20000,
        cost: 0,
        tasks: [
          {
            id: "task-99",
            status_code: 20000,
            cost: 0,
            result: [
              {
                items: [
                  {
                    type: "organic",
                    rank_group: 1,
                    domain: "bakemorepies.com",
                    url: "https://bakemorepies.com/",
                    checks: ["from_web"],
                  },
                ],
              },
            ],
          },
        ],
      });
    });
    const env = { DATAFORSEO_MODE: "live", DATAFORSEO_LOGIN: "login", DATAFORSEO_PASSWORD: "secret" };
    const now = new Date("2026-12-21T11:00:00.000Z");
    const posted = await runQueuedRankBatch({ projects: [project], stores, client, env, now, phase: "post" });
    expect(posted.projects[0]?.status).toBe("ran");
    const afterPost = await stores.spend.list(project.id, 10);
    expect(afterPost.some((row) => row.costState === "reserved")).toBe(false);
    const charged = afterPost.find((row) => row.paramsHash && row.costState === "measured");
    expect(charged?.costUsd).toBeCloseTo(postedCost, 6);
    expect(charged?.status).not.toBe("failed");

    const waiting = await runQueuedRankBatch({ projects: [project], stores, client, env, now, phase: "collect" });
    expect(waiting.projects[0]?.incomplete).toBe(true);
    const afterWait = await stores.spend.list(project.id, 10);
    const still = afterWait.find((row) => row.id === charged?.id);
    expect(still?.costUsd).toBeCloseTo(postedCost, 6);
    expect(still?.costState).toBe("measured");

    const ready = await runQueuedRankBatch({ projects: [project], stores, client, env, now, phase: "collect" });
    expect(ready.projects[0]?.incomplete).toBe(false);
    const checks = await stores.ranks.listChecks(project.id, 1);
    const results = await stores.ranks.listResults(project.id, checks[0]!.id);
    const top = results[0]?.serpTop?.[0];
    expect(top).toMatchObject({ fromWeb: true, domain: "bakemorepies.com" });
    const afterReady = (await stores.spend.list(project.id, 10)).find((row) => row.id === charged?.id);
    expect(afterReady?.costUsd).toBeCloseTo(postedCost, 6);
  });

  it("keeps results already collected when a later task_get throws", async () => {
    const stores = createMemoryStores();
    const project = await stores.projects.create({
      name: "Bake More Pies",
      primaryDomain: "bakemorepies.com",
      competitorDomains: [],
      monthlyApiBudgetUsd: 40,
      locationCode: 2840,
      languageCode: "en",
      seedKeywords: ["bake more pies"],
      businessSummary: "Agency.",
    });
    await stores.ranks.replaceKeywords(project.id, [
      { projectId: project.id, keyword: "bake more pies", locationCode: 2840, device: "desktop" },
      { projectId: project.id, keyword: "pecan pie", locationCode: 2840, device: "desktop" },
    ]);
    const env = { DATAFORSEO_MODE: "live", DATAFORSEO_LOGIN: "login", DATAFORSEO_PASSWORD: "secret" };
    const now = new Date("2026-12-21T11:00:00.000Z");
    const postedCost = estimateStandardOrganic(1, 100, RANK_SERP_EXTRAS);
    let pecanGets = 0;
    const gets: string[] = [];
    const client = liveClient(async (input, init) => {
      const url = String(input);
      if (url.endsWith("/task_post")) {
        const body = (JSON.parse(String(init?.body)) as Array<{ keyword?: string }>)[0];
        const id = body?.keyword === "pecan pie" ? "task-pecan" : "task-pies";
        return ok({ status_code: 20000, cost: postedCost, tasks: [{ id, status_code: 20100, cost: postedCost }] });
      }
      gets.push(url);
      const ready = (keyword: string) =>
        ok({
          status_code: 20000,
          cost: 0,
          tasks: [
            {
              id: url.split("/").pop(),
              status_code: 20000,
              cost: 0,
              result: [{ items: [{ type: "organic", rank_group: 1, domain: "bakemorepies.com", url: "https://bakemorepies.com/", keyword }] }],
            },
          ],
        });
      if (url.endsWith("/task-pecan")) {
        pecanGets += 1;
        if (pecanGets === 1) throw new Error("task_get failed");
        return ready("pecan pie");
      }
      return ready("bake more pies");
    });
    await runQueuedRankBatch({ projects: [project], stores, client, env, now, phase: "post" });
    await expect(runQueuedRankBatch({ projects: [project], stores, client, env, now, phase: "collect" })).rejects.toThrow("task_get failed");
    const check = (await stores.ranks.listChecks(project.id, 1))[0];
    const afterFailure = await stores.ranks.listResults(project.id, check!.id);
    expect(afterFailure.map((row) => row.keyword)).toEqual(["bake more pies"]);

    gets.length = 0;
    const again = await runQueuedRankBatch({ projects: [project], stores, client, env, now, phase: "collect" });
    expect(again.projects[0]?.incomplete).toBe(false);
    expect(gets).toEqual(["https://api.dataforseo.com/v3/serp/google/organic/task_get/advanced/task-pecan"]);
    const afterRetry = await stores.ranks.listResults(project.id, check!.id);
    expect(afterRetry.map((row) => row.keyword).sort()).toEqual(["bake more pies", "pecan pie"]);
  });

  it("keeps a stored PageSpeed reading when the next call is not ready", () => {
    const metric = { state: "unknown" as const, reason: "missing" };
    const reading = (source: PagespeedReading["source"]): PagespeedReading => ({
      source,
      lcp: metric,
      inp: metric,
      inpName: "INP",
      cls: metric,
    });
    const ready: PagespeedLoad = {
      state: "ready",
      reason: "ok",
      pageUrl: "https://example.com/",
      lab: reading("lab"),
      crux: reading("crux"),
    };
    const failed: PagespeedLoad = { state: "unknown", reason: "timeout" };
    expect(keepStoredPagespeed(failed, ready)).toBe(true);
    expect(keepStoredPagespeed(ready, ready)).toBe(false);
    expect(keepStoredPagespeed(failed, failed)).toBe(false);
  });
});
