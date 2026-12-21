import { describe, expect, it, vi } from "vitest";
import { DataForSeoClient } from "@/lib/dataforseo/client";
import { buildMockPayload } from "@/lib/dataforseo/mock";
import { competitorsDomainTask } from "@/lib/dataforseo/tasks";
import { isNameSimilarDomain, selectSerpCompetitors } from "@/lib/research/competitors";
import { runCompetitorsDomain } from "@/lib/research/service";
import { DEFAULT_MARKET } from "@/lib/markets";
import { createMemoryStores } from "@/lib/store/memory";

describe("SERP competitor discovery", () => {
  it("does not treat a lookalike domain as a shared-ranking competitor", () => {
    expect(isNameSimilarDomain("riverbendcattlecompany.com", "riverbendranch.com")).toBe(true);
    expect(isNameSimilarDomain("riverbendcattlecompany.com", "grassfedcoop.example")).toBe(false);
    const selected = selectSerpCompetitors(
      "riverbendcattlecompany.com",
      [
        { domain: "riverbendranch.com", intersections: 40, avgPosition: 3, organicEtv: 100 },
        { domain: "grassfedcoop.example", intersections: 42, avgPosition: 8, organicEtv: 1200 },
        { domain: "riverbendcattlecompany.com", intersections: 100, avgPosition: 1, organicEtv: 50 },
        { domain: "saved.example", intersections: 5, avgPosition: 9, organicEtv: 10 },
        { domain: "none.example", intersections: 0, avgPosition: 20, organicEtv: 1 },
      ],
      ["saved.example"],
    );
    expect(selected.map((row) => row.domain)).toEqual(["grassfedcoop.example"]);
  });

  it("asks the competitors_domain endpoint for organic overlap and stays inside the budget", async () => {
    const task = competitorsDomainTask({
      target: "riverbendcattlecompany.com",
      market: DEFAULT_MARKET,
      limit: 10,
      excludeDomains: ["riverbendcattlecompany.com", "riverbendranch.com"],
    });
    expect(task).toMatchObject({
      target: "riverbendcattlecompany.com",
      item_types: ["organic"],
      exclude_top_domains: true,
      order_by: ["intersections,desc"],
      limit: 10,
    });
    const mock = buildMockPayload("labs.competitors_domain", task) as { tasks: Array<{ result: Array<{ items: Array<{ domain: string }> }> }> };
    const domains = mock.tasks[0]!.result[0]!.items.map((item) => item.domain);
    expect(domains).toContain("grassfedcoop.example");
    expect(domains).not.toContain("riverbendranch.com");
    expect(domains.every((domain) => !domain.includes("riverbend"))).toBe(true);

    const stores = createMemoryStores();
    const project = await stores.projects.create({
      name: "Riverbend",
      primaryDomain: "riverbendcattlecompany.com",
      competitorDomains: ["riverbendranch.com"],
      monthlyApiBudgetUsd: 0.001,
      locationCode: 2840,
      languageCode: "en",
      seedKeywords: ["grass fed beef"],
      businessSummary: "Cattle farm selling grass-fed beef.",
    });
    const fetchImpl = vi.fn();
    const blocked = await runCompetitorsDomain(
      {
        stores,
        client: new DataForSeoClient({ config: { mode: "live" }, login: "login", password: "secret", fetchImpl }),
        budgetSource: "live",
        now: new Date("2026-11-09T12:00:00.000Z"),
      },
      {
        projectId: project.id,
        target: project.primaryDomain,
        market: DEFAULT_MARKET,
        limit: 10,
        excludeDomains: project.competitorDomains,
        refresh: false,
      },
    );
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(blocked.budgetBlocked).toBe(true);
    expect(blocked.rows).toEqual([]);
  });
});
