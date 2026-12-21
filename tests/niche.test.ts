import { describe, expect, it } from "vitest";
import { BMP_BUSINESS_SUMMARY, BMP_NICHE, BMP_SEED_KEYWORDS } from "@/lib/projects/bmp";
import { catalogPhrasesFromUrls, expandSeedKeywords, flagOffNiche, projectNiche, textOverlapsNiche, textTokens } from "@/lib/projects/niche";
import { phraseMatchedIdeas } from "@/lib/research/query-form";
import { validateProjectInput } from "@/lib/projects/validation";
import { OVERVIEW_KEYWORDS } from "@/lib/schedule/profile";
import { planProjectRefresh, scheduledKeywordPlan } from "@/lib/schedule/plan";

const PIE_ROWS = ["pumpkin pie", "apple pie recipe", "bakery near me", "pie shop", "best pecan pie"].map((keyword) => ({ keyword }));

describe("project niche", () => {
  it("flags pie and bakery ideas when the seeds are an agency, not the brand stem", () => {
    const flagged = flagOffNiche(PIE_ROWS, BMP_NICHE);
    expect(flagged.every((row) => row.offNiche)).toBe(true);
    expect(textOverlapsNiche("local seo services", BMP_NICHE)).toBe(true);
    expect(textOverlapsNiche("aeo strategy", BMP_NICHE)).toBe(true);
    expect(textOverlapsNiche("content marketing plan", BMP_NICHE)).toBe(true);
    expect(textTokens(BMP_BUSINESS_SUMMARY)).not.toContain("pie");
    expect(textTokens(BMP_BUSINESS_SUMMARY)).not.toContain("pies");
    expect(textTokens(BMP_BUSINESS_SUMMARY)).not.toContain("bakery");
    expect(textTokens(BMP_SEED_KEYWORDS.join(" "))).not.toContain("bakemorepies");
  });

  it("keeps product names from the crawl and drops recipe queries", () => {
    const catalog = catalogPhrasesFromUrls([
      "https://riverbend.example/products/beef-tongue",
      "https://riverbend.example/collections/suet",
      "https://riverbend.example/blogs/recipes/beef-stroganoff",
    ]);
    const niche = projectNiche({
      seedKeywords: ["grass fed beef"],
      businessSummary: "Sells grass-fed beef by the cut.",
      catalogPhrases: catalog,
    });
    expect(catalog).toEqual(["beef tongue", "suet"]);
    expect(textOverlapsNiche("cow tongue", niche)).toBe(true);
    expect(textOverlapsNiche("suet meat", niche)).toBe(true);
    expect(textOverlapsNiche("beef stroganoff", niche)).toBe(false);
    expect(textOverlapsNiche("grass fed beef", niche)).toBe(true);
  });

  it("keeps recipe and grill language when the client sells that food", () => {
    const grill = projectNiche({
      seedKeywords: ["smash burgers"],
      businessSummary: "A grill restaurant serving burgers, chili, and soup.",
    });
    expect(textOverlapsNiche("how to make smash burgers", grill)).toBe(true);
    expect(textOverlapsNiche("chili", grill)).toBe(true);
    expect(textOverlapsNiche("tomato soup", grill)).toBe(true);
    const butcher = projectNiche({
      seedKeywords: ["grass fed beef"],
      businessSummary: "Sells grass-fed beef by the cut.",
      catalogPhrases: ["beef tongue"],
    });
    expect(textOverlapsNiche("how to cook beef", butcher)).toBe(false);
    expect(textOverlapsNiche("cow tongue", butcher)).toBe(true);
  });

  it("hides saved ideas that miss the seed phrase until a phrase-match run", () => {
    const rows = ["beef", "grass fed beef for sale", "beef stroganoff"].map((keyword) => ({ keyword }));
    const filtered = phraseMatchedIdeas(rows, ["grass fed beef"], "other");
    expect(filtered.rows.map((row) => row.keyword)).toEqual(["grass fed beef for sale"]);
    expect(filtered.dropped).toBe(2);
    expect(phraseMatchedIdeas(rows, ["grass fed beef"], "phrase-relevance").rows).toHaveLength(3);
  });

  it("does not flag rows when the project has no seeds and no summary", () => {
    const flagged = flagOffNiche(PIE_ROWS, { seedKeywords: [], businessSummary: null });
    expect(flagged.every((row) => row.offNiche === false)).toBe(true);
  });

  it("requires seed keywords, a business summary, and a market on the project form", () => {
    expect(() =>
      validateProjectInput({
        name: "Bake More Pies",
        primaryDomain: "bakemorepies.com",
        competitorDomainsRaw: "",
        monthlyApiBudgetRaw: "",
        seedKeywordsRaw: "",
        businessSummaryRaw: "Marketing agency selling search engine optimization for client websites.",
        marketRaw: "2840:en",
      }),
    ).toThrow(/seed keywords/);
    expect(() =>
      validateProjectInput({
        name: "Bake More Pies",
        primaryDomain: "bakemorepies.com",
        competitorDomainsRaw: "",
        monthlyApiBudgetRaw: "",
        seedKeywordsRaw: "seo agency\naeo\nlocal seo\ncontent marketing\ntechnical seo\nlink building",
        businessSummaryRaw: "Marketing agency selling search engine optimization for client websites.",
        marketRaw: "2840:en",
      }),
    ).toThrow(/at most 5/);
    expect(() =>
      validateProjectInput({
        name: "Bake More Pies",
        primaryDomain: "bakemorepies.com",
        competitorDomainsRaw: "",
        monthlyApiBudgetRaw: "",
        seedKeywordsRaw: "seo agency",
        businessSummaryRaw: "Too short",
        marketRaw: "2840:en",
      }),
    ).toThrow(/Business summary/);
    expect(() =>
      validateProjectInput({
        name: "Bake More Pies",
        primaryDomain: "bakemorepies.com",
        competitorDomainsRaw: "",
        monthlyApiBudgetRaw: "",
        seedKeywordsRaw: "seo agency",
        businessSummaryRaw: "Marketing agency selling search engine optimization for client websites.",
        marketRaw: "",
      }),
    ).toThrow(/market/);

    const saved = validateProjectInput({
      name: "Bake More Pies",
      primaryDomain: "https://www.bakemorepies.com/about",
      competitorDomainsRaw: "tracked-rival.com",
      monthlyApiBudgetRaw: "40",
      seedKeywordsRaw: "seo agency\nanswer engine optimization\nlocal seo\ncontent marketing\naeo",
      businessSummaryRaw: BMP_BUSINESS_SUMMARY,
      marketRaw: "2826:en",
    });
    expect(saved.primaryDomain).toBe("bakemorepies.com");
    expect(saved.seedKeywords).toEqual(["seo agency", "answer engine optimization", "local seo", "content marketing", "aeo"]);
    expect(saved.locationCode).toBe(2826);
    expect(saved.languageCode).toBe("en");
  });
});

