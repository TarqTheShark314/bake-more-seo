import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { BrandMentions } from "@/components/brand-mentions";
import { DataForSeoClient } from "@/lib/dataforseo/client";
import { brandQuery, runBrandMentions } from "@/lib/mentions/run";
import { createMemoryStores } from "@/lib/store/memory";

describe("brand mentions", () => {
  it("refuses the domain as the brand and stores a zero result without a network call", async () => {
    expect(() => brandQuery("dealer.example", "dealer.example")).toThrow(/not the domain/);
    const stores = createMemoryStores();
    const project = await stores.projects.create({
      name: "Quiet Motors",
      primaryDomain: "quietmotors.example",
      competitorDomains: ["otherranch.com"],
      monthlyApiBudgetUsd: 6,
      seedKeywords: ["used trucks"],
      businessSummary: "Sells new and used vehicles to local households.",
    });
    const fetchImpl = vi.fn(async () => {
      throw new Error("mentions must not call the network");
    });
    const client = new DataForSeoClient({ config: { mode: "mock", reason: "explicit" }, fetchImpl });
    const quiet = await runBrandMentions(
      { stores, client, budgetSource: "mock", now: new Date("2026-11-23T00:00:00.000Z") },
      { projectId: project.id, domain: project.primaryDomain, keyword: "Quiet Motors", refresh: false },
    );
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(quiet.rows).toEqual([]);
    expect(quiet.error).toBeNull();
    expect(quiet.budgetBlocked).toBe(false);

    const named = await runBrandMentions(
      { stores, client, budgetSource: "mock", now: new Date("2026-11-23T00:00:00.000Z") },
      { projectId: project.id, domain: project.primaryDomain, keyword: "Riverbend Cattle", refresh: false },
    );
    expect(named.rows).toHaveLength(2);
    expect(named.rows.some((row) => row.publishedAt === null)).toBe(true);

    const tight = await stores.projects.create({
      name: "Tight",
      primaryDomain: "tight.example",
      competitorDomains: ["otherranch.com"],
      monthlyApiBudgetUsd: 0.01,
      seedKeywords: ["widgets"],
      businessSummary: "Sells widgets to local households.",
    });
    const blocked = await runBrandMentions(
      { stores, client, budgetSource: "mock", now: new Date("2026-11-23T00:00:00.000Z") },
      { projectId: tight.id, domain: tight.primaryDomain, keyword: "Tight Brand", refresh: false },
    );
    expect(blocked.budgetBlocked).toBe(true);
    expect(blocked.rows).toEqual([]);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("renders a dash before any check and zero after an empty check", () => {
    const empty = renderToStaticMarkup(
      createElement(BrandMentions, {
        projectId: "00000000-0000-4000-8000-000000000001",
        domain: "dealer.example",
        defaultBrand: "dealer.example",
        brandIsDomain: true,
        mentions: [],
        count: null,
        history: [],
        error: null,
      }),
    );
    expect(empty).toContain(">—<");
    expect(empty).toContain("not taken from");
    expect(empty).not.toContain(">0<");

    const zero = renderToStaticMarkup(
      createElement(BrandMentions, {
        projectId: "00000000-0000-4000-8000-000000000001",
        domain: "quietmotors.example",
        defaultBrand: "Quiet Motors",
        brandIsDomain: false,
        mentions: [],
        count: 0,
        history: [{ keyword: "Quiet Motors", fetchedAt: "2026-11-23T00:00:00.000Z", count: 0 }],
        error: null,
      }),
    );
    expect(zero).toContain(">0<");
    expect(zero).toContain("0 mentions");
  });
});
