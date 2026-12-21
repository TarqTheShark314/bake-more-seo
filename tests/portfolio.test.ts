import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PortfolioDashboard } from "@/components/portfolio-dashboard";
import { cacheKey } from "@/lib/cache/key";
import type { DomainHistoryRow } from "@/lib/dataforseo/types";
import { loadPortfolio } from "@/lib/portfolio/load";
import { projectSiteHealth } from "@/lib/audits/health";
import { formatMetricDelta, formatMetricValue } from "@/lib/portfolio/metrics";
import { createMemoryStores } from "@/lib/store/memory";
import type { Stores } from "@/lib/store/types";

const FEATURES = { aio: false, snippet: false, localPack: false, paa: false, aioCitedUrl: null };

async function project(stores: Stores) {
  return stores.projects.create({
    name: "Riverbend Cattle",
    primaryDomain: "riverbend.example",
    competitorDomains: ["rival.example"],
    monthlyApiBudgetUsd: 6,
    seedKeywords: ["grass fed beef"],
    businessSummary: "Sells grass-fed beef boxes to households.",
  });
}

async function saveCache(
  stores: Stores,
  projectId: string,
  endpoint: "labs.historical_rank_overview" | "labs.domain_rank_overview" | "backlinks.summary" | "backlinks.timeseries_new_lost",
  params: Record<string, unknown>,
  rows: unknown[],
  fetchedAt: string,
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
    costUsd: 0,
    source: "mock",
    fetchedAt: new Date(fetchedAt),
    expiresAt: new Date("2027-01-01T00:00:00.000Z"),
  });
}

