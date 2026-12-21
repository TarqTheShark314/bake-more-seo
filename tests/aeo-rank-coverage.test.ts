import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { AeoWorkspace } from "@/components/aeo-workspace";
import { RankWorkspace } from "@/components/rank-workspace";
import { DataForSeoClient } from "@/lib/dataforseo/client";
import { llmResponseTaskBody } from "@/lib/aeo/request";
import { rankAbsenceLabel } from "@/lib/ranks/label";
import { normalizeSerp } from "@/lib/ranks/normalize-serp";
import { runProjectRankCheck } from "@/lib/ranks/run";
import { createMemoryStores } from "@/lib/store/memory";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => undefined, replace: () => undefined }) }));

describe("AEO prompts and country field", () => {
  it("asks for a prompt and does not enable a run when the list is empty", () => {
    const html = renderToStaticMarkup(
      createElement(AeoWorkspace, {
        projectId: "00000000-0000-4000-8000-000000000001",
        primaryDomain: "riverbendcattlecompany.com",
        prompts: [],
        snapshot: null,
        readiness: null,
        vendorMode: "live",
      }),
    );
    expect(html).toContain("No prompts yet");
    expect(html).toContain('href="#aeo-prompts"');
    expect(html).toContain("Add a prompt");
    expect(html).toContain("disabled=\"\"");
  });

  it("sends web_search_country_iso_code only on engines whose schema lists it", () => {
    const engines = ["chatgpt", "perplexity", "gemini", "claude"] as const;
    const bodies = Object.fromEntries(
      engines.map((engine) => [engine, llmResponseTaskBody({ engine, userPrompt: "grass fed beef", modelName: engine === "perplexity" ? "sonar" : engine === "gemini" ? "gemini-2.5-flash" : engine === "claude" ? "claude-opus-4-0" : "gpt-4.1-mini", locationCode: 2840 })]),
    );
    expect(bodies.gemini).not.toHaveProperty("web_search_country_iso_code");
    expect(bodies.chatgpt.web_search_country_iso_code).toBe("US");
    expect(bodies.claude.web_search_country_iso_code).toBe("US");
    expect(bodies.perplexity.web_search_country_iso_code).toBe("US");
    expect(bodies.perplexity).not.toHaveProperty("web_search");
  });
});

describe("rank coverage when the domain is outside the top 100", () => {
  it("stores not-in-top-100 with the organic count and the top results", async () => {
    const raw = {
      status_code: 20000,
      status_message: "Ok.",
      cost: 0.02,
      tasks: [
        {
          id: "task-1",
          status_code: 20000,
          cost: 0.02,
          result: [
            {
              items: [
                { type: "organic", rank_group: 1, url: "https://other.example/a", domain: "other.example" },
                { type: "organic", rank_group: 2, url: "https://second.example/b", domain: "second.example" },
              ],
            },
          ],
        },
      ],
    };
    const normalized = normalizeSerp(raw, [{ domain: "riverbendcattlecompany.com", role: "primary" }]);
    expect(normalized.organicCount).toBe(2);
    expect(normalized.placements[0]).toMatchObject({ rank: null, domain: "riverbendcattlecompany.com" });
    expect(normalized.top.map((hit) => hit.domain)).toEqual(["other.example", "second.example"]);
    expect(rankAbsenceLabel({ rank: null, organicCount: normalized.organicCount, depth: 100 })).toBe("Not in top 100");

    const stores = createMemoryStores();
    const project = await stores.projects.create({
      name: "Riverbend",
      primaryDomain: "riverbendcattlecompany.com",
      competitorDomains: [],
      monthlyApiBudgetUsd: 25,
      devices: ["desktop"],
      rankCompetitorDomains: ["other.example"],
    });
    await stores.ranks.replaceKeywords(project.id, [
      { projectId: project.id, keyword: "grass fed beef", locationCode: 2840, device: "desktop" },
    ]);
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify(raw), { status: 200 }));
    const client = new DataForSeoClient({ config: { mode: "live" }, login: "login", password: "secret", fetchImpl });
    const result = await runProjectRankCheck({
      project,
      stores,
      client,
      env: { DATAFORSEO_MODE: "live", DATAFORSEO_LOGIN: "login", DATAFORSEO_PASSWORD: "secret" },
      now: new Date("2026-11-09T12:00:00.000Z"),
      force: true,
    });
    expect(result.status).toBe("ran");
    const check = await stores.ranks.latestCompleted(project.id);
    const rows = await stores.ranks.listResults(project.id, check!.id);
    const primary = rows.find((row) => row.role === "primary");
    expect(primary).toMatchObject({ rank: null, organicCount: 2 });
    expect(primary?.serpTop?.map((hit) => hit.domain)).toEqual(["other.example", "second.example"]);
    const competitor = rows.find((row) => row.role === "competitor");
    expect(competitor).toMatchObject({ domain: "other.example", rank: 1, organicCount: 2 });
  });
});

describe("rank device toggle", () => {
  it("says there is no mobile data when only desktop rows are stored", () => {
    const html = renderToStaticMarkup(
      createElement(RankWorkspace, {
        projectId: "00000000-0000-4000-8000-000000000001",
        locationCode: 2840,
        languageCode: "en",
        devices: ["desktop", "mobile"],
        rankCompetitorDomains: [],
        keywords: ["grass fed beef"],
        failedCheck: null,
        vendorMode: "live",
        snapshot: {
          visibilityPct: 0,
          top3: 0,
          top10: 0,
          top20: 0,
          tracked: 1,
          measured: 1,
          unknown: 0,
          coverage: "measured",
          checkedAt: "2026-11-09T12:00:00.000Z",
          depth: 100,
          providerNote: null,
          mode: "live",
          locationCode: 2840,
          shareOfVoice: [],
          rows: [
            {
              keyword: "grass fed beef",
              device: "desktop",
              rank: null,
              previousRank: null,
              delta: null,
              url: null,
              organicCount: 10,
              serpTop: [{ rank: 1, domain: "other.example", url: "https://other.example" }],
              features: { aio: false, snippet: false, localPack: false, paa: false, aioCitedUrl: null },
            },
          ],
        },
      }),
    );
    expect(html).toContain("No mobile data yet");
    expect(html).toContain("Not in top 100");
    expect(html).toContain("other.example");
  });
});
