import { expect } from "vitest";
import { cacheKey } from "@/lib/cache/key";
import { keywordGapCardOutcome, loadProjectKeywordGap } from "@/lib/research/keyword-gap";
import { loadSavedIntersection } from "@/lib/research/service";
import { loadTrafficLookup } from "@/lib/research/traffic";
import { loadMonthlyReport } from "@/lib/reports/monthly";
import { loadProjectReport } from "@/lib/reports/load";
import type { Project, Stores } from "@/lib/store/types";

export const riverDomain = "riverbendcattlecompany.com";
export const ranchDomain = "riverbendranch.com";
export const hiveDomain = "homeschoolhive.com";
const now = new Date("2026-11-09T19:00:00.000Z");

async function cache(
  stores: Stores,
  projectId: string,
  endpoint: "labs.bulk_traffic_estimation" | "labs.domain_intersection" | "labs.ranked_keywords",
  params: Record<string, unknown>,
  rows: unknown[],
) {
  const { hash, canonical } = cacheKey(endpoint, params);
  await stores.cache.upsert({
    projectId,
    endpoint,
    paramsHash: hash,
    params: canonical,
    rawPayload: {},
    rows,
    meta: { totalCount: rows.length, itemsCount: rows.length },
    costUsd: 0.01,
    source: "live",
    fetchedAt: now,
    expiresAt: new Date("2026-12-09T00:00:00.000Z"),
  });
}

function gapItem(domain: string, keyword: string) {
  return {
    list: "missing" as const,
    keyword,
    searchVolume: 100,
    keywordDifficulty: 10,
    intent: null,
    ourPosition: null,
    bestCompetitor: domain,
    bestCompetitorPosition: 3,
    competitors: [{ domain, position: 3, url: null }],
    score: 10,
  };
}

export async function seedCrossProjectLeak(stores: Stores): Promise<{ river: Project; hive: Project }> {
  const river = await stores.projects.create({
    name: "Riverbend",
    primaryDomain: riverDomain,
    competitorDomains: [ranchDomain],
    monthlyApiBudgetUsd: 10,
    locationCode: 2840,
    languageCode: "en",
    seedKeywords: ["grass fed beef"],
    businessSummary: "Cattle farm selling grass-fed beef.",
  });
  const hive = await stores.projects.create({
    name: "Homeschool Hive",
    primaryDomain: hiveDomain,
    competitorDomains: ["curriculum.example"],
    monthlyApiBudgetUsd: 10,
    locationCode: 2840,
    languageCode: "en",
    seedKeywords: ["homeschool curriculum"],
    businessSummary: "Homeschool curriculum sold to families.",
  });

  await cache(stores, river.id, "labs.bulk_traffic_estimation", {
    targets: [riverDomain, hiveDomain],
    location_code: 2840,
    language_code: "en",
    item_types: ["organic", "paid"],
  }, [
    { target: riverDomain, organicEtv: 10, organicCount: 2, paidEtv: 0, paidCount: 0 },
    { target: hiveDomain, organicEtv: 99, organicCount: 9, paidEtv: 0, paidCount: 0 },
  ]);
  await cache(stores, river.id, "labs.bulk_traffic_estimation", {
    targets: [riverDomain, ranchDomain],
    location_code: 2840,
    language_code: "en",
    item_types: ["organic", "paid"],
  }, [
    { target: riverDomain, organicEtv: 4, organicCount: 2, paidEtv: 0, paidCount: 0 },
    { target: ranchDomain, organicEtv: 3, organicCount: 1, paidEtv: 0, paidCount: 0 },
  ]);
  await cache(stores, hive.id, "labs.bulk_traffic_estimation", {
    targets: [hiveDomain],
    location_code: 2840,
    language_code: "en",
    item_types: ["organic", "paid"],
  }, [{ target: hiveDomain, organicEtv: 80, organicCount: 8, paidEtv: 0, paidCount: 0 }]);

  const foreignGapRows = Array.from({ length: 567 }, (_, index) => ({ keyword: `hive keyword ${index}` }));
  await cache(stores, river.id, "labs.domain_intersection", {
    target1: hiveDomain,
    target2: riverDomain,
    intersections: false,
    limit: 1000,
    location_code: 2840,
    language_code: "en",
  }, foreignGapRows);
  await cache(stores, river.id, "labs.domain_intersection", {
    intersections: false,
    limit: 50,
  }, [{ keyword: "untargeted hive gap" }]);
  await cache(stores, hive.id, "labs.ranked_keywords", {
    target: hiveDomain,
    location_code: 2840,
    language_code: "en",
    limit: 50,
  }, [{ keyword: "homeschool curriculum", position: 2 }]);
  await cache(stores, river.id, "labs.ranked_keywords", {
    target: riverDomain,
    location_code: 2840,
    language_code: "en",
    limit: 50,
  }, [{ keyword: "grass fed beef", position: 4 }]);

  await stores.keywordGaps.insertRun({
    projectId: river.id,
    competitors: [hiveDomain],
    locationCode: 2840,
    languageCode: "en",
    limit: 50,
    createdAt: new Date("2026-11-08T00:00:00.000Z"),
    items: [gapItem(hiveDomain, "homeschool curriculum")],
  });
  await stores.keywordGaps.insertRun({
    projectId: river.id,
    competitors: [ranchDomain],
    locationCode: 2840,
    languageCode: "en",
    limit: 50,
    createdAt: new Date("2026-11-01T00:00:00.000Z"),
    items: [gapItem(ranchDomain, "grass fed beef"), gapItem(ranchDomain, "dry aged beef")],
  });
  await stores.keywordGaps.insertRun({
    projectId: hive.id,
    competitors: ["curriculum.example"],
    locationCode: 2840,
    languageCode: "en",
    limit: 50,
    createdAt: new Date("2026-11-08T00:00:00.000Z"),
    items: [gapItem("curriculum.example", "homeschool curriculum")],
  });

  return { river, hive };
}

