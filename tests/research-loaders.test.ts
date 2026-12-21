import { describe, expect, it } from "vitest";
import { cacheKey } from "@/lib/cache/key";
import type { EndpointId } from "@/lib/cache/ttl";
import { LABS_PAGE_LIMIT } from "@/lib/schedule/profile";
import { loadLatest, loadSavedIntersection } from "@/lib/research/service";
import { createMemoryStores } from "@/lib/store/memory";
import type { Stores } from "@/lib/store/types";

const now = new Date("2026-11-02T12:00:00.000Z");
const expiresAt = new Date("2026-12-01T00:00:00.000Z");

async function seedProject(stores: Stores) {
  return stores.projects.create({
    name: "Riverbend",
    primaryDomain: "riverbend.example",
    competitorDomains: ["alpha.example", "beta.example"],
    monthlyApiBudgetUsd: 25,
  });
}

async function save(
  stores: Stores,
  projectId: string,
  endpoint: EndpointId,
  params: Record<string, unknown>,
  keyword: string,
  fetchedAt: string,
) {
  const { hash, canonical } = cacheKey(endpoint, params);
  await stores.cache.upsert({
    projectId,
    endpoint,
    paramsHash: hash,
    params: canonical,
    rawPayload: {},
    rows: [{ keyword }],
    meta: { totalCount: 1, itemsCount: 1 },
    costUsd: 0,
    source: "mock",
    fetchedAt: new Date(fetchedAt),
    expiresAt,
  });
}

