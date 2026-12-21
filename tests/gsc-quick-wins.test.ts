import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { QuickWinsPanel } from "@/components/keyword-research";
import { RIVERBEND_GSC_ROWS } from "@/lib/gsc/demo";
import { loadGscQuickWins } from "@/lib/gsc/present";
import { createMemoryStores } from "@/lib/store/memory";
import { classifyQueryBrand, defaultCompetitorBrandTerms, defaultOwnBrandTerms, explicitCompetitorBrandTerms } from "@/lib/gsc/brand";
import { highlightSection } from "@/lib/reports/monthly";
import type { RankedKeywordRow } from "@/lib/dataforseo/types";
import {
  GSC_QUICK_WIN_DEFAULTS,
  describeQuickWin,
  estimatedAdditionalClicks,
  gscCtrEstimateNote,
  gscQuickWins,
  isBrandQuery,
  isQuestionQuery,
  quickWinAction,
  quickWinPriority,
} from "@/lib/gsc/quick-wins";
import type { GscSnapshotRow } from "@/lib/store/types";

const PROJECT = "00000000-0000-4000-8000-000000000001";

function row(partial: Pick<GscSnapshotRow, "query" | "page" | "clicks" | "impressions" | "ctr" | "position">): GscSnapshotRow {
  return { id: partial.query + (partial.page ?? ""), projectId: PROJECT, period: "2026-10", source: "live", ...partial };
}

