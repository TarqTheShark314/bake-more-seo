import { describe, expect, it, vi } from "vitest";
import { normalizeAiMode } from "@/lib/aeo/ai-mode";
import { normalizeAiKeywordVolume } from "@/lib/aeo/keyword-volume";
import { AI_KEYWORD_VOLUME_ROW_USD, AI_KEYWORD_VOLUME_TASK_USD, AI_MODE_LIVE_ADVANCED_USD, estimateAiKeywordVolume, estimateAiMode, estimateLlmMentions, LLM_MENTIONS_ROW_USD, LLM_MENTIONS_TASK_USD } from "@/lib/aeo/pricing";
import { extraMentionPlatforms, MENTION_INDEX_CATALOG, platformCounts } from "@/lib/aeo/platforms";
import { promptKey } from "@/lib/aeo/call-window";
import { BOUGHT_UNSAVED, claimLedgerKeys, noteStaleClaimOnce, savedSurfaceAnswers } from "@/lib/aeo/claim-ledger";
import { mergeSurfaceRuns } from "@/lib/aeo/surface-view";
import { etMonthStart } from "@/lib/cache/ttl";
import { createMemoryStores } from "@/lib/store/memory";
import { collectAeoSurfaces, type SurfaceCaller } from "@/lib/aeo/surfaces";
import { normalizeVisibility } from "@/lib/aeo/visibility";
import { createDataForSeoClient, type FetchLike } from "@/lib/dataforseo/client";
import type { SurfaceProject } from "@/lib/aeo/surfaces";

const project: SurfaceProject = {
  primaryDomain: "riverbend.example",
  seedKeywords: ["soil test"],
  locationCode: 2840,
  languageCode: "en",
  monthlyApiBudgetUsd: null,
};

function caller(): SurfaceCaller & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    async googleAiMode() {
      calls.push("ai_mode");
      throw new Error("should not be called");
    },
    async aiKeywordVolume() {
      calls.push("volume");
      throw new Error("should not be called");
    },
    async visibilityOverview() {
      calls.push("visibility");
      throw new Error("should not be called");
    },
    async llmMentions() {
      calls.push("mentions");
      throw new Error("should not be called");
    },
  };
}