describe("monthly keyword plan", () => {
  it("uses seed keywords and the project market, and never the domain stem", () => {
    const plan = planProjectRefresh({
      primaryDomain: "bakemorepies.com",
      competitorDomains: ["rival.example"],
      seedKeywords: ["seo agency", "aeo", "local seo"],
      businessSummary: "Marketing agency selling local SEO and content for client websites.",
      locationCode: 2826,
      languageCode: "en",
    });
    expect(plan.filter((query) => "location_code" in query.task).every((query) => query.task.location_code === 2826 && query.task.language_code === "en")).toBe(true);
    const ideas = plan.filter((query) => query.endpoint === "labs.keyword_ideas");
    expect(ideas.length).toBeGreaterThan(0);
    expect(ideas[0]?.task.keywords).toEqual(["aeo", "local seo", "seo agency"]);
    const overview = plan.find((query) => query.endpoint === "labs.keyword_overview");
    const keywords = overview?.task.keywords;
    expect(Array.isArray(keywords)).toBe(true);
    if (!Array.isArray(keywords)) return;
    expect(keywords).toHaveLength(OVERVIEW_KEYWORDS);
    expect(keywords).toEqual([...keywords].sort());
    expect(keywords.some((keyword) => keyword === "seo agency" || keyword.startsWith("seo agency "))).toBe(true);
    expect(keywords.join(" ")).not.toMatch(/bakemorepies|pumpkin|bakery|\bpie\b/);
    expect(expandSeedKeywords(["seo agency", "aeo", "local seo"], OVERVIEW_KEYWORDS)).toHaveLength(OVERVIEW_KEYWORDS);
  });

  it("skips ideas and overview when seed keywords are empty", () => {
    const plan = planProjectRefresh({
      primaryDomain: "bakemorepies.com",
      competitorDomains: [],
      seedKeywords: [],
      systemKey: null,
      locationCode: 2840,
      languageCode: "en",
    });
    expect(plan.some((query) => query.endpoint === "labs.keyword_ideas" || query.endpoint === "labs.keyword_overview")).toBe(false);
    expect(plan.some((query) => query.endpoint === "labs.ranked_keywords")).toBe(true);
    expect(scheduledKeywordPlan({ seedKeywords: [], systemKey: null }).source).toBe("skipped");
    expect(scheduledKeywordPlan({ seedKeywords: [], systemKey: "prospects" }).label).toMatch(/system project/);
    expect(scheduledKeywordPlan({ seedKeywords: ["seo agency"], businessSummary: "Marketing agency selling local SEO and content for client websites.", systemKey: null }).source).toBe("seeds");
    expect(scheduledKeywordPlan({ seedKeywords: ["seo agency"], businessSummary: null, systemKey: null }).source).toBe("skipped");
  });
});
