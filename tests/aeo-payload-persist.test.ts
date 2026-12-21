import { describe, expect, it, vi } from "vitest";
import { DataForSeoClient } from "@/lib/dataforseo/client";
import { llmResponseTaskBody } from "@/lib/aeo/request";
import { runProjectAeoCheck } from "@/lib/aeo/run";
import { createMemoryStores } from "@/lib/store/memory";

describe("LLM response payloads", () => {
  it("sends only the fields each engine's current DataForSEO schema lists", () => {
    const gemini = llmResponseTaskBody({ engine: "gemini", userPrompt: "grass fed beef", modelName: "gemini-2.5-flash", locationCode: 2840 });
    expect(Object.keys(gemini).sort()).toEqual(["max_output_tokens", "model_name", "temperature", "user_prompt", "web_search"]);
    expect(gemini).not.toHaveProperty("web_search_country_iso_code");
    expect(gemini).not.toHaveProperty("language_code");
    expect(gemini).not.toHaveProperty("top_p");

    const chatgpt = llmResponseTaskBody({ engine: "chatgpt", userPrompt: "grass fed beef", modelName: "gpt-4.1-mini", locationCode: 2840 });
    expect(chatgpt.web_search).toBe(true);
    expect(chatgpt.web_search_country_iso_code).toBe("US");
    expect(chatgpt).not.toHaveProperty("top_p");

    const blocked = llmResponseTaskBody({ engine: "chatgpt", userPrompt: "grass fed beef", modelName: "o1", locationCode: 2840 });
    expect(blocked.web_search).toBe(true);
    expect(blocked).not.toHaveProperty("web_search_country_iso_code");

    const perplexity = llmResponseTaskBody({ engine: "perplexity", userPrompt: "grass fed beef", modelName: "sonar", locationCode: 2826 });
    expect(perplexity).not.toHaveProperty("web_search");
    expect(perplexity.web_search_country_iso_code).toBe("GB");
    const notSonar = llmResponseTaskBody({ engine: "perplexity", userPrompt: "grass fed beef", modelName: "r1-1776", locationCode: 2840 });
    expect(notSonar).not.toHaveProperty("web_search_country_iso_code");

    const claude = llmResponseTaskBody({ engine: "claude", userPrompt: "grass fed beef", modelName: "claude-opus-4-0", locationCode: 2840 });
    expect(claude.web_search).toBe(true);
    expect(claude.web_search_country_iso_code).toBe("US");
    expect(claude.temperature).toBeLessThanOrEqual(1);
  });
});

describe("prompt rows survive a failed monthly check", () => {
  it("keeps buyer prompt rows when a later write throws after an invalid-field engine error", async () => {
    const stores = createMemoryStores();
    const project = await stores.projects.create({
      name: "Riverbend",
      primaryDomain: "riverbendcattlecompany.com",
      competitorDomains: ["riverbendranch.com"],
      monthlyApiBudgetUsd: 40,
      locationCode: 2840,
      languageCode: "en",
      seedKeywords: ["grass fed beef"],
      businessSummary: "Cattle farm selling grass-fed beef.",
    });
    await stores.aeo.replacePrompts(project.id, [{ text: "Where can I buy grass fed beef?", intent: null, active: true }]);
    const originalInsert = stores.aeo.insertSnapshots.bind(stores.aeo);
    stores.aeo.insertSnapshots = async () => {
      throw new Error("snapshot write failed");
    };
    const fetchImpl = vi.fn(async (url: string, init?: RequestInit) => {
      const engine = String(url);
      if (engine.includes("gemini")) {
        return new Response(
          JSON.stringify({
            status_code: 20000,
            status_message: "Ok.",
            cost: 0,
            tasks: [{ status_code: 40501, status_message: "Invalid Field: 'web_search_country_iso_code'", cost: 0, result: null }],
          }),
          { status: 200 },
        );
      }
      return new Response(
        JSON.stringify({
          status_code: 20000,
          status_message: "Ok.",
          cost: 0.01,
          tasks: [
            {
              status_code: 20000,
              cost: 0.01,
              result: [{ items: [{ type: "message", sections: [{ type: "text", text: "Riverbend Cattle Company sells beef." }] }] }],
            },
          ],
        }),
        { status: 200 },
      );
    });
    const client = new DataForSeoClient({
      config: { mode: "live" },
      login: "login",
      password: "secret",
      fetchImpl,
    });
    const result = await runProjectAeoCheck({
      project,
      stores,
      client,
      env: { DATAFORSEO_MODE: "live", DATAFORSEO_LOGIN: "login", DATAFORSEO_PASSWORD: "secret" },
      now: new Date("2026-11-01T12:00:00.000Z"),
      force: true,
    });
    expect(result.status).toBe("failed");
    expect(result.error).toMatch(/snapshot write failed/);
    expect(result.error).toMatch(/kept/);
    const checks = await stores.aeo.listChecks(project.id, 5);
    const rows = await stores.aeo.listResults(project.id, checks[0]!.id);
    expect(rows.map((row) => row.prompt)).toContain("Where can I buy grass fed beef?");
    expect(rows.some((row) => row.engine === "chatgpt")).toBe(true);
    expect(rows.find((row) => row.engine === "gemini")?.excerpt).toMatch(/Invalid Field/);
    const geminiCall = fetchImpl.mock.calls.find((call) => String(call[0]).includes("gemini"));
    const geminiInit = geminiCall?.[1];
    const geminiBody = JSON.parse(String(geminiInit?.body)) as Array<Record<string, unknown>>;
    expect(geminiBody[0]).not.toHaveProperty("web_search_country_iso_code");
    void originalInsert;
  });
});