describe("AEO paid surfaces", () => {
  it("prices the published live calls and does not invent a third mention platform", () => {
    expect(AI_MODE_LIVE_ADVANCED_USD).toBe(0.004);
    expect(estimateAiMode(2)).toBe(0.008);
    expect(estimateAiKeywordVolume(3)).toBe(AI_KEYWORD_VOLUME_TASK_USD + 3 * AI_KEYWORD_VOLUME_ROW_USD);
    expect(estimateLlmMentions(1)).toBe(LLM_MENTIONS_TASK_USD + LLM_MENTIONS_ROW_USD);
    expect(extraMentionPlatforms()).toEqual([]);
    expect(MENTION_INDEX_CATALOG.filter((row) => row.support === "supported").map((row) => row.platform)).toEqual(["chat_gpt", "google"]);
  });

  it("leaves every surface off and makes no provider call when flags are unset", async () => {
    const client = caller();
    const rows = await collectAeoSurfaces({
      env: {},
      config: { mode: "live" },
      project,
      prompts: [{ text: "how do I test soil", active: true }],
      monthSpendUsd: 0,
      client,
    });
    expect(client.calls).toEqual([]);
    expect(rows.map((row) => row.status)).toEqual(["off", "off", "off", "off"]);
    expect(rows.find((row) => row.kind === "ai_mode")?.summary).toMatchObject({ engine: "google_ai_mode", separateFrom: "google_aio" });
    expect(rows.every((row) => row.costUsd === null && row.costState === "none" && row.charge === null)).toBe(true);
    expect(rows.find((row) => row.kind === "keyword_volume")?.summary).toEqual({ keywords: ["soil test"] });
  });

  it("keeps a missing AI Mode cost and a checked empty answer", () => {
    const missing = normalizeAiMode(
      {
        status_code: 20000,
        tasks: [
          {
            status_code: 20000,
            result: [{ items: [{ type: "ai_overview", markdown: "Riverbend keeps field notes.", references: [] }] }],
          },
        ],
      },
      { prompt: "field notes", domain: "riverbend.example" },
    );
    expect(missing.costUsd).toBeNull();
    expect(missing.prompts[0]).toMatchObject({ answer: "present", mentioned: true });

    const empty = normalizeAiMode(
      { status_code: 20000, cost: 0.004, tasks: [{ status_code: 20000, cost: 0.004, result: [{ items: [] }] }] },
      { prompt: "field notes", domain: "riverbend.example" },
    );
    expect(empty.prompts[0]?.answer).toBe("none");
    expect(empty.prompts[0]?.mentioned).toBe(false);
    expect(empty.prompts[0]?.reason).toMatch(/checked/);
  });

  it("does not turn a missing keyword volume or platform total into zero", () => {
    const volume = normalizeAiKeywordVolume(
      {
        status_code: 20000,
        cost: 0.0101,
        tasks: [{ status_code: 20000, cost: 0.0101, result: [{ items: [{ keyword: "soil test" }] }] }],
      },
      ["soil test", "absent"],
    );
    expect(volume.rows.map((row) => row.aiSearchVolume)).toEqual([null, null]);
    expect(volume.rows.every((row) => row.state === "unknown")).toBe(true);

    const visibility = normalizeVisibility(
      { status_code: 20000, cost: 0.101, tasks: [{ status_code: 20000, cost: 0.101, result: [{ total: {} }] }] },
      "riverbend.example",
    );
    expect(visibility.measured).toBe(false);
    expect(visibility.platforms.every((row) => row.state === "unknown")).toBe(true);

    expect(platformCounts([{ key: "google", mentions: 4 }], ["google", "chat_gpt"])).toEqual([
      { platform: "google", state: "known", mentions: 4 },
      { platform: "chat_gpt", state: "unknown", reason: "The response had no mentions value for chat_gpt." },
    ]);
  });

  it("calls AI Mode, keyword volume, and visibility only when those flags are on", async () => {
    const fetchImpl = vi.fn<FetchLike>(async (url: string) => {
      const payload = String(url).includes("ai_mode")
        ? {
            status_code: 20000,
            cost: 0.004,
            tasks: [
              {
                status_code: 20000,
                cost: 0.004,
                result: [
                  {
                    items: [
                      {
                        type: "ai_overview",
                        markdown: "A riverbend note.",
                        references: [{ url: "https://riverbend.example/notes", domain: "riverbend.example", title: "Notes" }],
                      },
                    ],
                  },
                ],
              },
            ],
          }
        : String(url).includes("keywords_search_volume")
          ? {
              status_code: 20000,
              cost: 0.0101,
              tasks: [{ status_code: 20000, cost: 0.0101, result: [{ items: [{ keyword: "soil test", ai_search_volume: 80 }] }] }],
            }
          : {
              status_code: 20000,
              cost: 0.101,
              tasks: [
                {
                  status_code: 20000,
                  cost: 0.101,
                  result: [{ total: { platform: [{ key: "google", mentions: 3 }, { key: "chat_gpt", mentions: 1 }] } }],
                },
              ],
            };
      return new Response(JSON.stringify(payload), { status: 200 });
    });
    const client = createDataForSeoClient(
      { DATAFORSEO_MODE: "live", DATAFORSEO_LOGIN: "login", DATAFORSEO_PASSWORD: "secret" },
      fetchImpl,
    );
    const rows = await collectAeoSurfaces({
      env: {
        AEO_AI_MODE_ENABLED: "1",
        AEO_AI_KEYWORD_VOLUME_ENABLED: "1",
        AEO_VISIBILITY_ENABLED: "1",
        AEO_MENTION_INDEX_ENABLED: "1",
      },
      config: { mode: "live" },
      project,
      prompts: [{ text: "how do I test soil", active: true }],
      monthSpendUsd: 0,
      client,
      domain: "other.example",
    });
    const urls = fetchImpl.mock.calls.map((call) => String(call[0]));
    expect(urls.some((url) => url.endsWith("/serp/google/ai_mode/live/advanced"))).toBe(true);
    expect(urls.some((url) => url.includes("/serp/google/organic/"))).toBe(false);
    expect(urls.some((url) => url.endsWith("/ai_keyword_data/keywords_search_volume/live"))).toBe(true);
    expect(urls.filter((url) => url.endsWith("/llm_mentions/target_metrics/live"))).toHaveLength(1);
    const bodies = fetchImpl.mock.calls.map((call) => {
      const init = call[1] as { body?: string } | undefined;
      return JSON.parse(String(init?.body)) as Array<Record<string, unknown>>;
    });
    const aiModeBody = bodies.find((body) => body[0]?.keyword === "how do I test soil");
    expect(aiModeBody?.[0]?.calculate_rectangles).toBeUndefined();
    expect(rows.find((row) => row.kind === "ai_mode")).toMatchObject({ status: "ok", costUsd: 0.004, costState: "known" });
    expect(rows.find((row) => row.kind === "keyword_volume")).toMatchObject({ status: "ok", costUsd: 0.0101 });
    expect(rows.find((row) => row.kind === "visibility")).toMatchObject({ status: "ok", target: "other.example", costUsd: 0.101 });
    expect(rows.find((row) => row.kind === "mention_index")?.status).toBe("unsupported");
    expect(urls.some((url) => url.includes("llm_mentions") && url.includes("search"))).toBe(false);
  });

  it("reserves the estimate when AI Mode omits cost and skips a call with no seeds", async () => {
    const client = caller();
    client.googleAiMode = async () => ({
      status_code: 20000,
      tasks: [{ status_code: 20000, result: [{ items: [{ type: "ai_overview", markdown: "Riverbend.", references: [] }] }] }],
    });
    const rows = await collectAeoSurfaces({
      env: { AEO_AI_MODE_ENABLED: "1", AEO_AI_KEYWORD_VOLUME_ENABLED: "1" },
      config: { mode: "live" },
      project: { ...project, seedKeywords: [] },
      prompts: [{ text: "how do I test soil", active: true }],
      monthSpendUsd: 0,
      client,
    });
    const aiMode = rows.find((row) => row.kind === "ai_mode");
    expect(aiMode?.costUsd).toBeNull();
    expect(aiMode?.costState).toBe("reserved");
    expect(aiMode?.charge?.costUsd).toBe(0.004);
    expect(rows.find((row) => row.kind === "keyword_volume")).toMatchObject({
      status: "error",
      costUsd: null,
      charge: null,
    });
    expect(client.calls).not.toContain("volume");
  });

  it("does not call a provider when the budget cannot cover the estimate", async () => {
    const client = caller();
    const rows = await collectAeoSurfaces({
      env: { AEO_VISIBILITY_ENABLED: "1" },
      config: { mode: "live" },
      project: { ...project, monthlyApiBudgetUsd: 0 },
      prompts: [],
      monthSpendUsd: 0,
      client,
    });
    expect(client.calls).toEqual([]);
    expect(rows.find((row) => row.kind === "visibility")).toMatchObject({ status: "blocked", costUsd: null, charge: { budgetBlocked: true, costUsd: 0 } });
  });

  it("sends an extra mention platform only when the catalog marks it supported", async () => {
    const calls: string[] = [];
    const client: SurfaceCaller = {
      async googleAiMode() {
        return {};
      },
      async aiKeywordVolume() {
        return {};
      },
      async visibilityOverview() {
        return {};
      },
      async llmMentions(task) {
        calls.push(task.platform);
        return {
          status_code: 20000,
          cost: 0.101,
          tasks: [{ status_code: 20000, cost: 0.101, result: [{ total: { platform: [{ key: task.platform, mentions: 2 }] } }] }],
        };
      },
    };
    const rows = await collectAeoSurfaces({
      env: { AEO_MENTION_INDEX_ENABLED: "1" },
      config: { mode: "live" },
      project,
      prompts: [],
      monthSpendUsd: 0,
      client,
      catalog: [
        { platform: "chat_gpt", label: "ChatGPT", support: "supported", inMonthlyCheck: true, reason: null },
        { platform: "perplexity", label: "Perplexity", support: "supported", inMonthlyCheck: false, reason: null },
      ],
    });
    expect(calls).toEqual(["perplexity"]);
    expect(rows.find((row) => row.kind === "mention_index")?.status).toBe("ok");
  });

  it("uses fixtures in mock mode and does not open a network request", async () => {
    const fetchImpl = vi.fn();
    const client = createDataForSeoClient({ DATAFORSEO_MODE: "mock" }, fetchImpl);
    const rows = await collectAeoSurfaces({
      env: { AEO_AI_MODE_ENABLED: "1", AEO_VISIBILITY_ENABLED: "1", AEO_AI_KEYWORD_VOLUME_ENABLED: "1" },
      config: { mode: "mock", reason: "explicit" },
      project,
      prompts: [{ text: "how do I test soil", active: true }],
      monthSpendUsd: 0,
      client,
    });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(rows.find((row) => row.kind === "ai_mode")?.mode).toBe("mock");
    expect(rows.find((row) => row.kind === "visibility")?.costState).toBe("known");
    expect(rows.find((row) => row.kind === "keyword_volume")?.status).toBe("ok");
  });

  it("saves each AI Mode call immediately and skips a prompt already saved this month", async () => {
    const client = caller();
    client.googleAiMode = async () => {
      client.calls.push("ai_mode");
      return {
        status_code: 20000,
        cost: 0.004,
        tasks: [{ status_code: 20000, result: [{ items: [{ type: "ai_overview", markdown: "Riverbend.", references: [] }] }] }],
      };
    };
    const saves: string[] = [];
    const rows = await collectAeoSurfaces({
      env: { AEO_AI_MODE_ENABLED: "1" },
      config: { mode: "live" },
      project,
      prompts: [
        { text: "already saved", active: true },
        { text: "how do I test soil", active: true },
      ],
      monthSpendUsd: 0,
      client,
      purchase: {
        now: () => 0,
        deadlineAt: 200_000,
        saved: (engine, key) => engine === "google_ai_mode" && key === "already saved",
        claim: async () => "claimed",
        save: async (row) => {
          saves.push(row.key);
        },
      },
    });
    expect(client.calls.filter((call) => call === "ai_mode")).toHaveLength(1);
    expect(saves).toEqual(["how do i test soil"]);
    expect(rows.find((row) => row.kind === "ai_mode")?.charge).toBeNull();
  });

  it("does not start an AI Mode call when the window cannot hold it", async () => {
    const client = caller();
    client.googleAiMode = async () => {
      client.calls.push("bought");
      return { status_code: 20000, cost: 0.004, tasks: [{ status_code: 20000, result: [{ items: [] }] }] };
    };
    await collectAeoSurfaces({
      env: { AEO_AI_MODE_ENABLED: "1" },
      config: { mode: "live" },
      project,
      prompts: [{ text: "how do I test soil", active: true }],
      monthSpendUsd: 0,
      client,
      purchase: {
        now: () => 0,
        deadlineAt: 0,
        saved: () => false,
        claim: async () => "claimed",
        save: async () => undefined,
      },
    });
    expect(client.calls).not.toContain("bought");
  });

  it("shows the first click's AI Mode answer on the second click", async () => {
    const client = caller();
    let calls = 0;
    client.googleAiMode = async () => {
      calls += 1;
      client.calls.push("ai_mode");
      return {
        status_code: 20000,
        cost: 0.004,
        tasks: [{ status_code: 20000, result: [{ items: [{ type: "ai_overview", markdown: "Riverbend pies.", references: [] }] }] }],
      };
    };
    const saved = new Map<string, unknown>();
    const purchase = {
      now: () => 0,
      deadlineAt: 200_000,
      saved: (engine: string, key: string) => saved.has(`${engine}|${key}`),
      recall: (engine: string, key: string) => saved.get(`${engine}|${key}`),
      claim: async () => "claimed" as const,
      save: async (row: { engine: string; key: string; result?: unknown }) => {
        saved.set(`${row.engine}|${row.key}`, row.result);
      },
    };
    const first = await collectAeoSurfaces({
      env: { AEO_AI_MODE_ENABLED: "1" },
      config: { mode: "live" },
      project,
      prompts: [{ text: "how do I test soil", active: true }],
      monthSpendUsd: 0,
      client,
      purchase,
    });
    const second = await collectAeoSurfaces({
      env: { AEO_AI_MODE_ENABLED: "1" },
      config: { mode: "live" },
      project,
      prompts: [{ text: "how do I test soil", active: true }],
      monthSpendUsd: 0,
      client,
      purchase,
    });
    expect(calls).toBe(1);
    const secondPrompts = (second.find((row) => row.kind === "ai_mode")?.summary as { prompts?: Array<{ answer?: string; reason?: string | null }> }).prompts ?? [];
    expect(secondPrompts[0]?.answer).toBe("present");
    expect(secondPrompts[0]?.reason ?? "").not.toContain("Already saved");
    const stored = saved.get("google_ai_mode|how do i test soil");
    const thin = {
      id: "thin",
      projectId: "p",
      kind: "ai_mode" as const,
      status: "ok" as const,
      mode: "live" as const,
      target: "how do i test soil",
      costUsd: 0.004,
      costState: "known" as const,
      summary: { engine: "google_ai_mode", prompt: "how do i test soil", result: stored, prompts: [stored] },
      error: null,
      createdAt: new Date("2026-10-01T12:00:00.000Z"),
    };
    const hiding = {
      ...thin,
      id: "hiding",
      status: "error" as const,
      summary: { prompts: [{ prompt: "how do I test soil", answer: "not_checked", reason: "Already saved this month. This prompt was not bought again." }] },
      error: "Already saved this month. This prompt was not bought again.",
      createdAt: new Date("2026-10-01T12:05:00.000Z"),
    };
    const merged = mergeSurfaceRuns([hiding, thin]);
    const shown = merged.get("ai_mode");
    const prompts = (shown?.summary as { prompts?: Array<{ answer?: string }> }).prompts ?? [];
    expect(prompts[0]?.answer).toBe("present");
    expect(shown?.error).toBeNull();
    expect(first.find((row) => row.kind === "ai_mode")?.charge).toBeNull();
  });

  it("hides last month's answers and writes one unknown row for a stale claim", async () => {
    const monthStart = new Date("2026-10-01T00:00:00.000Z");
    const lastMonth = {
      id: "old",
      projectId: "p",
      kind: "ai_mode" as const,
      status: "ok" as const,
      mode: "live" as const,
      target: "old prompt",
      costUsd: 0.004,
      costState: "known" as const,
      summary: { prompts: [{ prompt: "old prompt", answer: "present" }] },
      error: null,
      createdAt: new Date("2026-09-15T12:00:00.000Z"),
    };
    const current = { ...lastMonth, id: "new", target: "new prompt", summary: { prompts: [{ prompt: "new prompt", answer: "present" }] }, createdAt: new Date("2026-10-02T12:00:00.000Z") };
    const merged = mergeSurfaceRuns([lastMonth, current], monthStart);
    const prompts = (merged.get("ai_mode")?.summary as { prompts?: Array<{ prompt?: string }> }).prompts ?? [];
    expect(prompts.map((row) => row.prompt)).toEqual(["new prompt"]);

    const stores = createMemoryStores();
    const project = await stores.projects.create({
      name: "Riverbend",
      primaryDomain: "riverbend.example",
      competitorDomains: [],
      monthlyApiBudgetUsd: null,
      seedKeywords: ["pies"],
      businessSummary: "Sells pies.",
      locationCode: 2840,
      languageCode: "en",
    });
    const filler = Array.from({ length: 201 }, (_unused, index) => ({
      projectId: project.id,
      kind: "keyword_volume" as const,
      status: "ok" as const,
      mode: "live" as const,
      target: `seed ${index}`,
      costUsd: 0.01,
      costState: "known" as const,
      summary: { engine: "keyword_volume", prompt: `seed ${index}`, result: { rows: [] } },
      error: null,
      createdAt: new Date("2026-10-03T12:00:00.000Z"),
    }));
    await stores.aeo.insertSurfaceRuns(project.id, filler);
    await stores.aeo.insertSurfaceRuns(project.id, [
      {
        projectId: project.id,
        kind: "ai_mode",
        status: "ok",
        mode: "live",
        target: "how do i test soil",
        costUsd: 0.004,
        costState: "known",
        summary: { engine: "google_ai_mode", prompt: "how do i test soil", result: { prompt: "how do I test soil", answer: "present" } },
        error: null,
        createdAt: new Date("2026-10-04T12:00:00.000Z"),
      },
    ]);
    const found = await stores.aeo.listSurfaceRunsSince(project.id, etMonthStart(new Date("2026-10-15T12:00:00.000Z")), ["ai_mode"]);
    expect(found).toHaveLength(1);
    expect(found[0]?.target).toBe("how do i test soil");

    const noted = claimLedgerKeys([]);
    const write = async () => {
      await stores.aeo.insertSurfaceRuns(project.id, [
        {
          projectId: project.id,
          kind: "ai_mode",
          status: "error",
          mode: "live",
          target: "pie",
          costUsd: null,
          costState: "unknown",
          summary: { claimLedger: true, engine: "google_ai_mode", prompt: "pie" },
          error: "A previous attempt may have been billed. This prompt was not bought again.",
          createdAt: new Date("2026-10-05T12:00:00.000Z"),
        },
      ]);
      await stores.spend.record({
        projectId: project.id,
        endpoint: "aeo.ai_mode",
        cacheHit: false,
        stale: false,
        budgetBlocked: false,
        costUsd: null,
        estimatedCostUsd: 0.004,
        source: "live",
        error: "A previous attempt may have been billed. This prompt was not bought again.",
        createdAt: new Date("2026-10-05T12:00:00.000Z"),
      });
    };
    await noteStaleClaimOnce({ noted, engine: "google_ai_mode", prompt: "pie", write });
    const reloaded = claimLedgerKeys(await stores.aeo.listSurfaceRunsSince(project.id, etMonthStart(new Date("2026-10-15T12:00:00.000Z")), ["ai_mode"]));
    await noteStaleClaimOnce({ noted: reloaded, engine: "google_ai_mode", prompt: "pie", write });
    const spend = await stores.spend.list(project.id, 10);
    expect(spend.filter((row) => row.costUsd === null)).toHaveLength(1);
    const answers = savedSurfaceAnswers([
      { summary: { claimLedger: true, engine: "google_ai_mode", prompt: "pie" } },
      { summary: { engine: "google_ai_mode", prompt: "how do i test soil", result: { prompt: "how do I test soil", answer: "present" } } },
    ]);
    expect(answers.saved.has("google_ai_mode|pie")).toBe(false);
    expect(answers.saved.has("google_ai_mode|how do i test soil")).toBe(true);
    const empty = savedSurfaceAnswers([
      { summary: { engine: "google_ai_mode", prompt: "bare", result: null } },
    ]);
    expect(empty.saved.has("google_ai_mode|bare")).toBe(true);
    expect(empty.stored.has("google_ai_mode|bare")).toBe(false);
  });

  it("does not treat a stale claim marker as a saved answer and does not buy it again", async () => {
    const client = caller();
    client.googleAiMode = async () => {
      client.calls.push("bought");
      return { status_code: 20000, cost: 0.004, tasks: [{ status_code: 20000, result: [{ items: [] }] }] };
    };
    const rows = await collectAeoSurfaces({
      env: { AEO_AI_MODE_ENABLED: "1" },
      config: { mode: "live" },
      project,
      prompts: [{ text: "how do I test soil", active: true }],
      monthSpendUsd: 0,
      client,
      purchase: {
        now: () => 0,
        deadlineAt: 200_000,
        saved: () => false,
        claim: async () => "owned",
        save: async () => undefined,
        held: async () => undefined,
      },
    });
    expect(client.calls).not.toContain("bought");
    const prompts = (rows.find((row) => row.kind === "ai_mode")?.summary as { prompts?: Array<{ reason?: string | null }> }).prompts ?? [];
    expect(prompts[0]?.reason).toBe(BOUGHT_UNSAVED);
    expect(prompts[0]?.reason ?? "").not.toContain("Already saved");
  });

  it("treats a saved empty answer as already bought and does not reserve another unknown charge", async () => {
    const client = caller();
    client.googleAiMode = async () => {
      client.calls.push("bought");
      return { status_code: 20000, cost: 0.004, tasks: [{ status_code: 20000, result: [{ items: [] }] }] };
    };
    const held = vi.fn();
    const answers = savedSurfaceAnswers([{ summary: { engine: "google_ai_mode", prompt: promptKey("how do I test soil"), result: null } }]);
    await collectAeoSurfaces({
      env: { AEO_AI_MODE_ENABLED: "1" },
      config: { mode: "live" },
      project,
      prompts: [{ text: "how do I test soil", active: true }],
      monthSpendUsd: 0,
      client,
      purchase: {
        now: () => 0,
        deadlineAt: 200_000,
        saved: (engine, key) => answers.saved.has(`${engine}|${key}`),
        claim: async () => "owned",
        save: async () => undefined,
        held,
      },
    });
    expect(client.calls).not.toContain("bought");
    expect(held).not.toHaveBeenCalled();
  });
});