describe("Search Console quick wins", () => {
  it("keeps positions 4–20 with enough impressions, scores the estimate, and sorts by gain", () => {
    const rows = RIVERBEND_GSC_ROWS.map((item) =>
      row({
        query: item.query,
        page: item.page,
        clicks: item.clicks,
        impressions: item.impressions,
        ctr: item.ctr,
        position: item.position,
      }),
    );
    const wins = gscQuickWins(rows);
    expect(wins.map((item) => item.query)).toEqual(["apple pie near me", "pecan pie", "order pumpkin pie", "pie shop"]);
    expect(wins.map((item) => item.estimatedAdditionalClicks)).toEqual([
      estimatedAdditionalClicks(900, 40 / 900),
      estimatedAdditionalClicks(500, 12 / 500),
      estimatedAdditionalClicks(120, 4 / 120),
      estimatedAdditionalClicks(80, 3 / 80),
    ]);
    expect(wins[0]?.action).toBe("Add internal links");
    expect(wins[1]?.action).toBe("Refresh/expand content");
    expect(wins[3]?.action).toBe("Rewrite title & meta description + Add internal links");
    expect(wins.some((item) => item.query === "bakery" || item.query === "best pie" || item.query === "pie crust recipe")).toBe(false);
    expect(gscQuickWins(rows, { minImpressions: 100 }).some((item) => item.query === "pie shop")).toBe(false);
    expect(gscQuickWins(rows, { minPosition: 10, maxPosition: 16 }).map((item) => item.query)).toEqual(["pecan pie"]);
    expect(gscCtrEstimateNote()).toContain("estimate");
    expect(gscCtrEstimateNote()).toContain("11.0%");
    expect(quickWinAction(18, 0.2)).toBe("Add internal links");
  });

  it("shows the stored metrics, the estimate, and an honest empty state", () => {
    const wins = gscQuickWins([
      row({ query: "grass fed beef", page: "https://example.com/beef", clicks: 8, impressions: 240, ctr: 8 / 240, position: 9.5 }),
    ]);
    const html = renderToStaticMarkup(
      createElement(QuickWinsPanel, {
        projectId: PROJECT,
        gscProperty: "sc-domain:example.com",
        gscPeriod: "2026-10",
        gscRows: wins,
        sync: { live: true, status: "ok", message: null, canRefresh: true, hasSnapshot: true },
      }),
    );
    const text = html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
    expect(text).toContain("grass fed beef");
    expect(text).toContain("/beef");
    expect(text).toContain("Clicks");
    expect(text).toContain("Impressions");
    expect(text).toContain("CTR");
    expect(text).toContain("Avg position");
    expect(text).toContain("Est. extra clicks");
    expect(text).toContain("Refresh/expand content");
    expect(text).toContain("CTR vs ~");
    expect(html).toContain('href="https://example.com/beef"');
    expect(html).toContain("<details");
    expect(text).toContain("This is an estimate, not a forecast.");
    expect(text).toContain(String(GSC_QUICK_WIN_DEFAULTS.minImpressions));

    const empty = renderToStaticMarkup(
      createElement(QuickWinsPanel, {
        projectId: PROJECT,
        gscProperty: "sc-domain:example.com",
        gscPeriod: "2026-10",
        gscRows: [],
        sync: { live: true, status: "ok", message: null, canRefresh: true, hasSnapshot: true },
      }),
    );
    const emptyText = empty.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
    expect(emptyText).toContain("No queries in positions 4–20");
    expect(emptyText).toContain("at least 20 impressions");
    expect(emptyText).toContain("not estimated");

    const missing = renderToStaticMarkup(
      createElement(QuickWinsPanel, {
        projectId: PROJECT,
        gscProperty: "sc-domain:example.com",
        gscPeriod: null,
        gscRows: [],
        sync: { live: true, status: "empty", message: null, canRefresh: true, hasSnapshot: false },
      }),
    );
    const missingText = missing.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
    expect(missingText).toContain("Search Console returned no queries");
    expect(missingText).toContain("no saved Search Console data");
  });

  it("writes a specific action for title, content, links, questions, brand, and cannibalization", () => {
    const title = describeQuickWin({
      query: "local seo agency",
      page: "https://bakemorepies.com/local-seo",
      impressions: 900,
      ctr: 0.012,
      position: 5.4,
      estimatedAdditionalClicks: 88,
    });
    expect(title.headline).toBe("Rewrite title & meta description + Add internal links");
    expect(title.priority).toBe("High");
    expect(title.reason).toContain("1.2% CTR vs ~6.3% expected at pos 5.4");
    expect(title.reason).toContain("Positions 4–7");
    expect(title.reason).toContain("900 impressions");
    expect(title.reason).toContain("88 extra clicks");
    expect(title.steps.some((step) => step.includes("Include “local seo agency”") && step.includes("title and meta"))).toBe(true);
    expect(title.steps.some((step) => step.includes("current title") && step.includes("/local-seo"))).toBe(true);
    expect(title.steps.some((step) => step.includes("anchor text"))).toBe(true);

    const content = describeQuickWin({
      query: "seo for bakeries",
      page: "https://bakemorepies.com/bakeries",
      impressions: 500,
      ctr: 0.04,
      position: 12,
      estimatedAdditionalClicks: 35,
    });
    expect(content.headline).toBe("Refresh/expand content");
    expect(content.priority).toBe("High");
    expect(content.reason).toContain("Positions 8–15");
    expect(content.steps.some((step) => step.includes("section or FAQ") && step.includes("seo for bakeries"))).toBe(true);
    expect(content.steps.some((step) => step.includes("freshness"))).toBe(true);
    expect(content.headline.includes("Rewrite title")).toBe(false);

    const both = describeQuickWin({
      query: "content retainer",
      page: "https://bakemorepies.com/content",
      impressions: 400,
      ctr: 0.01,
      position: 11,
      estimatedAdditionalClicks: 40,
    });
    expect(both.headline).toBe("Refresh/expand content");

    const links = describeQuickWin({
      query: "order pumpkin pie",
      page: "https://bakemorepies.com/order",
      impressions: 120,
      ctr: 0.08,
      position: 18,
      estimatedAdditionalClicks: 4,
    });
    expect(links.headline).toBe("Add internal links");
    expect(links.priority).toBe("Low");
    expect(quickWinPriority(10)).toBe("Medium");
    expect(links.reason).toContain("Positions 16–20");
    expect(links.steps.some((step) => step.includes("/order") && step.includes("order pumpkin pie") && step.includes("anchor"))).toBe(true);

    const question = describeQuickWin({
      query: "how to choose a local seo agency",
      page: "https://bakemorepies.com/choose",
      impressions: 220,
      ctr: 0.02,
      position: 9,
      estimatedAdditionalClicks: 20,
    });
    expect(isQuestionQuery("how to choose a local seo agency")).toBe(true);
    expect(isQuestionQuery("what is local seo?")).toBe(true);
    expect(isQuestionQuery("can opener")).toBe(false);
    expect(isQuestionQuery("will county beef")).toBe(false);
    expect(isQuestionQuery("can i smoke brisket")).toBe(true);
    expect(isQuestionQuery("do you deliver")).toBe(true);
    expect(isQuestionQuery("can opener?")).toBe(true);
    expect(question.flags.some((flag) => flag.startsWith("Question query"))).toBe(true);
    expect(question.steps.some((step) => step.includes("FAQ") && step.includes("answer"))).toBe(true);
    expect(question.priority).toBe("Medium");

    const brand = describeQuickWin({
      query: "riverbend cattle",
      page: "https://riverbendcattlecompany.com/about",
      impressions: 300,
      ctr: 0.05,
      position: 6,
      estimatedAdditionalClicks: 18,
      brandHosts: ["riverbendcattlecompany.com"],
    });
    expect(isBrandQuery("riverbend cattle", ["riverbendcattlecompany.com"])).toBe(false);
    expect(isBrandQuery("riverbend", ["riverbendcattlecompany.com"])).toBe(false);
    expect(isBrandQuery("cattle company", ["riverbendcattlecompany.com"])).toBe(false);
    expect(isBrandQuery("bake more pies", ["bakemorepies.com"])).toBe(true);
    expect(isBrandQuery("bake more", ["bakemorepies.com"])).toBe(false);
    expect(isBrandQuery("more pies", ["bakemorepies.com"])).toBe(false);
    expect(isBrandQuery("apple pie near me", ["riverbendcattlecompany.com"])).toBe(false);
    expect(brand.flags.some((flag) => flag.startsWith("Brand query"))).toBe(false);

    const wins = gscQuickWins([
      row({ query: "pecan pie", page: "https://riverbend.example/a", clicks: 4, impressions: 80, ctr: 0.05, position: 9 }),
      row({ query: "pecan pie", page: "https://riverbend.example/b", clicks: 2, impressions: 60, ctr: 0.03, position: 14 }),
    ]);
    expect(wins).toHaveLength(2);
    const pageA = wins.find((win) => win.page?.endsWith("/a"));
    const pageB = wins.find((win) => win.page?.endsWith("/b"));
    expect(pageA?.advice.flags.some((flag) => flag.includes("Cannibalization") && flag.includes("/b"))).toBe(true);
    expect(pageB?.advice.flags.some((flag) => flag.includes("Cannibalization") && flag.includes("/a"))).toBe(true);
    expect(pageA?.advice.steps.some((step) => step.includes("consolidate"))).toBe(true);
  });

  it("hides a competitor brand query and keeps the client's own name", () => {
    const own = defaultOwnBrandTerms("Riverbend Cattle Company", "riverbendcattlecompany.com");
    const competitor = defaultCompetitorBrandTerms(["riverbendranch.com"]);
    expect(
      defaultCompetitorBrandTerms(["grassfedbeef.com", "riverbendranch.com"], {
        seedKeywords: ["grass fed beef"],
        businessSummary: "Cattle farm selling grass-fed beef.",
      }),
    ).toEqual(["riverbendranch"]);
    expect(classifyQueryBrand("riverbend ranch", own, competitor)).toBe("competitor");
    expect(classifyQueryBrand("riverbend cattle", own, competitor)).toBe("own");
    expect(classifyQueryBrand("grass fed beef", own, competitor)).toBe("nonbrand");
    const wins = gscQuickWins(
      [
        row({ query: "riverbend ranch", page: "https://riverbendcattlecompany.com/", clicks: 40, impressions: 900, ctr: 0.04, position: 6 }),
        row({ query: "grass fed beef", page: "https://riverbendcattlecompany.com/beef", clicks: 8, impressions: 240, ctr: 0.03, position: 9 }),
      ],
      { ownBrandTerms: own, competitorBrandTerms: competitor },
    );
    expect(wins.find((win) => win.query === "riverbend ranch")?.brandClass).toBe("competitor");
    expect(wins.find((win) => win.query === "grass fed beef")?.brandClass).toBe("nonbrand");
    const html = renderToStaticMarkup(
      createElement(QuickWinsPanel, {
        projectId: PROJECT,
        gscProperty: "sc-domain:riverbendcattlecompany.com",
        gscPeriod: "2026-10",
        gscRows: wins,
        projectName: "Riverbend Cattle Company",
        primaryDomain: "riverbendcattlecompany.com",
        competitorDomains: ["riverbendranch.com"],
        sync: { live: true, status: "ok", message: null, canRefresh: true, hasSnapshot: true },
      }),
    );
    const text = html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
    expect(text).toContain("grass fed beef");
    expect(text).not.toContain("riverbend ranch");
    expect(text).toContain("Show competitor brand queries");
  });

  it("keeps a seed query in report highlights unless a person saved that competitor term", () => {
    const row: RankedKeywordRow = {
      keyword: "grass fed beef",
      searchVolume: null,
      keywordDifficulty: null,
      cpc: null,
      competitionLevel: null,
      intent: null,
      position: 4,
      url: null,
      etv: null,
      resultType: null,
    };
    const open = highlightSection({ rows: [row], error: null }, { own: [], competitor: explicitCompetitorBrandTerms(undefined) });
    expect(open.lines.join(" ")).toContain("grass fed beef");
    const saved = highlightSection({ rows: [row], error: null }, { own: [], competitor: explicitCompetitorBrandTerms(["grass fed beef"]) });
    expect(saved.lines.join(" ")).not.toContain("grass fed beef");
  });

  it("keeps bake more pies on / once in each Search Console period", async () => {
    const stores = createMemoryStores();
    const project = await stores.projects.create({
      name: "Bake More Pies",
      primaryDomain: "bakemorepies.com",
      competitorDomains: [],
      monthlyApiBudgetUsd: 10,
      gscProperty: "sc-domain:bakemorepies.com",
      seedKeywords: ["local seo"],
      businessSummary: "Agency selling local SEO and content.",
    });
    const home = "https://bakemorepies.com/";
    await stores.gsc.upsertRows(project.id, "2026-12-13", [
      { query: "bake more pies", page: home, clicks: 9, impressions: 147, ctr: 9 / 147, position: 6.9, source: "live" },
      { query: "bake more pies", page: "https://www.bakemorepies.com/", clicks: 4, impressions: 40, ctr: 4 / 40, position: 8.1, source: "live" },
    ]);
    await stores.gsc.upsertRows(project.id, "2026-11", [
      { query: "bake more pies", page: home, clicks: 21, impressions: 141, ctr: 21 / 141, position: 6.2, source: "live" },
    ]);
    const view = await loadGscQuickWins(stores, project, { GSC_MODE: "live" });
    const impressions = 147 + 40;
    const clicks = 9 + 4;
    expect(view.tables.map((table) => table.period)).toEqual(["2026-12-13", "2026-11"]);
    expect(view.tables[0]?.rows).toMatchObject([{ query: "bake more pies", clicks, impressions, ctr: clicks / impressions, page: home }]);
    expect(view.tables[0]?.rows[0]?.position).toBeCloseTo((6.9 * 147 + 8.1 * 40) / impressions, 5);
    expect(view.tables[1]?.rows).toMatchObject([{ query: "bake more pies", clicks: 21, impressions: 141, position: 6.2 }]);

    const html = renderToStaticMarkup(
      createElement(QuickWinsPanel, {
        projectId: project.id,
        gscProperty: "sc-domain:bakemorepies.com",
        gscPeriod: view.period,
        gscRows: view.rows,
        gscTables: view.tables,
        sync: { live: true, status: "ok", message: null, canRefresh: true, hasSnapshot: true },
      }),
    );
    const recent = html.split('data-period="2026-11"')[0] ?? "";
    const month = html.split('data-period="2026-11"')[1] ?? "";
    expect(html).toContain('<details class="space-y-2">');
    expect(html).not.toContain("<details open");
    expect(recent).toContain("28 days ending Dec 13, 2026");
    expect(recent).toContain("Previous month");
    expect(recent).toContain("bake more pies");
    expect(recent).toContain(String(impressions));
    expect(recent).not.toContain("141");
    expect(recent.match(/<tr>/g)).toHaveLength(2);
    expect(month).toContain("November 2026");
    expect(month).toContain("bake more pies");
    expect(month).toContain("141");
    expect(month).not.toContain(String(impressions));
    expect(month.match(/<tr>/g)).toHaveLength(2);
  });

  it("counts off-niche and hidden competitor queries once in the newest window", () => {
    const niche = { seedKeywords: ["local seo"], businessSummary: "Agency selling local SEO." };
    const page = (path: string) => `https://example.com${path}`;
    const snap = (period: string, query: string, path: string, clicks: number, impressions: number, position: number): GscSnapshotRow => ({
      id: `${period}-${query}-${path}`,
      projectId: PROJECT,
      period,
      query,
      page: page(path),
      clicks,
      impressions,
      ctr: clicks / impressions,
      position,
      source: "live",
    });
    const html = renderToStaticMarkup(
      createElement(QuickWinsPanel, {
        projectId: PROJECT,
        gscProperty: "sc-domain:example.com",
        gscPeriod: "2026-12-13",
        gscRows: [
          snap("2026-12-13", "plastic widgets", "/a", 2, 80, 8),
          snap("2026-12-13", "plastic widgets", "/b", 3, 90, 9),
          snap("2026-12-13", "rivalseo local seo", "/c", 4, 100, 7),
          snap("2026-12-13", "rivalseo local seo", "/d", 1, 40, 11),
          snap("2026-12-13", "local seo help", "/e", 5, 120, 6),
          snap("2026-11", "plastic widgets", "/a", 2, 80, 8),
          snap("2026-11", "boat wax", "/f", 2, 80, 8),
          snap("2026-11", "local seo audit", "/g", 6, 110, 5),
          snap("2026-11", "rivalseo local seo", "/c", 4, 100, 7),
        ],
        niche,
        projectName: "Example Agency",
        primaryDomain: "example.com",
        competitorDomains: ["rivalseo.com"],
        seedKeywords: niche.seedKeywords,
        businessSummary: niche.businessSummary,
        sync: { live: true, status: "ok", message: null, canRefresh: false, hasSnapshot: true },
      }),
    );
    const text = html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
    const shown = text.split("Previous month")[0] ?? "";
    expect(shown).toContain("1 query is off-niche");
    expect(shown).toContain("(1 hidden)");
    expect(shown).toContain("local seo help");
    expect(shown).not.toContain("2 queries are off-niche");
    expect(shown).not.toContain("(2 hidden)");
    expect(shown).not.toContain("boat wax");
    expect(shown).not.toContain("local seo audit");
    expect(html).toContain("local seo audit");
    expect(html).toContain('<details class="space-y-2">');
    expect(html).not.toContain("<details open");
  });
});
