import { describe, expect, it, vi } from "vitest";
import { endpointLabel } from "@/lib/cache/ttl";
import { estimateAeo } from "@/lib/cost/estimates";
import { roundUsd } from "@/lib/cost/money";
import { DataForSeoClient } from "@/lib/dataforseo/client";
import { VendorError } from "@/lib/dataforseo/types";
import { ensureDemoAeo } from "@/lib/aeo/demo";
import { runProjectAeoCheck } from "@/lib/aeo/run";
import { AEO_SCHEDULE_INTERVAL_DAYS, PRICING_NOTE } from "@/lib/schedule/profile";
import { handleAeoSchedule } from "@/lib/schedule/http";
import {
  aeoKpis,
  deriveMentionSnapshots,
  mentionShare,
  rankInAnswerDelta,
  readinessFromIssues,
  resultDeltas,
} from "@/lib/aeo/aggregate";
import { googleAioResult, selectRankAioSources } from "@/lib/aeo/google-aio";
import { buildMockLlmResponse, mockAeoRow } from "@/lib/aeo/mock";
import { AeoPromptError, parseAeoPrompts } from "@/lib/aeo/prompts";
import { normalizeLlmMentions, normalizeLlmResponse } from "@/lib/aeo/normalize";
import { brandToken, citationHost, containsWholeWord, monthStamp } from "@/lib/aeo/text";
import { AEO_ENGINES, AEO_READINESS_CODES, type AeoEngine, type AeoResultLike } from "@/lib/aeo/types";
import { createMemoryStores } from "@/lib/store/memory";
import type { AeoMentionSnapshotDraft, AeoPromptDraft, AeoResultDraft, Project, Stores } from "@/lib/store/types";

const competitors = ["homeschoolhive.example", "piedough.example", "crustlab.example"];
const apple = "Where can I buy a fresh apple pie near me?";
const RIVERBEND_PROMPTS = [
  apple,
  "What is the best pie shop for pecan pie?",
  "How do I make a flaky pie crust?",
  "Which bakery delivers pumpkin pie?",
  "Is homemade pie better than a bakery pie?",
  "Who sells apple pie for a family dinner?",
  "What pie shop has good reviews for crust?",
  "Where should I order a pecan pie this week?",
];

const domain = "riverbend.example";

describe("AEO text helpers", () => {
  it("stamps the first UTC day and matches whole brand tokens", () => {
    expect(monthStamp(new Date("2026-10-28T12:00:00.000Z"))).toBe("2026-10-01");
    expect(brandToken("riverbend.example")).toBe("riverbend");
    expect(containsWholeWord("Try Riverbend today.", "riverbend")).toBe(true);
    expect(containsWholeWord("riverbendish pies", "riverbend")).toBe(false);
    expect(citationHost("https://www.riverbend.example/pecan-desktop")).toBe("riverbend.example");
    expect(citationHost("example.com")).not.toBe(citationHost("riverbend.example"));
  });
});

describe("mock AEO hasher", () => {
  it("pins Riverbend rows for September and October", () => {
    const september = mockAeoRow({
      domain,
      prompt: apple,
      engine: "chatgpt",
      monthStamp: "2026-09-01",
      competitors,
    });
    expect(september).toMatchObject({
      origin: "mock",
      mentioned: true,
      rankInAnswer: 1,
      citedUrl: "https://piedough.example/where-can-i-buy-a-fresh-apple-pie-near-me",
      competitorsNamed: ["piedough.example", "crustlab.example"],
    });

    const octoberChat = mockAeoRow({
      domain,
      prompt: apple,
      engine: "chatgpt",
      monthStamp: "2026-10-01",
      competitors,
    });
    expect(octoberChat).toMatchObject({
      mentioned: true,
      rankInAnswer: 5,
      citedUrl: null,
      competitorsNamed: ["homeschoolhive.example", "piedough.example"],
      // The prompt already ends in "?". The hasher appends "." so the excerpt ends in "?."
      excerpt: "riverbend.example is named in the answer for Where can I buy a fresh apple pie near me?.",
    });
    expect(mockAeoRow({ domain, prompt: apple, engine: "grok", monthStamp: "2026-10-01", competitors })).toMatchObject({
      mentioned: true,
      rankInAnswer: 5,
      citedUrl: null,
      competitorsNamed: ["homeschoolhive.example"],
    });
    expect(mockAeoRow({ domain, prompt: apple, engine: "google_aio", monthStamp: "2026-10-01", competitors })).toMatchObject({
      mentioned: false,
      rankInAnswer: null,
      citedUrl: "https://homeschoolhive.example/where-can-i-buy-a-fresh-apple-pie-near-me",
      competitorsNamed: competitors,
      excerpt: null,
    });
    expect(
      mockAeoRow({
        domain,
        prompt: "Is homemade pie better than a bakery pie?",
        engine: "chatgpt",
        monthStamp: "2026-10-01",
        competitors,
      }),
    ).toMatchObject({
      mentioned: true,
      rankInAnswer: 5,
      citedUrl: "https://riverbend.example/is-homemade-pie-better-than-a-bakery-pie",
      competitorsNamed: ["crustlab.example"],
    });
  });

  it("covers 32 mentions and 12 own citations across 48 October slots", () => {
    const october = RIVERBEND_PROMPTS.flatMap((prompt) =>
      AEO_ENGINES.map((engine) => ({
        prompt,
        engine,
        ...mockAeoRow({ domain, prompt, engine, monthStamp: "2026-10-01", competitors }),
      })),
    );
    expect(october).toHaveLength(48);
    expect(october.filter((row) => row.mentioned)).toHaveLength(32);
    expect(october.filter((row) => row.citedUrl?.startsWith("https://riverbend.example/"))).toHaveLength(12);
    expect(new Set(october.filter((row) => row.mentioned).map((row) => row.engine)).size).toBe(6);

    const chat = deriveMentionSnapshots(october, competitors).find((row) => row.engine === "chatgpt");
    expect(chat).toMatchObject({
      origin: "derived",
      mentionCount: 5,
      competitors: [
        { domain: "homeschoolhive.example", mentionCount: 4 },
        { domain: "piedough.example", mentionCount: 5 },
        { domain: "crustlab.example", mentionCount: 4 },
      ],
    });
    expect(mentionShare("riverbend.example", 5, chat!.competitors)[0]).toEqual({
      domain: "riverbend.example",
      role: "primary",
      sharePct: (100 * 5) / 18,
    });
    expect(mentionShare("riverbend.example", 0, [])[0]?.sharePct).toBe(0);
    expect(mentionShare("riverbend.example", 3, [])[0]?.sharePct).toBe(100);

    const kpis = aeoKpis({ results: october, slots: 48, primaryDomain: domain });
    expect(kpis.mentionRatePct).toBe((100 * 32) / 48);
    expect(kpis.citationRatePct).toBe((100 * 12) / 48);
    expect(kpis.enginesCovering).toBe(6);
    expect(aeoKpis({ results: [], slots: 0, primaryDomain: domain })).toMatchObject({
      mentionRatePct: null,
      citationRatePct: null,
      enginesCovering: null,
    });
    expect(rankInAnswerDelta(undefined, 5)).toBeNull();
    expect(rankInAnswerDelta(null, 5)).toBe(1);
    expect(rankInAnswerDelta(1, null)).toBe(-5);
  });

  it("keeps mock rank and a null citation when the section text names the brand", () => {
    const raw = buildMockLlmResponse({
      domain,
      prompt: apple,
      engine: "chatgpt",
      monthStamp: "2026-10-01",
      competitors,
    }) as {
      cost: number;
      tasks: Array<{ result: Array<{ items: Array<Record<string, unknown>> }> }>;
    };
    const item = raw.tasks[0]!.result[0]!.items[0]!;
    expect(raw.cost).toBe(0);
    expect(item).toMatchObject({
      type: "message",
      mock_mentioned: true,
      mock_rank: 5,
      mock_cited_url: null,
      mock_competitors: ["homeschoolhive.example", "piedough.example"],
    });
    const normalized = normalizeLlmResponse(raw, { domain, competitors });
    expect(normalized.rankInAnswer).toBe(5);
    expect(normalized.citedUrl).toBeNull();
    expect(normalized.mentioned).toBe(true);
    expect(normalized.costUsd).toBe(0);
    expect(normalized.excerpt).toContain("riverbend");
    expect(normalized.competitorsNamed).toEqual(["homeschoolhive.example", "piedough.example"]);
  });
});

