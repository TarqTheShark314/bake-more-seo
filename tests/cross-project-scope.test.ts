import { describe, expect, it } from "vitest";
import { loadMonthlyReport } from "@/lib/reports/monthly";
import { loadProjectReport } from "@/lib/reports/load";
import { keywordGapCardOutcome, loadProjectKeywordGap } from "@/lib/research/keyword-gap";
import { createMemoryStores } from "@/lib/store/memory";
import type { CacheEntry, Stores } from "@/lib/store/types";
import { expectNoCrossProjectData, hiveDomain, seedCrossProjectLeak } from "./cross-project-scope";

describe("saved results stay on the project", () => {
  it("drops another client's traffic, keyword gap, and report rows", async () => {
    const stores = createMemoryStores();
    const { river } = await seedCrossProjectLeak(stores);
    await expectNoCrossProjectData(stores, river);
  });

  it("still drops the other project when a cache list returns both projects", async () => {
    const stores = createMemoryStores();
    const { river, hive } = await seedCrossProjectLeak(stores);
    const leaked = await stores.cache.list(hive.id, "labs.ranked_keywords", 20);
    const wrapped: Stores = {
      ...stores,
      cache: {
        ...stores.cache,
        list: async (projectId, endpoint, limit) => {
          const own = await stores.cache.list(projectId, endpoint, limit);
          if (projectId !== river.id) return own;
          return [...(leaked as CacheEntry[]), ...own];
        },
      },
    };
    const report = await loadProjectReport(wrapped, river, new Date("2026-11-09T19:00:00.000Z"), "live");
    const monthly = await loadMonthlyReport(wrapped, river, new Date("2026-11-09T19:00:00.000Z"));
    expect(JSON.stringify(report.cards)).not.toContain(hiveDomain);
    expect(JSON.stringify(report.cards)).not.toContain("homeschool curriculum");
    const lines = monthly.sections.flatMap((section) => section.lines).join(" ");
    expect(lines).toContain("grass fed beef");
    expect(lines).not.toContain("homeschool curriculum");
    const gap = await loadProjectKeywordGap(wrapped, river);
    expect(keywordGapCardOutcome(gap)?.meta.totalCount).toBe(2);
  });
});
