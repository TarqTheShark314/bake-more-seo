import { describe, expect, it, vi } from "vitest";
import { promptKey } from "@/lib/aeo/call-window";
import { runProjectAeoCheck } from "@/lib/aeo/run";
import { LLM_RESPONSE_ENGINES } from "@/lib/aeo/types";
import { generateContentBrief } from "@/lib/content/brief";
import { CONTENT_LLM_RESERVE_USD, mockOverlay } from "@/lib/content/llm";
import { buildSkeleton } from "@/lib/content/skeleton";
import { DataForSeoClient } from "@/lib/dataforseo/client";
import { DEFAULT_MARKET } from "@/lib/markets";
import { createMemoryStores } from "@/lib/store/memory";

const now = new Date("2026-11-02T15:00:00.000Z");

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

async function project() {
  const stores = createMemoryStores();
  const created = await stores.projects.create({
    name: "Riverbend",
    primaryDomain: "riverbend.example",
    competitorDomains: [],
    monthlyApiBudgetUsd: 40,
    seedKeywords: ["apple pie"],
    businessSummary: "Bakery selling fresh pies for local pickup and delivery.",
    locationCode: 2840,
    languageCode: "en",
  });
  return { stores, created };
}

function briefCtx(
  stores: ReturnType<typeof createMemoryStores>,
  fetchImpl: (input: string, init?: RequestInit) => Promise<Response>,
) {
  return {
    stores,
    client: new DataForSeoClient({
      config: { mode: "mock", reason: "explicit" },
      fetchImpl: async () => new Response("serp must stay on the mock client", { status: 500 }),
    }),
    budgetSource: "live" as const,
    now,
    fetchRivals: async () => [],
    env: { DATAFORSEO_MODE: "live", CONTENT_LLM_API_KEY: "sk-test", CONTENT_LLM_PROVIDER: "openai" },
    fetchImpl,
  };
}

describe("content LLM ledger", () => {
  it("records a measured row when the model returns a cost", async () => {
    const { stores, created } = await project();
    const skeleton = buildSkeleton({ keyword: "apple pie", paa: [], pages: [], wordCounts: [], fleschScores: [] });
    const result = await generateContentBrief(briefCtx(stores, async () => new Response(JSON.stringify({
      cost: 0.03,
      choices: [{ message: { content: JSON.stringify(mockOverlay({ keyword: "apple pie", paa: [], rivals: [], skeleton })) } }],
    }), { status: 200 })), { projectId: created.id, keyword: "apple pie", market: DEFAULT_MARKET, refresh: true });
    expect(result.error).toBeNull();
    const rows = (await stores.spend.list(created.id, 10)).filter((row) => row.endpoint === "content.llm");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ status: "ok", costUsd: 0.03, provider: "content-llm", source: "live" });
    expect(rows[0]?.paramsHash).toBeTruthy();
  });

  it("records an unknown failed row after the request is sent and the provider rejects it", async () => {
    const { stores, created } = await project();
    const result = await generateContentBrief(briefCtx(stores, async () => new Response("no", { status: 503 })), {
      projectId: created.id,
      keyword: "apple pie",
      market: DEFAULT_MARKET,
      refresh: true,
    });
    expect(result.error).toBeNull();
    const rows = (await stores.spend.list(created.id, 10)).filter((row) => row.endpoint === "content.llm");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      status: "failed",
      costUsd: null,
      costState: "unknown",
      estimatedCostUsd: CONTENT_LLM_RESERVE_USD,
      provider: "content-llm",
    });
    expect(rows[0]?.estimatedCostUsd).not.toBe(0);
  });

  it("records the measured cost when a 200 body is not valid brief JSON", async () => {
    const { stores, created } = await project();
    const result = await generateContentBrief(
      briefCtx(stores, async () => new Response(JSON.stringify({
        cost: 0.07,
        choices: [{ message: { content: "not json" } }],
      }), { status: 200 })),
      { projectId: created.id, keyword: "apple pie", market: DEFAULT_MARKET, refresh: true },
    );
    expect(result.error).toBeNull();
    const rows = (await stores.spend.list(created.id, 10)).filter((row) => row.endpoint === "content.llm");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      status: "failed",
      costUsd: 0.07,
      costState: "measured",
      estimatedCostUsd: 0.07,
      provider: "content-llm",
    });
  });

  it("aborts a hung model call at 150s and records an unknown aborted-after-send row", async () => {
    const timeout = vi.spyOn(AbortSignal, "timeout");
    const { stores, created } = await project();
    let calls = 0;
    const result = await generateContentBrief(
      briefCtx(stores, async (_url, init) => {
        calls += 1;
        expect(init?.signal).toBeInstanceOf(AbortSignal);
        expect(init?.signal?.aborted).toBe(false);
        const error = new Error("The operation was aborted due to timeout");
        error.name = "TimeoutError";
        throw error;
      }),
      { projectId: created.id, keyword: "apple pie", market: DEFAULT_MARKET, refresh: true },
    );
    expect(timeout).toHaveBeenCalledWith(150_000);
    timeout.mockRestore();
    expect(result.error).toBeNull();
    expect(calls).toBe(1);
    const rows = (await stores.spend.list(created.id, 10)).filter((row) => row.endpoint === "content.llm");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      status: "aborted-after-send",
      costUsd: null,
      costState: "unknown",
      estimatedCostUsd: CONTENT_LLM_RESERVE_USD,
      provider: "content-llm",
    });
  });

  it("records aborted-after-send when the model request times out", async () => {
    const { stores, created } = await project();
    const result = await generateContentBrief(
      briefCtx(stores, async () => {
        const error = new Error("The operation was aborted due to timeout");
        error.name = "TimeoutError";
        throw error;
      }),
      { projectId: created.id, keyword: "apple pie", market: DEFAULT_MARKET, refresh: true },
    );
    expect(result.error).toBeNull();
    const rows = (await stores.spend.list(created.id, 10)).filter((row) => row.endpoint === "content.llm");
    expect(rows).toHaveLength(1);
    expect(rows[0]?.status).toBe("aborted-after-send");
    expect(rows[0]?.costState).toBe("unknown");
    expect(rows[0]?.estimatedCostUsd).toBe(CONTENT_LLM_RESERVE_USD);
  });
});