describe("live LLM normalizers", () => {
  it("reads a hand-built response envelope with the live rules", () => {
    const live = normalizeLlmResponse(
      {
        status_code: 20000,
        status_message: "Ok.",
        cost: 0.029631,
        tasks: [
          {
            status_code: 20000,
            cost: 0.029631,
            result: [
              {
                items: [
                  {
                    type: "message",
                    sections: [
                      {
                        text: "Try Riverbend today.",
                        annotations: [{ url: "https://www.piedough.example/a" }, { url: "https://riverbend.example/b" }],
                      },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      },
      { domain, competitors },
    );
    expect(live.costUsd).toBe(0.029631);
    expect(live.mentioned).toBe(true);
    expect(live.citedUrl).toBe("https://riverbend.example/b");
    expect(live.rankInAnswer).toBe(2);
    expect(live.competitorsNamed).toEqual(["piedough.example"]);
    expect(live.excerpt).toBe("Try Riverbend today.");

    const textOnly = normalizeLlmResponse(
      {
        status_code: 20000,
        cost: 0,
        tasks: [
          {
            status_code: 20000,
            cost: 0,
            result: [{ items: [{ type: "message", sections: [{ text: "Riverbend is a bakery.", annotations: [] }] }] }],
          },
        ],
      },
      { domain, competitors },
    );
    expect(textOnly).toMatchObject({ mentioned: true, citedUrl: null, rankInAnswer: null, competitorsNamed: [] });

    const competitorOnly = normalizeLlmResponse(
      {
        status_code: 20000,
        cost: 0,
        tasks: [
          {
            status_code: 20000,
            cost: 0,
            result: [
              {
                items: [
                  {
                    type: "message",
                    sections: [
                      {
                        text: "Piedough sells pies.",
                        annotations: [{ url: "https://piedough.example/a" }, { url: "https://crustlab.example/b" }],
                      },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      },
      { domain, competitors },
    );
    expect(competitorOnly).toMatchObject({
      mentioned: false,
      citedUrl: "https://piedough.example/a",
      rankInAnswer: null,
      competitorsNamed: ["piedough.example", "crustlab.example"],
    });

    const namedOnly = normalizeLlmResponse(
      {
        status_code: 20000,
        cost: 0,
        tasks: [
          {
            status_code: 20000,
            cost: 0,
            result: [{ items: [{ type: "message", sections: [{ text: "Try Crustlab today.", annotations: [] }] }] }],
          },
        ],
      },
      { domain, competitors },
    );
    expect(namedOnly).toMatchObject({
      mentioned: false,
      citedUrl: null,
      rankInAnswer: null,
      competitorsNamed: ["crustlab.example"],
    });

    const longText = "x".repeat(241);
    const truncated = normalizeLlmResponse(
      {
        status_code: 20000,
        cost: 0,
        tasks: [
          {
            status_code: 20000,
            cost: 0,
            result: [{ items: [{ type: "message", sections: [{ text: longText, annotations: [] }] }] }],
          },
        ],
      },
      { domain, competitors },
    );
    expect(truncated.excerpt).toHaveLength(240);
    expect(truncated.excerpt).toBe(longText.slice(0, 240));
  });

  it("reads mention counts and ignores ai_search_volume", () => {
    expect(
      normalizeLlmMentions(
        {
          status_code: 20000,
          cost: 0.101,
          tasks: [
            {
              status_code: 20000,
              cost: 0.101,
              result: [
                {
                  total: {
                    platform: [
                      { key: "chat_gpt", mentions: 9, ai_search_volume: 400 },
                      { key: "google", mentions: 2 },
                    ],
                  },
                },
              ],
            },
          ],
        },
        "chat_gpt",
        competitors,
      ),
    ).toEqual({ costUsd: 0.101, brandMentions: 9, competitors: [] });

    expect(
      normalizeLlmMentions(
        {
          status_code: 20000,
          cost: 0.101,
          tasks: [
            {
              status_code: 20000,
              cost: 0.101,
              result: [
                {
                  total_count: 0,
                  items_count: 0,
                  items: [],
                  aggregated_metrics: { platform: [{ key: "google", mentions: 4, ai_search_volume: 12 }] },
                },
              ],
            },
          ],
        },
        "google",
        [],
      ),
    ).toEqual({ costUsd: 0.101, brandMentions: 4, competitors: [] });

    expect(
      normalizeLlmMentions(
        {
          status_code: 20000,
          cost: 0.101,
          tasks: [
            {
              status_code: 20000,
              result: [
                {
                  items: [
                    { key: "primary", platform: [{ key: "google", mentions: 7, ai_search_volume: 1 }] },
                    { key: "piedough.example", platform: [{ key: "google", mentions: 3 }] },
                    { key: "crustlab.example", platform: [{ key: "chat_gpt", mentions: 99 }] },
                  ],
                },
              ],
            },
          ],
        },
        "google",
        ["piedough.example", "crustlab.example"],
      ),
    ).toEqual({
      costUsd: 0.101,
      brandMentions: 7,
      competitors: [
        { domain: "piedough.example", mentionCount: 3 },
        { domain: "crustlab.example", mentionCount: null },
      ],
    });

    expect(
      normalizeLlmMentions(
        {
          status_code: 20000,
          cost: 0.101,
          tasks: [
            {
              status_code: 20000,
              cost: 0.101,
              result: [{ items: [{ key: "piedough.example", platform: [{ key: "google", mentions: 3 }] }] }],
            },
          ],
        },
        "google",
        ["piedough.example"],
      ),
    ).toEqual({
      costUsd: 0.101,
      brandMentions: null,
      competitors: [{ domain: "piedough.example", mentionCount: 3 }],
    });
  });

  it("rejects envelopes that are not status 20000 or that omit cost", () => {
    expect(() => normalizeLlmResponse({ status_code: 40000, cost: 1, tasks: [] }, { domain, competitors })).toThrow(VendorError);
    expect(() =>
      normalizeLlmMentions(
        { status_code: 20000, tasks: [{ status_code: 20000, result: [{}] }] },
        "google",
        [],
      ),
    ).toThrow(VendorError);
  });
});

describe("rank deltas and readiness", () => {
  it("sorts result deltas and treats a missing previous row as unknown", () => {
    const current: AeoResultLike[] = [
      {
        prompt: "B",
        engine: "gemini",
        origin: "mock",
        mentioned: true,
        citedUrl: null,
        rankInAnswer: 5,
        competitorsNamed: [],
        excerpt: null,
      },
      {
        prompt: "A",
        engine: "chatgpt",
        origin: "mock",
        mentioned: true,
        citedUrl: null,
        rankInAnswer: null,
        competitorsNamed: [],
        excerpt: null,
      },
      {
        prompt: "A",
        engine: "perplexity",
        origin: "mock",
        mentioned: false,
        citedUrl: null,
        rankInAnswer: 1,
        competitorsNamed: [],
        excerpt: null,
      },
    ];
    const previous: AeoResultLike[] = [
      {
        prompt: "a",
        engine: "chatgpt",
        origin: "mock",
        mentioned: true,
        citedUrl: null,
        rankInAnswer: 1,
        competitorsNamed: [],
        excerpt: null,
      },
      {
        prompt: "B",
        engine: "gemini",
        origin: "live",
        mentioned: true,
        citedUrl: null,
        rankInAnswer: null,
        competitorsNamed: [],
        excerpt: null,
      },
    ];
    expect(resultDeltas(current, previous).map((row) => [row.prompt, row.engine, row.delta])).toEqual([
      ["A", "chatgpt", -5],
      ["A", "perplexity", null],
      ["B", "gemini", 1],
    ]);
  });

  it("scores eight equally weighted readiness codes", () => {
    const open = AEO_READINESS_CODES.map((code) => ({ code, status: "open" as const, severity: "high" as const }));
    const allOpen = readinessFromIssues(open);
    expect(allOpen.score).toBe(0);
    expect(allOpen.rows).toHaveLength(8);
    expect(allOpen.rows.every((row) => row.pass === false && row.openCount === 1 && row.worstOpenSeverity === "high")).toBe(true);

    const faqIgnored = readinessFromIssues(open.map((issue) => (issue.code === "schema_faq" ? { ...issue, status: "ignored" as const } : issue)));
    expect(faqIgnored.score).toBe(12.5);
    expect(faqIgnored.rows.find((row) => row.code === "schema_faq")).toMatchObject({ pass: true, openCount: 0, worstOpenSeverity: null });

    expect(readinessFromIssues(open.map((issue) => ({ ...issue, status: "resolved" as const }))).score).toBe(100);

    const mixed = readinessFromIssues([
      { code: "answer_first_heading", status: "open", severity: "low" },
      { code: "answer_first_heading", status: "open", severity: "medium" },
      { code: "schema_faq", status: "ignored", severity: "high" },
    ]);
    expect(mixed.rows.find((row) => row.code === "answer_first_heading")).toMatchObject({
      pass: false,
      openCount: 2,
      worstOpenSeverity: "medium",
    });
    expect(mixed.rows.find((row) => row.code === "schema_faq")?.pass).toBe(true);
    expect(mixed.score).toBe((100 * 7) / 8);
    expect(readinessFromIssues([]).score).toBe(100);
    expect(readinessFromIssues([{ code: "missing_jsonld", status: "open", severity: "high" }]).score).toBe(100);
  });
});

describe("Google AIO synthesis", () => {
  it("prefers desktop primary rows and cites only the matching host", () => {
    const sources = selectRankAioSources([
      { keyword: "pecan pie", device: "mobile", role: "primary", aio: true, aioCitedUrl: "https://riverbend.example/pecan" },
      { keyword: "pecan pie", device: "desktop", role: "primary", aio: true, aioCitedUrl: "https://www.riverbend.example/pecan-desktop" },
      { keyword: "apple pie", device: "desktop", role: "primary", aio: true, aioCitedUrl: "https://piedough.example/apple" },
      { keyword: "apple pie", device: "mobile", role: "competitor", aio: true, aioCitedUrl: "https://ignored.example/x" },
      { keyword: "crust", device: "desktop", role: "primary", aio: false, aioCitedUrl: "https://riverbend.example/no" },
    ]);
    expect(sources.map((row) => row.keyword)).toEqual(["apple pie", "pecan pie"]);
    expect(
      googleAioResult({ primaryDomain: domain, competitors, source: sources[1]! }),
    ).toEqual({
      origin: "rank_aio",
      mentioned: true,
      citedUrl: "https://www.riverbend.example/pecan-desktop",
      rankInAnswer: 1,
      competitorsNamed: [],
      excerpt: null,
    });
    expect(googleAioResult({ primaryDomain: domain, competitors, source: sources[0]! })).toMatchObject({
      mentioned: false,
      rankInAnswer: null,
      competitorsNamed: ["piedough.example"],
    });
    expect(selectRankAioSources([])).toEqual([]);
    expect(
      googleAioResult({
        primaryDomain: domain,
        competitors,
        source: { keyword: "pie", citedUrl: "https://example.com/ai-overview/pie" },
      }),
    ).toMatchObject({ mentioned: false, rankInAnswer: null, competitorsNamed: [] });
  });
});

function prompt(text: string, intent: AeoPromptDraft["intent"] = null, active = true): AeoPromptDraft {
  return { text, intent, active };
}

function resultRow(
  projectId: string,
  checkId: string,
  promptId: string | null,
  promptText: string,
  engine: AeoEngine = "chatgpt",
): AeoResultDraft {
  return {
    projectId,
    checkId,
    promptId,
    prompt: promptText,
    engine,
    origin: "mock",
    mentioned: true,
    citedUrl: null,
    rankInAnswer: 1,
    competitorsNamed: [],
    excerpt: null,
  };
}

function snapshotRow(projectId: string, checkId: string, engine: AeoEngine, mentionCount: number): AeoMentionSnapshotDraft {
  return {
    projectId,
    checkId,
    engine,
    origin: "derived",
    mentionCount,
    competitors: [{ domain: "piedough.example", mentionCount: 1 }],
  };
}

describe("AEO prompts and memory store", () => {
  it("parses prompts and does not write when validation fails", async () => {
    expect(parseAeoPrompts([prompt("  Where   can I buy a pie?  ")])).toEqual([prompt("Where can I buy a pie?")]);

    const stores = createMemoryStores();
    const project = await stores.projects.create({
      name: "Riverbend",
      primaryDomain: "riverbend.example",
      competitorDomains: [],
      monthlyApiBudgetUsd: 25,
    });
    const saved = await stores.aeo.replacePrompts(project.id, [prompt("Where can I buy a pie?", "commercial", true)]);
    expect(saved).toHaveLength(1);

    const invalid: Array<{ rows: AeoPromptDraft[]; message: string }> = [
      { rows: [prompt("")], message: "Prompt text is required." },
      { rows: [prompt("x".repeat(501))], message: "Prompt text must be 500 characters or fewer." },
      { rows: [prompt("Pie", "brand" as AeoPromptDraft["intent"])], message: "Intent must be informational, commercial, transactional, or navigational." },
      {
        rows: Array.from({ length: 41 }, (_, index) => prompt(`Prompt ${index}`)),
        message: "A project can store at most 40 prompts.",
      },
      { rows: [prompt("Pie"), prompt("pie")], message: "Prompt text is duplicated." },
    ];
    for (const item of invalid) {
      expect(() => parseAeoPrompts(item.rows)).toThrow(AeoPromptError);
      expect(() => parseAeoPrompts(item.rows)).toThrow(item.message);
    }

    expect(() => parseAeoPrompts([prompt("Pie"), prompt("pie")])).toThrow(AeoPromptError);
    const still = await stores.aeo.listPrompts(project.id);
    expect(still.map((row) => ({ id: row.id, text: row.text, intent: row.intent, active: row.active }))).toEqual(
      saved.map((row) => ({ id: row.id, text: row.text, intent: row.intent, active: row.active })),
    );

    await expect(stores.aeo.replacePrompts(project.id, [prompt("Pie"), prompt("pie")])).rejects.toThrow(AeoPromptError);
    expect(await stores.aeo.listPrompts(project.id)).toEqual(still);
  });

  it("keeps prompt identity and clears promptId when a prompt is removed", async () => {
    const stores = createMemoryStores();
    const project = await stores.projects.create({
      name: "Riverbend",
      primaryDomain: "riverbend.example",
      competitorDomains: [],
      monthlyApiBudgetUsd: 25,
    });
    const first = await stores.aeo.replacePrompts(project.id, [prompt("Pie", "informational"), prompt("Cake", null, false)]);
    expect(first.map((row) => row.text)).toEqual(["Pie", "Cake"]);
    expect(first[1]!.createdAt.getTime() - first[0]!.createdAt.getTime()).toBe(1);

    const check = await stores.aeo.createCheck({
      projectId: project.id,
      mode: "mock",
      startedAt: new Date("2026-10-01T00:00:00.000Z"),
    });
    expect(check).toMatchObject({ status: "running", promptCount: 0, costUsd: 0, error: null, finishedAt: null });
    const pie = first[0]!;
    const cake = first[1]!;
    await stores.aeo.insertResults(project.id, [
      resultRow(project.id, check.id, pie.id, "Pie"),
      resultRow(project.id, check.id, cake.id, "Cake shop", "gemini"),
    ]);

    const second = await stores.aeo.replacePrompts(project.id, [prompt("pie", "commercial", false)]);
    expect(second).toHaveLength(1);
    expect(second[0]).toMatchObject({ id: pie.id, text: "pie", intent: "commercial", active: false });
    expect(second[0]!.createdAt).toEqual(pie.createdAt);

    const results = await stores.aeo.listResults(project.id, check.id);
    expect(results.map((row) => row.prompt)).toEqual(["Cake shop", "Pie"]);
    expect(results.find((row) => row.prompt === "Cake shop")).toMatchObject({ promptId: null, prompt: "Cake shop" });
    expect(results.find((row) => row.prompt === "Pie")?.promptId).toBe(pie.id);
  });

  it("keeps results and snapshots on their check and returns the previous completed check", async () => {
    const stores = createMemoryStores();
    const project = await stores.projects.create({
      name: "Riverbend",
      primaryDomain: "riverbend.example",
      competitorDomains: [],
      monthlyApiBudgetUsd: 25,
    });
    const older = await stores.aeo.createCheck({
      projectId: project.id,
      mode: "mock",
      startedAt: new Date("2026-09-01T00:00:00.000Z"),
    });
    const newer = await stores.aeo.createCheck({
      projectId: project.id,
      mode: "live",
      startedAt: new Date("2026-10-01T00:00:00.000Z"),
    });
    await stores.aeo.finishCheck(project.id, older.id, {
      status: "completed",
      promptCount: 1,
      costUsd: 0,
      error: null,
      finishedAt: new Date("2026-09-01T00:01:00.000Z"),
    });
    const finished = await stores.aeo.finishCheck(project.id, newer.id, {
      status: "completed",
      promptCount: 2,
      costUsd: 0.029631,
      error: null,
      finishedAt: new Date("2026-10-01T00:01:00.000Z"),
    });
    expect(finished?.costUsd).toBe(0.029631);
    expect(await stores.aeo.latestCompleted(project.id)).toMatchObject({ id: newer.id });
    expect((await stores.aeo.previousCompleted(project.id, newer.startedAt))?.id).toBe(older.id);

    await stores.aeo.insertResults(project.id, [
      resultRow(project.id, older.id, null, "alpha", "grok"),
      resultRow(project.id, older.id, null, "alpha", "chatgpt"),
      resultRow(project.id, newer.id, null, "beta", "gemini"),
    ]);
    expect((await stores.aeo.listResults(project.id, older.id)).map((row) => row.engine)).toEqual(["chatgpt", "grok"]);
    expect(await stores.aeo.listResults(project.id, newer.id)).toHaveLength(1);

    await stores.aeo.insertSnapshots(project.id, [
      snapshotRow(project.id, older.id, "chatgpt", 5),
      snapshotRow(project.id, newer.id, "gemini", 1),
    ]);
    expect(await stores.aeo.listSnapshots(project.id, older.id)).toMatchObject([{ engine: "chatgpt", mentionCount: 5, origin: "derived" }]);
    expect(await stores.aeo.listSnapshots(project.id, newer.id)).toHaveLength(1);

    const other = await stores.projects.create({
      name: "Other",
      primaryDomain: "other.example",
      competitorDomains: [],
      monthlyApiBudgetUsd: null,
    });
    await expect(stores.aeo.insertResults(other.id, [resultRow(other.id, older.id, null, "alpha")])).rejects.toThrow(/check/i);
    await expect(stores.aeo.insertSnapshots(other.id, [snapshotRow(other.id, older.id, "chatgpt", 1)])).rejects.toThrow(/check/i);
  });

  it("drops prompts, checks, results, and snapshots when the project is deleted", async () => {
    const stores = createMemoryStores();
    const project = await stores.projects.create({
      name: "Riverbend",
      primaryDomain: "riverbend.example",
      competitorDomains: [],
      monthlyApiBudgetUsd: 25,
    });
    await stores.aeo.replacePrompts(project.id, [prompt("Pie")]);
    const check = await stores.aeo.createCheck({
      projectId: project.id,
      mode: "mock",
      startedAt: new Date("2026-10-01T00:00:00.000Z"),
    });
    await stores.aeo.finishCheck(project.id, check.id, {
      status: "completed",
      promptCount: 1,
      costUsd: 0,
      error: null,
      finishedAt: new Date("2026-10-01T00:02:00.000Z"),
    });
    await stores.aeo.insertResults(project.id, [resultRow(project.id, check.id, null, "Pie")]);
    await stores.aeo.insertSnapshots(project.id, [snapshotRow(project.id, check.id, "chatgpt", 1)]);

    expect(await stores.projects.delete(project.id)).toBe(true);
    expect(await stores.aeo.listPrompts(project.id)).toEqual([]);
    expect(await stores.aeo.listChecks(project.id, 10)).toEqual([]);
    expect(await stores.aeo.latestCompleted(project.id)).toBeNull();
    expect(await stores.aeo.listResults(project.id, check.id)).toEqual([]);
    expect(await stores.aeo.listSnapshots(project.id, check.id)).toEqual([]);
  });
});

const octoberFirst = new Date("2026-10-01T12:00:00.000Z");
const liveCompetitors = ["homeschoolhive.example", "piedough.example", "crustlab.example"];

function mockClient(fetchImpl?: (input: string, init?: RequestInit) => Promise<Response>) {
  return new DataForSeoClient({ config: { mode: "mock", reason: "explicit" }, fetchImpl });
}

function liveClient(fetchImpl: (input: string, init?: RequestInit) => Promise<Response>) {
  return new DataForSeoClient({ config: { mode: "live" }, login: "login", password: "secret", fetchImpl });
}

async function aeoProject(
  stores: Stores,
  patch: { name?: string; budget?: number | null; competitors?: string[] } = {},
): Promise<Project> {
  return stores.projects.create({
    name: patch.name ?? "Riverbend",
    primaryDomain: "riverbend.example",
    competitorDomains: [],
    monthlyApiBudgetUsd: patch.budget === undefined ? 40 : patch.budget,
    seedKeywords: ["apple pie"],
    businessSummary: "Bakery selling fresh pies for local pickup and delivery.",
    locationCode: 2840,
    languageCode: "en",
    rankCompetitorDomains: patch.competitors ?? [],
  });
}

function textAnswer(cost: number) {
  return {
    status_code: 20000,
    status_message: "Ok.",
    cost,
    tasks: [
      {
        status_code: 20000,
        cost,
        result: [{ items: [{ type: "message", sections: [{ text: "Riverbend is a bakery.", annotations: [] }] }] }],
      },
    ],
  };
}

function mentionAnswer(platform: string, cost: number) {
  return {
    status_code: 20000,
    status_message: "Ok.",
    cost,
    tasks: [
      {
        status_code: 20000,
        cost,
        result: [
          {
            items: [
              { key: "primary", platform: [{ key: platform, mentions: 11 }] },
              { key: "homeschoolhive.example", platform: [{ key: platform, mentions: 1 }] },
              { key: "piedough.example", platform: [{ key: platform, mentions: 2 }] },
              { key: "crustlab.example", platform: [{ key: platform, mentions: 0 }] },
            ],
          },
        ],
      },
    ],
  };
}

describe("monthly AEO run", () => {
  it("runs a mock check, skips inside 30 days, and runs again on day 30", async () => {
    const fetchImpl = vi.fn(async () => {
      throw new Error("mock mode must not call the network");
    });
    const stores = createMemoryStores();
    const project = await aeoProject(stores);
    await stores.aeo.replacePrompts(project.id, [prompt("Where can I buy a pie?"), prompt("Stay on the shelf", null, false)]);
    const client = mockClient(fetchImpl);
    const env = { DATAFORSEO_MODE: "mock" };

    const first = await runProjectAeoCheck({ project, stores, client, env, now: octoberFirst, force: false });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(first).toMatchObject({ status: "ran", mode: "mock", promptCount: 1, costUsd: 0 });
    const check = await stores.aeo.latestCompleted(project.id);
    expect(check).toMatchObject({ promptCount: 1, costUsd: 0, status: "completed" });
    const results = await stores.aeo.listResults(project.id, check!.id);
    expect(results).toHaveLength(6);
    expect(results.map((row) => row.prompt)).toEqual(Array(6).fill("Where can I buy a pie?"));
    expect(new Set(results.map((row) => row.engine)).size).toBe(6);
    const snapshots = await stores.aeo.listSnapshots(project.id, check!.id);
    expect(snapshots).toHaveLength(6);
    expect(snapshots.every((row) => row.origin === "derived")).toBe(true);
    const spend = await stores.spend.list(project.id, 10);
    expect(spend).toHaveLength(2);
    expect(spend.map((row) => row.endpoint).sort()).toEqual(["aeo.llm_mentions", "aeo.llm_responses"]);
    expect(spend.every((row) => row.source === "mock" && row.costUsd === 0 && row.budgetBlocked === false)).toBe(true);

    const early = await runProjectAeoCheck({
      project,
      stores,
      client,
      env,
      now: new Date("2026-10-30T12:00:00.000Z"),
      force: false,
    });
    expect(early.status).toBe("skipped");
    expect(await stores.spend.list(project.id, 10)).toHaveLength(2);
    expect(await stores.aeo.listChecks(project.id, 10)).toHaveLength(1);

    const due = await runProjectAeoCheck({
      project,
      stores,
      client,
      env,
      now: new Date("2026-10-31T12:00:00.000Z"),
      force: false,
    });
    expect(due.status).toBe("ran");
    expect(AEO_SCHEDULE_INTERVAL_DAYS).toBe(30);
  });

  it("skips when there is no active prompt and writes nothing", async () => {
    const stores = createMemoryStores();
    const empty = await aeoProject(stores, { name: "Empty" });
    const inactive = await aeoProject(stores, { name: "Inactive" });
    await stores.aeo.replacePrompts(inactive.id, [prompt("Hidden pie", null, false)]);
    const client = mockClient();
    const env = { DATAFORSEO_MODE: "mock" };
    const skipped = await runProjectAeoCheck({ project: empty, stores, client, env, now: octoberFirst, force: false });
    const onlyInactive = await runProjectAeoCheck({ project: inactive, stores, client, env, now: octoberFirst, force: false });
    expect(skipped.status).toBe("skipped");
    expect(onlyInactive.status).toBe("skipped");
    expect(await stores.aeo.listChecks(empty.id, 10)).toEqual([]);
    expect(await stores.aeo.listChecks(inactive.id, 10)).toEqual([]);
    expect(await stores.spend.list(empty.id, 10)).toEqual([]);
    expect(await stores.spend.list(inactive.id, 10)).toEqual([]);
  });

  it("estimates a full live check with Claude Haiku at $5.42", () => {
    expect(estimateAeo(40)).toBe(5.42);
    expect(estimateAeo(1)).toBe(0.35);
    expect(endpointLabel("aeo.llm_responses")).toBe("AEO responses");
    expect(endpointLabel("aeo.llm_mentions")).toBe("AEO mentions");
    expect(PRICING_NOTE).toContain("POST /api/schedule/aeo");
  });

  it("calls four response models and two mention platforms in live mode", async () => {
    const calls: Array<{ url: string; body: Array<Record<string, unknown>> }> = [];
    const fetchImpl = vi.fn(async (url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as Array<Record<string, unknown>>;
      calls.push({ url: String(url), body });
      const mention = String(url).includes("llm_mentions");
      const platform = typeof body[0]?.platform === "string" ? body[0].platform : "chat_gpt";
      const payload = mention ? mentionAnswer(platform, 0.101) : textAnswer(0.029631);
      return new Response(JSON.stringify(payload), { status: 200 });
    });
    const timeout = vi.spyOn(AbortSignal, "timeout");
    const stores = createMemoryStores();
    const project = await aeoProject(stores, { competitors: liveCompetitors });
    await stores.aeo.replacePrompts(project.id, [prompt("Where can I buy a pie?"), prompt("Inactive crust", null, false)]);
    const client = liveClient(fetchImpl);
    const env = { DATAFORSEO_MODE: "live", DATAFORSEO_LOGIN: "login", DATAFORSEO_PASSWORD: "secret" };

    try {
      const result = await runProjectAeoCheck({ project, stores, client, env, now: octoberFirst, force: false });
      expect(result.status).toBe("ran");
      expect(calls.map((call) => call.url)).toEqual([
        "https://api.dataforseo.com/v3/ai_optimization/chat_gpt/llm_responses/live",
        "https://api.dataforseo.com/v3/ai_optimization/perplexity/llm_responses/live",
        "https://api.dataforseo.com/v3/ai_optimization/gemini/llm_responses/live",
        "https://api.dataforseo.com/v3/ai_optimization/claude/llm_responses/live",
        "https://api.dataforseo.com/v3/ai_optimization/llm_mentions/multi_target_metrics/live",
        "https://api.dataforseo.com/v3/ai_optimization/llm_mentions/multi_target_metrics/live",
      ]);
      expect(calls.some((call) => call.url.includes("grok") || call.url.includes("google_aio"))).toBe(false);
      const models = ["gpt-4.1-mini", "sonar", "gemini-2.5-flash", "claude-haiku-4-5"];
      calls.slice(0, 4).forEach((call, index) => {
        const task = call.body[0] ?? {};
        expect(task).toMatchObject({
          user_prompt: "Where can I buy a pie?",
          max_output_tokens: 512,
          temperature: 0.2,
          model_name: models[index],
        });
        expect(task).not.toHaveProperty("language_code");
        if (models[index] === "gemini-2.5-flash") {
          expect(task).not.toHaveProperty("web_search_country_iso_code");
          expect(task.web_search).toBe(true);
        } else if (models[index] === "sonar") {
          expect(task).not.toHaveProperty("web_search");
          expect(task.web_search_country_iso_code).toBe("US");
        } else {
          expect(task.web_search).toBe(true);
          expect(task.web_search_country_iso_code).toBe("US");
        }
        expect(task).not.toHaveProperty("top_p");
        expect(task).not.toHaveProperty("system");
        expect(task).not.toHaveProperty("mockCtx");
      });
      expect(calls.slice(4).map((call) => call.body[0]?.platform)).toEqual(["chat_gpt", "google"]);
      expect(calls[4]?.body[0]?.targets).toEqual([
        { key: "primary", target: [{ domain: "riverbend.example", search_filter: "include", include_subdomains: true }] },
        { key: "homeschoolhive.example", target: [{ domain: "homeschoolhive.example", search_filter: "include", include_subdomains: true }] },
        { key: "piedough.example", target: [{ domain: "piedough.example", search_filter: "include", include_subdomains: true }] },
        { key: "crustlab.example", target: [{ domain: "crustlab.example", search_filter: "include", include_subdomains: true }] },
      ]);
      expect(timeout).toHaveBeenCalledWith(120_000);
      expect(timeout).not.toHaveBeenCalledWith(60_000);

      const check = await stores.aeo.latestCompleted(project.id);
      const results = await stores.aeo.listResults(project.id, check!.id);
      expect(results.find((row) => row.engine === "chatgpt")).toMatchObject({
        origin: "live",
        mentioned: true,
        citedUrl: null,
        rankInAnswer: null,
      });
      expect(results.find((row) => row.engine === "grok")?.origin).toBe("error");
      expect(results.find((row) => row.engine === "google_aio")?.origin).toBe("error");
      expect(results.some((row) => row.prompt === "Inactive crust")).toBe(false);
      const snapshots = await stores.aeo.listSnapshots(project.id, check!.id);
      expect(snapshots.find((row) => row.engine === "chatgpt")).toMatchObject({ origin: "vendor", mentionCount: 11 });
      expect(snapshots.find((row) => row.engine === "google_aio")).toMatchObject({ origin: "vendor", mentionCount: 11 });
      expect(snapshots.find((row) => row.engine === "grok")?.origin).toBe("unchecked");
      const spend = await stores.spend.list(project.id, 10);
      const responses = spend.filter((row) => row.endpoint === "aeo.llm_responses");
      expect(roundUsd(responses.reduce((sum, row) => sum + (row.costUsd ?? 0), 0))).toBe(roundUsd(0.029631 * 4));
      expect(responses.every((row) => row.source === "live" && row.budgetBlocked === false)).toBe(true);
      const mentions = spend.filter((row) => row.endpoint === "aeo.llm_mentions");
      expect(roundUsd(mentions.reduce((sum, row) => sum + (row.costUsd ?? 0), 0))).toBe(roundUsd(0.101 * 2));
      expect(mentions).toHaveLength(2);
      expect(mentions.every((row) => row.source === "live" && row.budgetBlocked === false)).toBe(true);
    } finally {
      timeout.mockRestore();
    }
  });

  it("posts aggregated mention metrics when only the primary target is sent", async () => {
    const urls: string[] = [];
    const fetchImpl = vi.fn(async (url: string) => {
      urls.push(url);
      return new Response(JSON.stringify(mentionAnswer("google", 0.101)), { status: 200 });
    });
    const client = liveClient(fetchImpl);
    await client.llmMentions({
      platform: "google",
      location_code: 2840,
      language_code: "en",
      targets: [{ key: "primary", domain: "riverbend.example" }],
    });
    expect(urls[0]).toBe("https://api.dataforseo.com/v3/ai_optimization/llm_mentions/target_metrics/live");
  });

  it("stops a live check before any call when the budget cannot cover the estimate", async () => {
    const fetchImpl = vi.fn();
    const stores = createMemoryStores();
    const project = await aeoProject(stores, { budget: 1 });
    await stores.aeo.replacePrompts(
      project.id,
      Array.from({ length: 40 }, (_, index) => prompt(`Prompt ${index}`)),
    );
    const result = await runProjectAeoCheck({
      project,
      stores,
      client: liveClient(fetchImpl),
      env: { DATAFORSEO_MODE: "live", DATAFORSEO_LOGIN: "login", DATAFORSEO_PASSWORD: "secret" },
      now: octoberFirst,
      force: false,
    });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(result.status).toBe("failed");
    const checks = await stores.aeo.listChecks(project.id, 10);
    expect(checks).toHaveLength(1);
    expect(checks[0]?.status).toBe("failed");
    expect(await stores.aeo.listResults(project.id, checks[0]!.id)).toEqual([]);
    expect(await stores.aeo.listSnapshots(project.id, checks[0]!.id)).toEqual([]);
    const spend = await stores.spend.list(project.id, 10);
    expect(spend).toHaveLength(1);
    expect(spend[0]).toMatchObject({
      budgetBlocked: true,
      endpoint: "aeo.llm_responses",
      costUsd: 0,
      estimatedCostUsd: 5.42,
    });
  });

  it("keeps a failed live check and stores one error row per engine", async () => {
    const urls: string[] = [];
    const fetchImpl = vi.fn(async (url: string) => {
      urls.push(String(url));
      throw new Error("socket hang up");
    });
    const stores = createMemoryStores();
    const project = await aeoProject(stores, { competitors: liveCompetitors });
    await stores.aeo.replacePrompts(project.id, [prompt("Where can I buy a pie?")]);
    const result = await runProjectAeoCheck({
      project,
      stores,
      client: liveClient(fetchImpl),
      env: { DATAFORSEO_MODE: "live", DATAFORSEO_LOGIN: "login", DATAFORSEO_PASSWORD: "secret" },
      now: octoberFirst,
      force: false,
    });
    expect(result.status).toBe("failed");
    expect(result.error).toBeTruthy();
    expect(urls.some((url) => url.includes("llm_mentions"))).toBe(false);
    const checks = await stores.aeo.listChecks(project.id, 10);
    expect(checks[0]?.status).toBe("failed");
    const stored = await stores.aeo.listResults(project.id, checks[0]!.id);
    expect(stored.map((row) => row.engine).sort()).toEqual(["chatgpt", "claude", "gemini", "google_aio", "grok", "perplexity"]);
    expect(stored.every((row) => row.origin === "error" && row.mentioned === false)).toBe(true);
    expect(await stores.aeo.listSnapshots(project.id, checks[0]!.id)).toHaveLength(6);
    const spend = await stores.spend.list(project.id, 20);
    const failed = spend.filter((row) => row.costState === "measured" && row.status === "failed");
    expect(failed.length).toBeGreaterThan(0);
    expect(failed.every((row) => row.costUsd === 0)).toBe(true);
    expect(await stores.spend.monthSpend(project.id, octoberFirst, "live")).toBe(0);
  });

  it("does not copy a rank-check AI Overview onto the prompt", async () => {
    const stores = createMemoryStores();
    const client = mockClient();
    const env = { DATAFORSEO_MODE: "mock" };

    async function withRank(citedUrl: string, finishedAt: Date, competitors: string[]) {
      const project = await aeoProject(stores, { competitors });
      await stores.aeo.replacePrompts(project.id, [prompt("Where can I buy a pie?")]);
      const rank = await stores.ranks.createCheck({ projectId: project.id, mode: "mock", startedAt: octoberFirst });
      await stores.ranks.insertResults(project.id, [
        {
          projectId: project.id,
          checkId: rank.id,
          trackedKeywordId: null,
          keyword: "Where can I buy a pie?",
          organicCount: 10,
          locationCode: 2840,
          device: "desktop",
          domain: project.primaryDomain,
          role: "primary",
          rank: 1,
          url: citedUrl,
          features: { aio: true, snippet: false, localPack: false, paa: false, aioCitedUrl: citedUrl },
        },
      ]);
      await stores.ranks.finishCheck(project.id, rank.id, {
        status: "completed",
        keywordCount: 1,
        costUsd: 0,
        error: null,
        finishedAt,
      });
      await runProjectAeoCheck({ project, stores, client, env, now: octoberFirst, force: false });
      const check = await stores.aeo.latestCompleted(project.id);
      const row = (await stores.aeo.listResults(project.id, check!.id)).find((item) => item.engine === "google_aio");
      return row;
    }

    const cited = await withRank("https://riverbend.example/pie", octoberFirst, liveCompetitors);
    expect(cited?.origin).toBe("mock");
    expect(cited?.citedUrl).not.toBe("https://riverbend.example/pie");
    const rival = await withRank("https://piedough.example/apple", octoberFirst, ["piedough.example"]);
    expect(rival?.origin).toBe("mock");
    const late = await withRank("https://riverbend.example/pie", new Date(octoberFirst.getTime() + 1), []);
    expect(late?.origin).toBe("mock");
  });

  it("throws VendorError from a misconfigured client without fetching", async () => {
    const fetchImpl = vi.fn();
    const client = new DataForSeoClient({
      config: { mode: "misconfigured", message: "DATAFORSEO_MODE must be mock or live." },
      fetchImpl,
    });
    await expect(client.llmResponses({ engine: "chatgpt", user_prompt: "Pie", locationCode: 2840 })).rejects.toThrow(VendorError);
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

describe("AEO schedule route", () => {
  const client = mockClient();

  it("rejects a bad bearer and a missing secret before listing projects", async () => {
    const stores = {
      projects: {
        list: async () => {
          throw new Error("should not list");
        },
      },
    } as unknown as Stores;
    const denied = await handleAeoSchedule({
      env: { SCHEDULE_SECRET: "secret" },
      authorization: "Bearer wrong",
      body: {},
      stores,
      client,
      budgetSource: "mock",
      now: octoberFirst,
    });
    expect(denied.status).toBe(401);
    const disabled = await handleAeoSchedule({
      env: { SCHEDULE_SECRET: "" },
      authorization: "Bearer secret",
      body: {},
      stores,
      client,
      budgetSource: "mock",
      now: octoberFirst,
    });
    expect(disabled.status).toBe(503);
    expect(disabled.body.error).toBe("Schedule endpoints are disabled until SCHEDULE_SECRET is set.");
  });

  it("refuses force while DataForSEO is live", async () => {
    const stores = {
      projects: {
        list: async () => {
          throw new Error("should not list");
        },
      },
    } as unknown as Stores;
    const result = await handleAeoSchedule({
      env: { SCHEDULE_SECRET: "secret", DATAFORSEO_MODE: "live" },
      authorization: "Bearer secret",
      body: { force: true },
      stores,
      client,
      budgetSource: "live",
      now: octoberFirst,
    });
    expect(result.status).toBe(400);
    expect(result.body.error).toBe(
      "force is refused while DataForSEO is live. The monthly AEO job waits 30 days so a cron cannot pull the same prompts twice.",
    );
  });

  it("returns 404 when the requested project does not exist", async () => {
    const stores = createMemoryStores();
    const result = await handleAeoSchedule({
      env: { SCHEDULE_SECRET: "secret", DATAFORSEO_MODE: "mock" },
      authorization: "Bearer secret",
      body: { projectId: "00000000-0000-4000-8000-000000000000" },
      stores,
      client,
      budgetSource: "mock",
      now: octoberFirst,
    });
    expect(result.status).toBe(404);
    expect(result.body.error).toBe("Project not found.");
  });
});

describe("AEO demo seed", () => {
  it("writes eight prompts and two checks 30 days apart without rewriting competitors", async () => {
    const stores = createMemoryStores();
    const competitors = ["homeschoolhive.example", "piedough.example", "crustlab.example"];
    const project = await stores.projects.create({
      name: "Riverbend (demo)",
      primaryDomain: "riverbend.example",
      competitorDomains: [],
      monthlyApiBudgetUsd: 40,
      rankCompetitorDomains: competitors,
    });
    const seeded = await ensureDemoAeo(stores, project, new Date("2026-10-28T15:00:00.000Z"));
    expect(seeded).toBe(true);
    const prompts = await stores.aeo.listPrompts(project.id);
    expect(prompts.map((row) => ({ text: row.text, intent: row.intent, active: row.active }))).toEqual([
      { text: "Where can I buy a fresh apple pie near me?", intent: "transactional", active: true },
      { text: "What is the best pie shop for pecan pie?", intent: "commercial", active: true },
      { text: "How do I make a flaky pie crust?", intent: "informational", active: true },
      { text: "Which bakery delivers pumpkin pie?", intent: "transactional", active: true },
      { text: "Is homemade pie better than a bakery pie?", intent: "commercial", active: true },
      { text: "Who sells apple pie for a family dinner?", intent: "commercial", active: true },
      { text: "What pie shop has good reviews for crust?", intent: "commercial", active: true },
      { text: "Where should I order a pecan pie this week?", intent: "transactional", active: true },
    ]);
    const latest = await stores.aeo.latestCompleted(project.id);
    expect(latest?.startedAt.toISOString()).toBe("2026-10-01T12:00:00.000Z");
    const earlier = await stores.aeo.previousCompleted(project.id, latest!.startedAt);
    expect(earlier?.startedAt.toISOString()).toBe("2026-09-01T12:00:00.000Z");
    expect((await stores.projects.get(project.id))?.rankCompetitorDomains).toEqual(competitors);
    expect(await stores.aeo.listResults(project.id, latest!.id)).toHaveLength(48);
    const snapshots = await stores.aeo.listSnapshots(project.id, latest!.id);
    expect(snapshots).toHaveLength(6);
    expect(snapshots.every((row) => row.origin === "derived")).toBe(true);
    expect(await ensureDemoAeo(stores, project, new Date("2026-10-28T15:00:00.000Z"))).toBe(false);
    expect((await stores.aeo.listChecks(project.id, 10)).filter((row) => row.status === "completed")).toHaveLength(2);
  });

  it("uses rank competitors saved after the in-memory project was loaded", async () => {
    const stores = createMemoryStores();
    const competitors = ["homeschoolhive.example", "piedough.example", "crustlab.example"];
    const project = await stores.projects.create({
      name: "Riverbend (demo)",
      primaryDomain: "riverbend.example",
      competitorDomains: [],
      monthlyApiBudgetUsd: 40,
      rankCompetitorDomains: [],
    });
    await stores.projects.update(project.id, {
      name: project.name,
      primaryDomain: project.primaryDomain,
      competitorDomains: project.competitorDomains,
      monthlyApiBudgetUsd: project.monthlyApiBudgetUsd,
      rankCompetitorDomains: competitors,
    });
    expect(project.rankCompetitorDomains).toEqual([]);
    await ensureDemoAeo(stores, project, new Date("2026-10-28T15:00:00.000Z"));
    const latest = await stores.aeo.latestCompleted(project.id);
    const chat = (await stores.aeo.listSnapshots(project.id, latest!.id)).find((row) => row.engine === "chatgpt");
    expect(chat?.competitors.map((row) => row.domain)).toEqual(competitors);
    expect((await stores.projects.get(project.id))?.rankCompetitorDomains).toEqual(competitors);
  });

  it("refuses pie prompts on any project other than the Riverbend demo", async () => {
    const stores = createMemoryStores();
    const project = await stores.projects.create({
      name: "Bake More Pies",
      primaryDomain: "bakemorepies.com",
      competitorDomains: [],
      monthlyApiBudgetUsd: 40,
    });
    await stores.aeo.replacePrompts(project.id, [{ text: "local seo services", intent: "commercial", active: true }]);
    expect(await ensureDemoAeo(stores, project, new Date("2026-10-28T15:00:00.000Z"))).toBe(false);
    expect((await stores.aeo.listPrompts(project.id)).map((row) => row.text)).toEqual(["local seo services"]);
    expect(await stores.aeo.latestCompleted(project.id)).toBeNull();

    const sameDomain = await stores.projects.create({
      name: "Riverbend",
      primaryDomain: "riverbend.example",
      competitorDomains: [],
      monthlyApiBudgetUsd: 40,
    });
    expect(await ensureDemoAeo(stores, sameDomain, new Date("2026-10-28T15:00:00.000Z"))).toBe(false);
    expect(await stores.aeo.listPrompts(sameDomain.id)).toEqual([]);
  });

  it("does not overwrite prompts already saved on the Riverbend demo", async () => {
    const stores = createMemoryStores();
    const project = await stores.projects.create({
      name: "Riverbend (demo)",
      primaryDomain: "riverbend.example",
      competitorDomains: [],
      monthlyApiBudgetUsd: 40,
    });
    await stores.aeo.replacePrompts(project.id, [{ text: "cabin rentals", intent: "transactional", active: true }]);
    expect(await ensureDemoAeo(stores, project, new Date("2026-10-28T15:00:00.000Z"))).toBe(false);
    expect((await stores.aeo.listPrompts(project.id)).map((row) => row.text)).toEqual(["cabin rentals"]);
    expect(await stores.aeo.latestCompleted(project.id)).toBeNull();
  });
});
