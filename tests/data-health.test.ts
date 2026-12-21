import { describe, expect, it } from "vitest";
import { DAY_MS } from "@/lib/cache/ttl";
import { loadProjectDataHealth, researchPlanSkips, trackingSkips } from "@/lib/projects/data-health";
import { weekStamp } from "@/lib/ranks/mock-serp";
import { createMemoryStores } from "@/lib/store/memory";

const now = new Date("2026-11-04T12:00:00.000Z");

describe("project data health", () => {
  it("lists ideas, gap, ranks, and AEO when the monthly plan would skip them", () => {
    expect(researchPlanSkips({ seedKeywords: [], competitorDomains: [], systemKey: null }).map((item) => item.step)).toEqual([
      "Keyword ideas and overview",
      "Keyword gap and overlap",
    ]);
    expect(
      researchPlanSkips({
        seedKeywords: ["seo agency"],
        businessSummary: "Marketing agency selling local SEO and content for client websites.",
        competitorDomains: ["homeschoolhive.example"],
        systemKey: null,
      }),
    ).toEqual([]);
    expect(
      researchPlanSkips({
        seedKeywords: ["seo agency"],
        businessSummary: "Marketing agency selling local SEO and content for client websites.",
        competitorDomains: ["rival.example"],
        systemKey: null,
      }).map((item) => item.step),
    ).toEqual(["Keyword gap and overlap"]);
    expect(trackingSkips({ now, rankKeywordCount: 0, rankFinishedAt: null, aeoActivePromptCount: 0, aeoFinishedAt: null }).map((item) => item.step)).toEqual([
      "Position tracking",
      "AEO",
    ]);
    const fresh = trackingSkips({
      now,
      rankKeywordCount: 2,
      rankFinishedAt: new Date(`${weekStamp(now)}T12:00:00.000Z`),
      aeoActivePromptCount: 1,
      aeoFinishedAt: null,
    });
    expect(fresh.map((item) => item.step)).toEqual(["Position tracking"]);
    expect(fresh[0]?.reason).toMatch(/this week's rank check/);
    expect(
      trackingSkips({
        now,
        rankKeywordCount: 2,
        rankFinishedAt: new Date(now.getTime() - 8 * DAY_MS),
        aeoActivePromptCount: 1,
        aeoFinishedAt: null,
      }),
    ).toEqual([]);
  });

  it("reads keyword and prompt counts from the project stores", async () => {
    const stores = createMemoryStores();
    const project = await stores.projects.create({
      name: "Riverbend",
      primaryDomain: "riverbend.example",
      competitorDomains: ["homeschoolhive.example"],
      monthlyApiBudgetUsd: 6,
      seedKeywords: ["seo agency"],
      businessSummary: "Marketing agency selling local SEO and content for client websites.",
    });
    const health = await loadProjectDataHealth(stores, project, now);
    expect(health.map((item) => item.step)).toEqual(["Position tracking", "AEO"]);
  });
});
