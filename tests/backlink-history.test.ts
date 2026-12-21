import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { BacklinkHistory } from "@/components/backlink-history";
import { disavowFile, reviewRows } from "@/lib/backlinks/disavow";
import { runBacklinkHistory } from "@/lib/backlinks/history";
import { DataForSeoClient } from "@/lib/dataforseo/client";
import { createMemoryStores } from "@/lib/store/memory";

describe("backlink history", () => {
  it("stores new and lost months, a toxic score, and a competitor gap without a network call", async () => {
    const stores = createMemoryStores();
    const project = await stores.projects.create({
      name: "Riverbend",
      primaryDomain: "riverbend.example",
      competitorDomains: ["homeschoolhive.example"],
      monthlyApiBudgetUsd: 6,
      seedKeywords: ["grass fed beef"],
      businessSummary: "Sells grass-fed beef boxes to households.",
    });
    const fetchImpl = vi.fn(async () => {
      throw new Error("history must not call the network");
    });
    const client = new DataForSeoClient({ config: { mode: "mock", reason: "explicit" }, fetchImpl });
    const result = await runBacklinkHistory(
      { stores, client, budgetSource: "mock", now: new Date("2026-11-23T00:00:00.000Z") },
      {
        projectId: project.id,
        target: project.primaryDomain,
        competitor: "homeschoolhive.example",
        spamTargets: ["riverbend.example", "spam.example"],
        limit: 25,
        refresh: false,
      },
    );
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(result.history.rows).toHaveLength(13);
    expect(result.history.rows.some((row) => row.newBacklinks === 0)).toBe(true);
    expect(result.history.rows.some((row) => row.lostBacklinks === null)).toBe(true);
    expect(result.spam?.rows.find((row) => row.target === "spam.example")?.spamScore).toBe(61);
    expect(result.gap?.rows.map((row) => row.domain)).toContain("gap-press.example");
    expect(result.history.budgetBlocked).toBe(false);

    const blocked = await stores.projects.create({
      name: "Tight",
      primaryDomain: "tight.example",
      competitorDomains: ["homeschoolhive.example"],
      monthlyApiBudgetUsd: 0.01,
      seedKeywords: ["widgets"],
      businessSummary: "Sells widgets to local households.",
    });
    const stopped = await runBacklinkHistory(
      { stores, client, budgetSource: "mock", now: new Date("2026-11-23T00:00:00.000Z") },
      { projectId: blocked.id, target: blocked.primaryDomain, competitor: "homeschoolhive.example", spamTargets: [blocked.primaryDomain], limit: 25, refresh: false },
    );
    expect(stopped.history.budgetBlocked).toBe(true);
    expect(stopped.history.rows).toEqual([]);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("exports only domains marked disavow and renders a measured zero", async () => {
    const scores = [
      { target: "spam.example", spamScore: 61 },
      { target: "food.example", spamScore: 4 },
      { target: "unknown.example", spamScore: null },
    ];
    const decisions = [
      { id: "1", projectId: "p", domainFrom: "spam.example", spamScore: 61, decision: "disavow" as const, updatedAt: new Date() },
      { id: "2", projectId: "p", domainFrom: "food.example", spamScore: 4, decision: "keep" as const, updatedAt: new Date() },
    ];
    const review = reviewRows(scores, decisions);
    const file = disavowFile("riverbend.example", review);
    expect(file).toContain("domain:spam.example");
    expect(file).not.toContain("domain:food.example");
    expect(file).not.toContain("domain:unknown.example");

    const html = renderToStaticMarkup(
      createElement(BacklinkHistory, {
        projectId: "00000000-0000-4000-8000-000000000001",
        domain: "riverbend.example",
        target: "riverbend.example",
        history: [{ date: "2026-02-01", newBacklinks: 0, lostBacklinks: null, newReferringDomains: 0, lostReferringDomains: null }],
        review,
        gap: [{ domain: "gap-press.example", competitor: "homeschoolhive.example", rank: 44, backlinks: 6 }],
        gapError: null,
        historyError: null,
      }),
    );
    expect(html).toContain(">0<");
    expect(html).toContain(">—<");
    expect(html).toContain("gap-press.example");
    expect(html).toContain("Download disavow file");
    expect(html).not.toContain("domain:food.example");
  });
});