describe("loadLatest", () => {
  it("keeps the last interactive ranked query when a later scheduled page is newer", async () => {
    const stores = createMemoryStores();
    const project = await seedProject(stores);
    await save(
      stores,
      project.id,
      "labs.ranked_keywords",
      { target: project.primaryDomain, location_code: 2840, language_code: "en", limit: 50 },
      "interactive-ranked",
      "2026-10-01T00:00:00.000Z",
    );
    await save(
      stores,
      project.id,
      "labs.ranked_keywords",
      { target: project.primaryDomain, location_code: 2840, language_code: "en", limit: LABS_PAGE_LIMIT, offset: 19000 },
      "scheduled-deep-page",
      "2026-11-01T00:00:00.000Z",
    );

    const outcome = await loadLatest<{ keyword: string }>(stores, project.id, "labs.ranked_keywords", now);
    expect(outcome?.rows.map((row) => row.keyword)).toEqual(["interactive-ranked"]);
    expect(outcome?.params).toMatchObject({ limit: 50 });
    expect(outcome?.params).not.toMatchObject({ offset: 19000 });
  });

  it("opens scheduled ranked keywords on the first page when nobody has run the form", async () => {
    const stores = createMemoryStores();
    const project = await seedProject(stores);
    await save(
      stores,
      project.id,
      "labs.ranked_keywords",
      { target: project.primaryDomain, limit: LABS_PAGE_LIMIT, offset: 0 },
      "ranked-page-1",
      "2026-11-01T00:00:00.000Z",
    );
    await save(
      stores,
      project.id,
      "labs.ranked_keywords",
      { target: project.primaryDomain, limit: LABS_PAGE_LIMIT, offset: 19000 },
      "ranked-page-20",
      "2026-11-01T00:20:00.000Z",
    );

    const outcome = await loadLatest<{ keyword: string }>(stores, project.id, "labs.ranked_keywords", now);
    expect(outcome?.rows.map((row) => row.keyword)).toEqual(["ranked-page-1"]);
    expect(outcome?.params).toMatchObject({ offset: 0 });
  });

  it("does not surface a deep scheduled page when the first page is missing", async () => {
    const stores = createMemoryStores();
    const project = await seedProject(stores);
    await save(
      stores,
      project.id,
      "labs.ranked_keywords",
      { target: project.primaryDomain, limit: LABS_PAGE_LIMIT, offset: 19000 },
      "ranked-page-20",
      "2026-11-01T00:20:00.000Z",
    );

    expect(await loadLatest(stores, project.id, "labs.ranked_keywords", now)).toBeNull();
  });

  it("keeps the latest traffic estimate and ignores a newer row that is a deep page", async () => {
    const stores = createMemoryStores();
    const project = await seedProject(stores);
    await save(
      stores,
      project.id,
      "labs.bulk_traffic_estimation",
      { targets: [project.primaryDomain, "alpha.example"], location_code: 2840, language_code: "en" },
      "interactive-traffic",
      "2026-10-15T00:00:00.000Z",
    );
    await save(
      stores,
      project.id,
      "labs.bulk_traffic_estimation",
      { targets: [project.primaryDomain], location_code: 2840, language_code: "en", limit: LABS_PAGE_LIMIT, offset: 19000 },
      "scheduled-traffic-page",
      "2026-11-01T00:00:00.000Z",
    );

    const outcome = await loadLatest<{ keyword: string }>(stores, project.id, "labs.bulk_traffic_estimation", now);
    expect(outcome?.rows.map((row) => row.keyword)).toEqual(["interactive-traffic"]);
  });

  it("keeps the newer interactive query when the form was run twice", async () => {
    const stores = createMemoryStores();
    const project = await seedProject(stores);
    await save(
      stores,
      project.id,
      "labs.ranked_keywords",
      { target: project.primaryDomain, limit: 50 },
      "older-interactive",
      "2026-10-01T00:00:00.000Z",
    );
    await save(
      stores,
      project.id,
      "labs.ranked_keywords",
      { target: project.primaryDomain, limit: 100 },
      "newer-interactive",
      "2026-10-02T00:00:00.000Z",
    );

    const outcome = await loadLatest<{ keyword: string }>(stores, project.id, "labs.ranked_keywords", now);
    expect(outcome?.rows.map((row) => row.keyword)).toEqual(["newer-interactive"]);
  });

  it("ignores a newer ranked row for the domain the project had before a rename", async () => {
    const stores = createMemoryStores();
    const project = await seedProject(stores);
    await save(
      stores,
      project.id,
      "labs.ranked_keywords",
      { target: project.primaryDomain, limit: 50 },
      "current-domain",
      "2026-10-01T00:00:00.000Z",
    );
    await save(
      stores,
      project.id,
      "labs.ranked_keywords",
      { target: "riverbendcatte.example", limit: 80 },
      "typo-domain",
      "2026-11-01T00:00:00.000Z",
    );

    const outcome = await loadLatest<{ keyword: string }>(stores, project.id, "labs.ranked_keywords", now);
    expect(outcome?.rows.map((row) => row.keyword)).toEqual(["current-domain"]);
    expect(outcome?.params).toMatchObject({ target: "riverbend.example" });
  });

  it("returns no ranked keywords when every saved row targets the old domain", async () => {
    const stores = createMemoryStores();
    const project = await seedProject(stores);
    await save(
      stores,
      project.id,
      "labs.ranked_keywords",
      { target: "riverbendcatte.example", limit: 50 },
      "typo-domain",
      "2026-11-01T00:00:00.000Z",
    );
    await stores.projects.update(project.id, {
      name: project.name,
      primaryDomain: "riverbendcattlecompany.example",
      competitorDomains: project.competitorDomains,
      monthlyApiBudgetUsd: project.monthlyApiBudgetUsd,
    });

    expect(await loadLatest(stores, project.id, "labs.ranked_keywords", now)).toBeNull();
  });

  it("keeps a keyword lookup after a domain rename because that query has no target domain", async () => {
    const stores = createMemoryStores();
    const project = await seedProject(stores);
    await save(
      stores,
      project.id,
      "labs.keyword_overview",
      { keywords: ["grass fed beef"], location_code: 2840, language_code: "en" },
      "overview",
      "2026-10-01T00:00:00.000Z",
    );
    await stores.projects.update(project.id, {
      name: project.name,
      primaryDomain: "riverbendcattlecompany.example",
      competitorDomains: project.competitorDomains,
      monthlyApiBudgetUsd: project.monthlyApiBudgetUsd,
    });

    const outcome = await loadLatest<{ keyword: string }>(stores, project.id, "labs.keyword_overview", now);
    expect(outcome?.rows.map((row) => row.keyword)).toEqual(["overview"]);
  });

  it("ignores a newer traffic row that still names the old primary domain", async () => {
    const stores = createMemoryStores();
    const project = await seedProject(stores);
    await save(
      stores,
      project.id,
      "labs.bulk_traffic_estimation",
      { targets: [project.primaryDomain, "alpha.example"], location_code: 2840, language_code: "en" },
      "current-traffic",
      "2026-10-01T00:00:00.000Z",
    );
    await save(
      stores,
      project.id,
      "labs.bulk_traffic_estimation",
      { targets: ["riverbendcatte.example", "alpha.example"], location_code: 2840, language_code: "en" },
      "typo-traffic",
      "2026-11-01T00:00:00.000Z",
    );

    const outcome = await loadLatest<{ keyword: string }>(stores, project.id, "labs.bulk_traffic_estimation", now);
    expect(outcome?.rows.map((row) => row.keyword)).toEqual(["current-traffic"]);
  });
});

