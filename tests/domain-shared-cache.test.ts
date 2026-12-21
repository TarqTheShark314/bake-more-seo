import { describe, expect, it } from "vitest";
import { cacheKey } from "@/lib/cache/key";
import { loadDomainTarget } from "@/lib/research/domain";
import { loadPortfolio } from "@/lib/portfolio/load";
import { historyMetric } from "@/lib/portfolio/metrics";
import { createMemoryStores } from "@/lib/store/memory";
import type { Stores } from "@/lib/store/types";

async function project(stores: Stores, name: string) {
  return stores.projects.create({
    name,
    primaryDomain: "riverbend.example",
    competitorDomains: ["rival.example"],
    monthlyApiBudgetUsd: 6,
    seedKeywords: ["grass fed beef"],
    businessSummary: "Sells grass-fed beef boxes to households.",
  });
}

async function saveOverview(stores: Stores, projectId: string, organicCount: number, organicEtv: number, fetchedAt: string) {
  const params = { target: "riverbend.example", location_code: 2840, language_code: "en" };
  const { hash, canonical } = cacheKey("labs.domain_rank_overview", params);
  await stores.cache.upsert({
    projectId,
    endpoint: "labs.domain_rank_overview",
    paramsHash: hash,
    params: canonical,
    rawPayload: {},
    rows: [{ target: "riverbend.example", organicCount, organicEtv }],
    meta: { totalCount: 1, itemsCount: 1 },
    costUsd: 0.01,
    source: "live",
    fetchedAt: new Date(fetchedAt),
    expiresAt: new Date("2027-01-01T00:00:00.000Z"),
  });
}

describe("shared domain cache", () => {
  it("shows the newest snapshot for a domain on every project", async () => {
    const stores = createMemoryStores();
    const client = await project(stores, "Riverbend Cattle");
    const other = await project(stores, "Prospects");
    await saveOverview(stores, client.id, 2187, 3799, "2026-08-01T00:00:00.000Z");
    await saveOverview(stores, other.id, 7049, 5100, "2026-11-01T00:00:00.000Z");
    const now = new Date("2026-12-01T00:00:00.000Z");
    const onClient = await loadDomainTarget(stores, client.id, "riverbend.example", now);
    const onOther = await loadDomainTarget(stores, other.id, "riverbend.example", now);
    expect(onClient.overview?.rows[0]).toMatchObject({ organicCount: 7049, organicEtv: 5100 });
    expect(onOther.overview?.rows[0]).toMatchObject({ organicCount: 7049, organicEtv: 5100 });
    expect(onClient.overview?.snapshotNote).toBe("Shared live snapshot from 2026-11-01");
    expect(onOther.overview?.snapshotNote).toBe("This project's live snapshot from 2026-11-01");
    expect(onClient.overview?.dataSource).toBe("live");
  });

  it("uses the overview snapshot for the current keyword and traffic figures", () => {
    const metric = historyMetric(
      [
        { year: 2026, month: 9, organicEtv: 3727, organicCount: 2314 },
        { year: 2026, month: 10, organicEtv: 3727, organicCount: 2314 },
      ],
      { organicEtv: 3799, organicCount: 2187 } as never,
      "organicCount",
    );
    expect(metric.value).toBe(2187);
  });

  it("uses one target query per endpoint, not one query per project", async () => {
    async function callsFor(projectCount: number) {
      const stores = createMemoryStores();
      let byTarget = 0;
      let listed = 0;
      const cache = stores.cache;
      stores.cache = {
        ...cache,
        async list(...args) {
          listed += 1;
          return cache.list(...args);
        },
        async listByTarget(...args) {
          byTarget += 1;
          const rows = await cache.listByTarget(...args);
          expect(rows.every((row) => row.rawPayload && Object.keys(row.rawPayload as object).length === 0)).toBe(true);
          return rows;
        },
      };
      const created = [];
      for (let index = 0; index < projectCount; index += 1) created.push(await project(stores, `Client ${index}`));
      const newest = created[projectCount - 1];
      if (!newest) throw new Error("expected a project");
      await saveOverview(stores, newest.id, 10, 20, "2026-11-01T00:00:00.000Z");
      await loadDomainTarget(stores, created[0]!.id, "riverbend.example", new Date("2026-12-01T00:00:00.000Z"));
      return { byTarget, listed };
    }
    const one = await callsFor(1);
    const many = await callsFor(8);
    expect(one.byTarget).toBe(4);
    expect(many).toEqual(one);
    expect(many.listed).toBe(0);
  });

  it("loads portfolio research with one cache read for every client", async () => {
    const stores = createMemoryStores();
    let reads = 0;
    const cache = stores.cache;
    stores.cache = {
      ...cache,
      async listForProjects(...args) {
        reads += 1;
        return cache.listForProjects(...args);
      },
    };
    const created = [];
    for (let index = 0; index < 6; index += 1) created.push(await project(stores, `Client ${index}`));
    await loadPortfolio(stores, created);
    expect(reads).toBe(1);
  });
});