describe("portfolio metrics", () => {
  it("treats a missing score as unknown and keeps a penalized crawl above zero", () => {
    expect(projectSiteHealth(null)).toBeNull();
    expect(projectSiteHealth({ pagesCrawled: 0, pageCap: 10, issues: [] })).toBeNull();
    expect(projectSiteHealth({ pagesCrawled: 4, pageCap: 10, issues: [] })?.score).toBe(100);
    expect(projectSiteHealth({ pagesCrawled: 1, pageCap: 10, issues: [{ code: "missing_title", severity: "high", status: "open" }] })?.score).toBe(60);
    expect(projectSiteHealth({ pagesCrawled: 1, pageCap: 10, issues: [{ code: "missing_title", severity: "high", status: "resolved" }] })?.score).toBe(100);
    expect(formatMetricValue(null)).toBe("—");
    expect(formatMetricValue(0)).toBe("0");
    expect(formatMetricDelta(null)).toBe("—");
    expect(formatMetricDelta(0)).toBe("0");
    expect(formatMetricDelta(-2)).toBe("−2");
  });

  it("loads one client row and leaves unknown figures as dashes", async () => {
    const stores = createMemoryStores();
    const client = await project(stores);
    await stores.projects.insertSystemProject({
      systemKey: "prospects",
      name: "Prospects",
      primaryDomain: "prospects.example",
      competitorDomains: [],
      monthlyApiBudgetUsd: 20,
      crawlPageCap: 1,
      gscProperty: null,
    });

    const earlier = await stores.ranks.createCheck({ projectId: client.id, mode: "mock", startedAt: new Date("2026-10-01T00:00:00.000Z") });
    const later = await stores.ranks.createCheck({ projectId: client.id, mode: "mock", startedAt: new Date("2026-11-01T00:00:00.000Z") });
    for (const check of [earlier, later]) {
      await stores.ranks.finishCheck(client.id, check.id, {
        status: "completed",
        keywordCount: 1,
        costUsd: 0,
        error: null,
        finishedAt: check.startedAt,
      });
    }
    const rank = (checkId: string, position: number) =>
      stores.ranks.insertResults(client.id, [
        {
          projectId: client.id,
          checkId,
          trackedKeywordId: null,
          keyword: "grass fed beef",
          locationCode: 2840,
          device: "desktop",
          domain: client.primaryDomain,
          role: "primary",
          rank: position,
          url: "https://riverbend.example/",
          organicCount: 10,
          features: FEATURES,
        },
      ]);
    await rank(earlier.id, 11);
    await rank(later.id, 1);

    const auditEarlier = await stores.audits.createRun({ projectId: client.id, mode: "mock", pageCap: 10, startedAt: new Date("2026-10-02T00:00:00.000Z") });
    const auditLater = await stores.audits.createRun({ projectId: client.id, mode: "mock", pageCap: 10, startedAt: new Date("2026-11-02T00:00:00.000Z") });
    await stores.audits.finishRun(client.id, auditEarlier.id, { status: "completed", pagesCrawled: 2, issueCount: 1, error: null, finishedAt: new Date("2026-10-02T01:00:00.000Z"), coverage: "complete" });
    await stores.audits.finishRun(client.id, auditLater.id, { status: "completed", pagesCrawled: 2, issueCount: 0, error: null, finishedAt: new Date("2026-11-02T01:00:00.000Z"), coverage: "complete" });
    await stores.audits.insertIssues(client.id, [
      {
        projectId: client.id,
        runId: auditEarlier.id,
        url: "https://riverbend.example/",
        category: "on_page",
        severity: "high",
        code: "missing_title",
        message: "Missing title",
        evidence: "",
        priority: 80,
        status: "open",
      },
    ]);

    const aeoEarlier = await stores.aeo.createCheck({ projectId: client.id, mode: "mock", startedAt: new Date("2026-10-03T00:00:00.000Z") });
    const aeoLater = await stores.aeo.createCheck({ projectId: client.id, mode: "mock", startedAt: new Date("2026-11-03T00:00:00.000Z") });
    for (const check of [aeoEarlier, aeoLater]) {
      await stores.aeo.finishCheck(client.id, check.id, { status: "completed", promptCount: 1, costUsd: 0, error: null, finishedAt: check.startedAt });
    }
    const answer = (checkId: string, mentioned: boolean) =>
      stores.aeo.insertResults(client.id, [
        {
          projectId: client.id,
          checkId,
          promptId: null,
          prompt: "best grass fed beef",
          engine: "chatgpt",
          origin: "mock",
          mentioned,
          citedUrl: null,
          rankInAnswer: null,
          competitorsNamed: [],
          excerpt: null,
        },
      ]);
    await answer(aeoEarlier.id, false);
    await answer(aeoLater.id, true);
    await stores.aeo.insertSnapshots(client.id, [
      { projectId: client.id, checkId: aeoEarlier.id, engine: "chatgpt", origin: "derived", mentionCount: 0, competitors: [] },
      { projectId: client.id, checkId: aeoLater.id, engine: "chatgpt", origin: "derived", mentionCount: 4, competitors: [] },
    ]);

    const history: DomainHistoryRow[] = [
      { year: 2026, month: 9, organicEtv: 100, organicCount: 20 },
      { year: 2026, month: 10, organicEtv: 0, organicCount: 25 },
    ];
    await saveCache(stores, client.id, "labs.historical_rank_overview", { target: client.primaryDomain, location_code: 2840, language_code: "en" }, history, "2026-11-04T00:00:00.000Z");
    await saveCache(
      stores,
      client.id,
      "backlinks.summary",
      { target: client.primaryDomain, limit: 1 },
      [{ target: client.primaryDomain, referringDomains: 11 }],
      "2026-11-05T00:00:00.000Z",
    );
    await saveCache(
      stores,
      client.id,
      "backlinks.summary",
      { target: client.primaryDomain },
      [{ target: client.primaryDomain, referringDomains: 99 }],
      "2026-10-01T00:00:00.000Z",
    );
    await saveCache(
      stores,
      client.id,
      "backlinks.timeseries_new_lost",
      { target: client.primaryDomain },
      [
        { date: "2026-09-01", newBacklinks: 1, lostBacklinks: 0, newReferringDomains: 2, lostReferringDomains: 1 },
        { date: "2026-10-01", newBacklinks: 4, lostBacklinks: 1, newReferringDomains: 5, lostReferringDomains: 2 },
      ],
      "2026-11-06T00:00:00.000Z",
    );

    const rows = await loadPortfolio(stores, await stores.projects.list());
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      name: "Riverbend Cattle",
      primaryDomain: "riverbend.example",
      mentions: { value: 4, delta: 4 },
      traffic: { value: 0, delta: -100 },
      keywords: { value: 25, delta: 5 },
      backlinks: { value: 11, delta: 3 },
    });
    expect(rows[0]?.aiVisibility.value).toBe(100);
    expect(rows[0]?.aiVisibility.delta).toBe(100);
    expect(rows[0]?.visibility.value).toBeCloseTo(100, 5);
    expect(rows[0]?.visibility.delta).toBeGreaterThan(90);
    expect(rows[0]?.siteHealth.value).toBe(100);
    expect(rows[0]?.siteHealth.delta).toBeGreaterThan(0);

    const blank = await stores.projects.create({
      name: "No data",
      primaryDomain: "nodata.example",
      competitorDomains: ["rival.example"],
      monthlyApiBudgetUsd: 6,
      seedKeywords: ["widgets"],
      businessSummary: "Sells widgets to local households.",
    });
    const withBlank = await loadPortfolio(stores, [blank]);
    expect(withBlank[0]?.traffic).toEqual({ value: null, delta: null });
    expect(withBlank[0]?.backlinks).toEqual({ value: null, delta: null });
    const summaryOnly = await stores.projects.create({
      name: "Summary only",
      primaryDomain: "summary.example",
      competitorDomains: [],
      monthlyApiBudgetUsd: 6,
      seedKeywords: ["widgets"],
      businessSummary: "Sells widgets to local households.",
    });
    await saveCache(stores, summaryOnly.id, "backlinks.summary", { target: summaryOnly.primaryDomain }, [{ target: summaryOnly.primaryDomain, referringDomains: 4 }], "2026-11-05T00:00:00.000Z");
    const summaryRows = await loadPortfolio(stores, [summaryOnly]);
    expect(summaryRows[0]?.backlinks).toEqual({ value: 4, delta: null });
    expect(withBlank[0]?.siteHealth).toEqual({ value: null, delta: null });

    const html = renderToStaticMarkup(createElement(PortfolioDashboard, { rows: [...rows, ...withBlank] }));
    expect(html).toContain("Riverbend Cattle");
    expect(html).toContain("No data");
    expect(html).toContain("AI Visibility");
    expect(html).toContain("Site Health");
    expect(html).toContain("Backlinks");
    expect(html).toContain(">—<");
    const text = html.replace(/<[^>]+>/g, " ");
    expect(text).toMatch(/\b0\b/);
    expect(text).not.toMatch(/prospects\.example/);
  });
});