describe("loadSavedIntersection", () => {
  it("prefers the last interactive gap over a newer scheduled page for another competitor", async () => {
    const stores = createMemoryStores();
    const project = await seedProject(stores);
    await save(
      stores,
      project.id,
      "labs.domain_intersection",
      {
        target1: "beta.example",
        target2: project.primaryDomain,
        intersections: false,
        limit: 50,
        location_code: 2840,
        language_code: "en",
      },
      "interactive-gap",
      "2026-10-01T00:00:00.000Z",
    );

    for (let page = 0; page < 8; page += 1) {
      for (const competitor of project.competitorDomains) {
        await save(
          stores,
          project.id,
          "labs.domain_intersection",
          {
            target1: project.primaryDomain,
            target2: competitor,
            intersections: true,
            limit: LABS_PAGE_LIMIT,
            offset: page * LABS_PAGE_LIMIT,
          },
          `overlap-${competitor}-${page}`,
          `2026-11-01T00:${String(page).padStart(2, "0")}:00.000Z`,
        );
        await save(
          stores,
          project.id,
          "labs.domain_intersection",
          {
            target1: competitor,
            target2: project.primaryDomain,
            intersections: false,
            limit: LABS_PAGE_LIMIT,
            offset: page * LABS_PAGE_LIMIT,
          },
          `gap-${competitor}-${page}`,
          `2026-11-01T01:${String(page).padStart(2, "0")}:00.000Z`,
        );
      }
    }

    const gap = await loadSavedIntersection<{ keyword: string }>(stores, project.id, false, now);
    expect(gap?.rows.map((row) => row.keyword)).toEqual(["interactive-gap"]);
    expect(gap?.params).toMatchObject({ target1: "beta.example", target2: "riverbend.example", intersections: false, limit: 50 });
  });

  it("uses the first competitor's first page when only the scheduled snapshot exists", async () => {
    const stores = createMemoryStores();
    const project = await seedProject(stores);

    for (let page = 0; page < 8; page += 1) {
      for (const competitor of project.competitorDomains) {
        const minute = String(page).padStart(2, "0");
        await save(
          stores,
          project.id,
          "labs.domain_intersection",
          {
            target1: project.primaryDomain,
            target2: competitor,
            intersections: true,
            limit: LABS_PAGE_LIMIT,
            offset: page * LABS_PAGE_LIMIT,
          },
          `overlap-${competitor}-${page}`,
          `2026-11-01T00:${minute}:00.000Z`,
        );
        await save(
          stores,
          project.id,
          "labs.domain_intersection",
          {
            target1: competitor,
            target2: project.primaryDomain,
            intersections: false,
            limit: LABS_PAGE_LIMIT,
            offset: page * LABS_PAGE_LIMIT,
          },
          `gap-${competitor}-${page}`,
          `2026-11-01T01:${minute}:00.000Z`,
        );
      }
    }

    const overlap = await loadSavedIntersection<{ keyword: string }>(stores, project.id, true, now);
    const gap = await loadSavedIntersection<{ keyword: string }>(stores, project.id, false, now);

    expect(overlap?.rows.map((row) => row.keyword)).toEqual(["overlap-alpha.example-0"]);
    expect(overlap?.params).toMatchObject({
      target1: "riverbend.example",
      target2: "alpha.example",
      intersections: true,
      offset: 0,
    });
    expect(gap?.rows.map((row) => row.keyword)).toEqual(["gap-alpha.example-0"]);
    expect(gap?.params).toMatchObject({
      target1: "alpha.example",
      target2: "riverbend.example",
      intersections: false,
      offset: 0,
    });
  });

  it("does not show a reversed scheduled gap under the gap panel", async () => {
    const stores = createMemoryStores();
    const project = await seedProject(stores);
    await save(
      stores,
      project.id,
      "labs.domain_intersection",
      {
        target1: project.primaryDomain,
        target2: "alpha.example",
        intersections: false,
        limit: LABS_PAGE_LIMIT,
        offset: 0,
      },
      "reversed-gap",
      "2026-11-01T00:00:00.000Z",
    );

    expect(await loadSavedIntersection(stores, project.id, false, now)).toBeNull();
  });

  it("uses the newer interactive gap when two competitors were compared", async () => {
    const stores = createMemoryStores();
    const project = await seedProject(stores);
    await save(
      stores,
      project.id,
      "labs.domain_intersection",
      { target1: "alpha.example", target2: project.primaryDomain, intersections: false, limit: 50 },
      "older-gap",
      "2026-10-01T00:00:00.000Z",
    );
    await save(
      stores,
      project.id,
      "labs.domain_intersection",
      { target1: "beta.example", target2: project.primaryDomain, intersections: false, limit: 80 },
      "newer-gap",
      "2026-10-02T00:00:00.000Z",
    );

    const gap = await loadSavedIntersection<{ keyword: string }>(stores, project.id, false, now);
    expect(gap?.rows.map((row) => row.keyword)).toEqual(["newer-gap"]);
    expect(gap?.params).toMatchObject({ target1: "beta.example", limit: 80 });
  });

  it("ignores a newer gap for the primary domain before a rename and for a removed competitor", async () => {
    const stores = createMemoryStores();
    const project = await seedProject(stores);
    await save(
      stores,
      project.id,
      "labs.domain_intersection",
      { target1: "alpha.example", target2: project.primaryDomain, intersections: false, limit: 50 },
      "current-gap",
      "2026-10-01T00:00:00.000Z",
    );
    await save(
      stores,
      project.id,
      "labs.domain_intersection",
      { target1: "alpha.example", target2: "riverbendcatte.example", intersections: false, limit: 50 },
      "typo-gap",
      "2026-11-01T00:00:00.000Z",
    );
    await save(
      stores,
      project.id,
      "labs.domain_intersection",
      { target1: "removed.example", target2: project.primaryDomain, intersections: false, limit: 50 },
      "removed-competitor",
      "2026-11-02T00:00:00.000Z",
    );

    const gap = await loadSavedIntersection<{ keyword: string }>(stores, project.id, false, now);
    expect(gap?.rows.map((row) => row.keyword)).toEqual(["current-gap"]);
    expect(gap?.params).toMatchObject({ target1: "alpha.example", target2: "riverbend.example" });
  });

  it("hides a mock snapshot while DataForSEO is live", async () => {
    const stores = createMemoryStores();
    const project = await seedProject(stores);
    await save(
      stores,
      project.id,
      "labs.keyword_ideas",
      { keywords: ["local service"], location_code: 2840, language_code: "en", limit: 50 },
      "simulated idea",
      "2026-11-01T00:00:00.000Z",
    );
    const previous = process.env.DATAFORSEO_MODE;
    process.env.DATAFORSEO_MODE = "live";
    process.env.DATAFORSEO_LOGIN = "login";
    process.env.DATAFORSEO_PASSWORD = "password";
    try {
      expect(await loadLatest(stores, project.id, "labs.keyword_ideas", now)).toBeNull();
    } finally {
      if (previous === undefined) delete process.env.DATAFORSEO_MODE;
      else process.env.DATAFORSEO_MODE = previous;
      delete process.env.DATAFORSEO_LOGIN;
      delete process.env.DATAFORSEO_PASSWORD;
    }
  });
});
