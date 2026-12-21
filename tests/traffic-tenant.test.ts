import { describe, expect, it, vi } from "vitest";
import { cacheKey } from "@/lib/cache/key";
import { DataForSeoClient } from "@/lib/dataforseo/client";
import { DEFAULT_MARKET } from "@/lib/markets";
import { echoedTaskConflicts } from "@/lib/research/tenant";
import { loadTrafficLookup } from "@/lib/research/traffic";
import { refreshProjectResearch } from "@/lib/schedule/refresh";
import { runBulkTraffic } from "@/lib/research/service";
import { createMemoryStores } from "@/lib/store/memory";
import type { CacheEntry, Stores } from "@/lib/store/types";

const now = new Date("2026-11-09T17:00:00.000Z");
const river = "riverbendcattlecompany.com";
const hive = "homeschoolhive.com";

async function clients(stores: Stores) {
  const riverbend = await stores.projects.create({
    name: "Riverbend",
    primaryDomain: river,
    competitorDomains: ["riverbendranch.com", hive],
    monthlyApiBudgetUsd: 40,
    locationCode: 2840,
    languageCode: "en",
    seedKeywords: ["grass fed beef"],
    businessSummary: "Cattle farm selling grass-fed beef.",
  });
  const homeschool = await stores.projects.create({
    name: "Homeschool Hive",
    primaryDomain: hive,
    competitorDomains: ["otherschool.com"],
    monthlyApiBudgetUsd: 40,
    locationCode: 2840,
    languageCode: "en",
    seedKeywords: ["homeschool curriculum"],
    businessSummary: "Homeschool curriculum sold to families.",
  });
  return { riverbend, homeschool };
}

async function trafficRow(stores: Stores, projectId: string, targets: string[], fetchedAt: string) {
  const params = { targets, location_code: 2840, language_code: "en", item_types: ["organic", "paid"] };
  const { hash, canonical } = cacheKey("labs.bulk_traffic_estimation", params);
  await stores.cache.upsert({
    projectId,
    endpoint: "labs.bulk_traffic_estimation",
    paramsHash: hash,
    params: canonical,
    rawPayload: {},
    rows: targets.map((target) => ({ target, organicEtv: 10, organicCount: 4, paidEtv: 0, paidCount: 0 })),
    meta: { totalCount: targets.length, itemsCount: targets.length },
    costUsd: 0.01,
    source: "live",
    fetchedAt: new Date(fetchedAt),
    expiresAt: new Date("2026-11-30T00:00:00.000Z"),
  });
}

describe("traffic tenant isolation", () => {
  it("does not show another client's primary domain in Riverbend's saved comparison", async () => {
    const stores = createMemoryStores();
    const { riverbend, homeschool } = await clients(stores);
    await trafficRow(stores, homeschool.id, [hive, river], "2026-11-09T12:00:00.000Z");
    await trafficRow(stores, riverbend.id, [river, hive], "2026-11-08T12:00:00.000Z");
    await trafficRow(stores, riverbend.id, [river, "riverbendranch.com"], "2026-11-01T12:00:00.000Z");

    const lookup = await loadTrafficLookup(
      stores,
      riverbend.id,
      { primaryDomain: river, competitorDomains: ["riverbendranch.com", hive], locationCode: 2840, languageCode: "en" },
      now,
    );
    const shown = [...(lookup.current?.rows ?? []), ...(lookup.legacy?.rows ?? [])].map((row) => row.target);
    expect(shown).toContain(river);
    expect(shown).toContain("riverbendranch.com");
    expect(shown).not.toContain(hive);
    expect(`${lookup.legacyNote ?? ""} ${lookup.current?.rows.map((row) => row.target).join(" ")}`).not.toContain(hive);
  });

  it("drops a cache list that returns another project's row", async () => {
    const stores = createMemoryStores();
    const { riverbend, homeschool } = await clients(stores);
    await trafficRow(stores, homeschool.id, [hive], "2026-11-09T12:00:00.000Z");
    const leaked = await stores.cache.list(homeschool.id, "labs.bulk_traffic_estimation", 10);
    const wrapped: Stores = {
      ...stores,
      projects: stores.projects,
      cache: {
        ...stores.cache,
        list: async (projectId, endpoint, limit) => {
          const own = await stores.cache.list(projectId, endpoint, limit);
          if (projectId !== riverbend.id) return own;
          return [...leaked, ...own] as CacheEntry[];
        },
      },
    };
    const lookup = await loadTrafficLookup(
      wrapped,
      riverbend.id,
      { primaryDomain: river, competitorDomains: ["riverbendranch.com"], locationCode: 2840, languageCode: "en" },
      now,
    );
    expect(lookup.current).toBeNull();
    expect(lookup.legacy).toBeNull();
  });

  it("does not store a payload echoed for another domain, and does not schedule that domain", async () => {
    expect(
      echoedTaskConflicts(
        { targets: [river, "riverbendranch.com"], location_code: 2840 },
        { tasks: [{ data: { targets: [hive] } }] },
      ),
    ).toBe(true);
    expect(echoedTaskConflicts({ targets: [river] }, { tasks: [{ status_code: 20000 }] })).toBe(false);

    const stores = createMemoryStores();
    const { riverbend } = await clients(stores);
    const fetchImpl = vi.fn(async () => {
      return new Response(
        JSON.stringify({
          status_code: 20000,
          status_message: "Ok.",
          cost: 0.01,
          tasks: [
            {
              status_code: 20000,
              cost: 0.01,
              data: { targets: [hive] },
              result: [{ items: [{ target: hive, metrics: { organic: { etv: 9, count: 3 }, paid: { etv: 0, count: 0 } } }] }],
            },
          ],
        }),
        { status: 200 },
      );
    });
    const client = new DataForSeoClient({ config: { mode: "live" }, login: "login", password: "secret", fetchImpl });
    const outcome = await runBulkTraffic(
      { stores, client, budgetSource: "live", now },
      { projectId: riverbend.id, targets: [river], market: DEFAULT_MARKET, refresh: false },
    );
    expect(outcome.error).toMatch(/different domain/);
    expect(await stores.cache.list(riverbend.id, "labs.bulk_traffic_estimation", 10)).toEqual([]);
    expect(outcome.rows).toEqual([]);

    const refresh = await refreshProjectResearch(
      { stores, client: new DataForSeoClient({ config: { mode: "mock", reason: "explicit" } }), budgetSource: "mock", now },
      riverbend,
      { now },
    );
    const scheduled = await stores.cache.list(riverbend.id, "labs.bulk_traffic_estimation", 20);
    const targets = scheduled.flatMap((entry) => (Array.isArray((entry.params as { targets?: unknown }).targets) ? ((entry.params as { targets: string[] }).targets) : []));
    expect(targets).not.toContain(hive);
    expect(refresh.errors).toBe(0);
  });
});