describe("AEO ledger wiring", () => {
  it("records a fingerprint for a successful engine call", async () => {
    const { stores, created } = await project();
    await stores.aeo.replacePrompts(created.id, [{ text: "best apple pie", intent: null, active: true }]);
    const fetchImpl = vi.fn(async (url: string) => {
      const cost = String(url).includes("llm_mentions") ? 0.05 : 0.04;
      return new Response(JSON.stringify(textAnswer(cost)), { status: 200 });
    });
    const result = await runProjectAeoCheck({
      project: created,
      stores,
      client: new DataForSeoClient({ config: { mode: "live" }, login: "login", password: "secret", fetchImpl }),
      env: { DATAFORSEO_MODE: "live", DATAFORSEO_LOGIN: "login", DATAFORSEO_PASSWORD: "secret" },
      now,
      force: true,
      clock: () => 0,
      deadlineAt: 1_000_000,
    });
    expect(result.status).toBe("ran");
    const rows = (await stores.spend.list(created.id, 20)).filter((row) => row.endpoint === "aeo.llm_responses" && row.status === "ok");
    expect(rows.length).toBe(LLM_RESPONSE_ENGINES.length);
    expect(rows.every((row) => row.paramsHash && row.provider === "dataforseo" && row.costUsd === 0.04)).toBe(true);
  });

  it("records a rejected engine response as measured $0", async () => {
    const { stores, created } = await project();
    await stores.aeo.replacePrompts(created.id, [{ text: "best apple pie", intent: null, active: true }]);
    const fetchImpl = vi.fn(async () => new Response("no", { status: 503 }));
    const result = await runProjectAeoCheck({
      project: created,
      stores,
      client: new DataForSeoClient({ config: { mode: "live" }, login: "login", password: "secret", fetchImpl }),
      env: { DATAFORSEO_MODE: "live", DATAFORSEO_LOGIN: "login", DATAFORSEO_PASSWORD: "secret" },
      now,
      force: true,
      clock: () => 0,
      deadlineAt: 1_000_000,
    });
    expect(result.status).toBe("failed");
    expect(fetchImpl).toHaveBeenCalled();
    const rows = (await stores.spend.list(created.id, 20)).filter((row) => row.endpoint === "aeo.llm_responses");
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((row) => row.status === "failed" && row.costUsd === 0 && row.costState === "measured")).toBe(true);
    expect(rows.every((row) => row.paramsHash)).toBe(true);
  });

  it("writes no ledger row when another run already holds the claim", async () => {
    const { stores, created } = await project();
    await stores.aeo.replacePrompts(created.id, [{ text: "best apple pie", intent: null, active: true }]);
    const holder = await stores.aeo.createCheck({ projectId: created.id, mode: "live", startedAt: now });
    for (const engine of LLM_RESPONSE_ENGINES) {
      expect(await stores.aeo.claimEngine(created.id, holder.id, promptKey("best apple pie"), engine)).toBe("claimed");
    }
    await stores.aeo.finishCheck(created.id, holder.id, {
      status: "completed",
      promptCount: 1,
      costUsd: 0,
      error: null,
      finishedAt: now,
    });
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify(textAnswer(0.04)), { status: 200 }));
    const result = await runProjectAeoCheck({
      project: created,
      stores,
      client: new DataForSeoClient({ config: { mode: "live" }, login: "login", password: "secret", fetchImpl }),
      env: { DATAFORSEO_MODE: "live", DATAFORSEO_LOGIN: "login", DATAFORSEO_PASSWORD: "secret" },
      now,
      force: true,
      clock: () => 0,
      deadlineAt: 1_000_000,
    });
    expect(result.status).toBe("failed");
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(await stores.spend.list(created.id, 20)).toEqual([]);
  });
});
