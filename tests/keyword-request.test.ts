import { describe, expect, it } from "vitest";
import { keywordIdeasTask } from "@/lib/dataforseo/tasks";
import { storedKeywordQuery } from "@/lib/research/query-form";
import { llmResponseTaskBody } from "@/lib/aeo/request";

const market = { locationCode: 2840, languageCode: "en" };

describe("keyword idea request", () => {
  it("asks DataForSEO for phrase-match ideas sorted by relevance", () => {
    const task = keywordIdeasTask({ keywords: ["grass fed beef"], market, limit: 15 });
    expect(task.keywords).toEqual(["grass fed beef"]);
    expect(task.limit).toBe(15);
    expect(task.closely_variants).toBe(true);
    expect(task.order_by).toEqual(["relevance,desc"]);
    expect(task.include_clickstream_data).toBe(false);
    expect(task.filters).toEqual(["keyword_info.search_volume", ">", 0]);
  });

  it("reopens the seeds and limit stored on the result, not the project seed list", () => {
    expect(
      storedKeywordQuery({
        keywords: ["grass fed beef"],
        limit: 15,
        location_code: 2840,
        language_code: "en",
        closely_variants: true,
        order_by: ["relevance,desc"],
      }),
    ).toEqual({ keywords: ["grass fed beef"], limit: 15, marketKey: "2840:en" });
    expect(storedKeywordQuery(null)).toEqual({ keywords: null, limit: null, marketKey: null });
  });
});

describe("AEO request bodies", () => {
  it("omits the country field on Gemini and keeps it on the engines that publish it", () => {
    const gemini = llmResponseTaskBody({ engine: "gemini", userPrompt: "beef", modelName: "gemini-2.5-flash", locationCode: 2840 });
    expect(gemini).not.toHaveProperty("web_search_country_iso_code");
    expect(gemini.web_search).toBe(true);
    expect(llmResponseTaskBody({ engine: "chatgpt", userPrompt: "beef", modelName: "gpt-4.1-mini", locationCode: 2826 }).web_search_country_iso_code).toBe("GB");
    expect(llmResponseTaskBody({ engine: "perplexity", userPrompt: "beef", modelName: "sonar", locationCode: 2840 })).not.toHaveProperty("web_search");
    expect(llmResponseTaskBody({ engine: "claude", userPrompt: "beef", modelName: "claude-opus-4-0", locationCode: 2840 }).web_search_country_iso_code).toBe("US");
  });
});