export async function expectNoCrossProjectData(stores: Stores, river: Project) {
  const scope = {
    primaryDomain: river.primaryDomain,
    competitorDomains: river.competitorDomains,
    locationCode: river.locationCode,
    languageCode: river.languageCode,
  };
  const [traffic, gap, report, monthly, intersection] = await Promise.all([
    loadTrafficLookup(stores, river.id, scope, now),
    loadProjectKeywordGap(stores, river),
    loadProjectReport(stores, river, now, "live"),
    loadMonthlyReport(stores, river, now),
    loadSavedIntersection(stores, river.id, false, now),
  ]);

  const trafficTargets = [...(traffic.current?.rows ?? []), ...(traffic.legacy?.rows ?? [])].map((row) => row.target);
  expectTargets(trafficTargets);
  expect(traffic.legacyNote ?? "").not.toContain(hiveDomain);

  const gapKeywords = keywordGapCardOutcome(gap)?.rows.map((row) => row.keyword) ?? [];
  expect(gapKeywords).toEqual(["grass fed beef", "dry aged beef"]);
  expect(gap.legacy).toBeNull();
  expect(JSON.stringify(gap)).not.toContain(hiveDomain);

  const gapCard = report.cards.find((card) => card.label === "Keyword gap");
  const reportGap = (gapCard?.outcome?.rows ?? []) as Array<{ keyword: string }>;
  expect(reportGap.map((row) => row.keyword)).toEqual(gapKeywords);
  expect(gapCard?.outcome?.meta.totalCount).toBe(2);
  const trafficCard = report.cards.find((card) => card.label === "Traffic");
  expect((trafficCard?.outcome?.rows as Array<{ target: string }>).map((row) => row.target)).toEqual([riverDomain, ranchDomain]);
  expect(JSON.stringify(report.cards)).not.toContain(hiveDomain);
  expect(JSON.stringify(report.cards)).not.toContain("homeschool curriculum");
  expect(JSON.stringify(report.cards)).not.toContain("untargeted hive gap");

  expect(intersection).toBeNull();
  const monthlyText = monthly.sections.flatMap((section) => section.lines).join(" ");
  expect(monthlyText).toContain("grass fed beef");
  expect(monthlyText).not.toContain(hiveDomain);
  expect(monthlyText).not.toContain("homeschool curriculum");
}

function expectTargets(targets: string[]) {
  if (targets.some((target) => target === hiveDomain)) {
    throw new Error(`Cross-project domain leaked into traffic: ${targets.join(", ")}`);
  }
}
