import { describe, expect, it, vi } from "vitest";
import { aeoKpis, resultDeltas } from "@/lib/aeo/aggregate";
import { grokAnswerFromProvider } from "@/lib/aeo/grok-answer";
import { GROK_GATEWAY_MODEL_BLOCK, selectGrokRoute } from "@/lib/aeo/grok-route";
import { readStoredResultOrigin } from "@/lib/aeo/types";
import { estimateLiveOrganic, estimatePromptAioReservation } from "@/lib/cost/estimates";
import { promptAioFromSerp } from "@/lib/aeo/prompt-aio";
import { withProvenance } from "@/lib/aeo/provenance";
import { citationOrderLabel } from "@/components/aeo-workspace";
import { runProjectAeoCheck } from "@/lib/aeo/run";
import { DataForSeoClient } from "@/lib/dataforseo/client";
import { createMemoryStores } from "@/lib/store/memory";
import type { Project, Stores } from "@/lib/store/types";

const octoberFirst = new Date("2026-10-01T12:00:00.000Z");

describe("Grok route", () => {
  it("fails closed when gateway auth exists and the gateway model is empty", () => {
    expect(selectGrokRoute({
      AEO_GROK_ENABLED: "1",
      AI_GATEWAY_API_KEY: "gateway-secret",
      AEO_GROK_GATEWAY_MODEL: "  ",
      XAI_API_KEY: "xai-secret",
      AEO_GROK_DIRECT_MODEL: "configured-direct",
    })).toEqual({ kind: "blocked", message: GROK_GATEWAY_MODEL_BLOCK });
  });

  it("sends nothing when gateway auth exists and the direct model is also empty", () => {
    expect(selectGrokRoute({
      AEO_GROK_ENABLED: "1",
      VERCEL_OIDC_TOKEN: "oidc",
      XAI_API_KEY: "xai-secret",
    })).toEqual({ kind: "blocked", message: GROK_GATEWAY_MODEL_BLOCK });
  });

  it("uses the direct route only when gateway auth is absent", () => {
    expect(selectGrokRoute({
      AEO_GROK_ENABLED: "1",
      XAI_API_KEY: "xai-secret",
      AEO_GROK_DIRECT_MODEL: "configured-direct",
    })).toEqual({ kind: "direct", model: "configured-direct", auth: "xai-secret" });
  });

  it("keeps an unverified Grok origin when the row is read back", () => {
    expect(readStoredResultOrigin("unverified")).toBe("unverified");
  });

  it("reserves depth 10 plus the async AI Overview fee for each prompt overview", () => {
    expect(estimatePromptAioReservation(1)).toBe(0.004);
    expect(estimatePromptAioReservation(3)).toBe(estimateLiveOrganic(3, 10, true));
  });

  it("keeps the gateway when both the gateway model and a direct key are set", () => {
    expect(selectGrokRoute({
      AEO_GROK_ENABLED: "1",
      AI_GATEWAY_API_KEY: "gateway-secret",
      AEO_GROK_GATEWAY_MODEL: "configured-gateway",
      XAI_API_KEY: "xai-secret",
      AEO_GROK_DIRECT_MODEL: "configured-direct",
    })).toEqual({ kind: "gateway", model: "configured-gateway", auth: "gateway-secret" });
  });

  it("does not substitute a documentation example model", () => {
    const selected = selectGrokRoute({ AEO_GROK_ENABLED: "1", XAI_API_KEY: "xai-secret", AEO_GROK_DIRECT_MODEL: "" });
    expect(selected).toEqual({ kind: "unconfigured" });
    expect(JSON.stringify(selected)).not.toContain("grok-4.7");
    expect(JSON.stringify(selected)).not.toContain("spacexai/grok-4.20-non-reasoning");
  });
});

describe("prompt AI Overview citation order", () => {
  const domain = "riverbend.example";
  const competitors = ["piedough.example"];

  it("uses the third reference, not position 1", () => {
    const row = promptAioFromSerp(serp([
      ref("https://other.example/a"),
      ref("https://piedough.example/b"),
      ref("https://riverbend.example/c"),
    ]), domain, competitors);
    expect(row).toMatchObject({
      origin: "live",
      mentioned: true,
      citedUrl: "https://riverbend.example/c",
      rankInAnswer: 3,
    });
  });

  it("keeps a citation with no ordered list at null", () => {
    const row = promptAioFromSerp({
      status_code: 20000,
      cost: 0.002,
      tasks: [{
        status_code: 20000,
        result: [{
          items: [{
            type: "ai_overview",
            text: "Riverbend sells pies.",
            url: "https://riverbend.example/pies",
          }],
        }],
      }],
    }, domain, competitors);
    expect(row).toMatchObject({
      origin: "live",
      mentioned: true,
      citedUrl: "https://riverbend.example/pies",
      rankInAnswer: null,
    });
  });

  it("names a competitor without treating that citation as the brand", () => {
    const row = promptAioFromSerp(serp([ref("https://piedough.example/x")]), domain, competitors);
    expect(row).toMatchObject({
      origin: "live",
      mentioned: false,
      rankInAnswer: null,
      competitorsNamed: ["piedough.example"],
    });
  });

  it("stores a completed SERP with no overview as a checked non-answer", () => {
    const row = promptAioFromSerp({
      status_code: 20000,
      cost: 0.002,
      tasks: [{ status_code: 20000, data: { load_async_ai_overview: true }, result: [{ items: [{ type: "organic", url: "https://example.com" }] }] }],
    }, domain, competitors);
    expect(row.origin).toBe("live");
    expect(row.mentioned).toBe(false);
    expect(row.excerpt).toContain("This response had no AI Overview. No answer was fabricated.");
  });
});

describe("Grok search proof", () => {
  it("stores ordered citations as live and does not invent a rank", () => {
    const row = grokAnswerFromProvider({
      text: "See the sources.",
      citations: ["https://other.example/a", "https://riverbend.example/b"],
    }, "riverbend.example", []);
    expect(row).toMatchObject({
      origin: "live",
      citedUrl: "https://other.example/a",
      rankInAnswer: 2,
      mentioned: true,
    });
  });

  it("stores answer text without search metadata as unverified", () => {
    const row = grokAnswerFromProvider({ text: "Riverbend makes pies." }, "riverbend.example", []);
    expect(row.origin).toBe("unverified");
    expect(row.excerpt).toContain("Web search was not confirmed.");
    expect(row.mentioned).toBe(true);
  });
});

describe("citation order delta", () => {
  it("does not use the unranked sentinel for Grok or Google AI Overview", () => {
    const current = [{
      prompt: "pies",
      engine: "google_aio" as const,
      origin: "live" as const,
      mentioned: true,
      citedUrl: "https://riverbend.example/c",
      rankInAnswer: null,
      competitorsNamed: [],
      excerpt: null,
    }];
    const previous = [{ ...current[0]!, rankInAnswer: 3 }];
    expect(resultDeltas(current, previous)[0]?.delta).toBeNull();
    expect(aeoKpis({
      results: [{ ...current[0]!, engine: "grok", origin: "unverified" }],
      slots: 1,
      primaryDomain: "riverbend.example",
    }).enginesCovering).toBeNull();
  });
});

describe("provenance", () => {
  it("keeps the provenance sentence whole inside 500 characters", () => {
    const sentence = "Project market 2840/en. The Gemini request did not send web_search_country_iso_code.";
    const excerpt = withProvenance("A".repeat(600), sentence);
    expect(excerpt.endsWith(sentence)).toBe(true);
    expect(excerpt.length).toBeLessThanOrEqual(500);
  });
});

describe("runner", () => {
  it("does not call the direct provider when gateway auth is present and the model is empty", async () => {
    const stores = createMemoryStores();
    const project = await projectWithPrompt(stores);
    const transport = vi.fn();
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify(textAnswer(0.03)), { status: 200 }));
    const result = await runProjectAeoCheck({
      project,
      stores,
      client: liveClient(fetchImpl),
      env: enabledEnv({ AI_GATEWAY_API_KEY: "gateway", XAI_API_KEY: "xai", AEO_GROK_DIRECT_MODEL: "configured-direct" }),
      now: octoberFirst,
      force: true,
      grokTransport: transport,
    });
    expect(result.status).toBe("ran");
    expect(transport).not.toHaveBeenCalled();
    const check = await stores.aeo.latestCompleted(project.id);
    const grok = (await stores.aeo.listResults(project.id, check!.id)).find((row) => row.engine === "grok");
    expect(grok?.origin).toBe("error");
    expect(grok?.excerpt).toContain(GROK_GATEWAY_MODEL_BLOCK);
    const engines = (await stores.aeo.listResults(project.id, check!.id)).map((row) => row.engine).sort();
    expect(engines).toEqual(["chatgpt", "claude", "gemini", "google_aio", "grok", "perplexity"]);
  });

  it("sends no Grok request when the reserve is missing", async () => {
    const transport = vi.fn();
    const stores = createMemoryStores();
    const project = await projectWithPrompt(stores);
    await runProjectAeoCheck({
      project,
      stores,
      client: liveClient(async () => new Response(JSON.stringify(textAnswer(0.03)), { status: 200 })),
      env: enabledEnv({ XAI_API_KEY: "xai", AEO_GROK_DIRECT_MODEL: "configured-direct", AEO_GROK_RESERVE_USD: "" }),
      now: octoberFirst,
      force: true,
      grokTransport: transport,
    });
    expect(transport).not.toHaveBeenCalled();
    const check = await stores.aeo.latestCompleted(project.id);
    const grok = (await stores.aeo.listResults(project.id, check!.id)).find((row) => row.engine === "grok");
    expect(grok?.excerpt).toContain("Grok web search is blocked because its reserve is not configured. No request was sent.");
  });

  it("stores a config error and sends no request when neither route is usable", async () => {
    const transport = vi.fn();
    const fetchImpl = vi.fn(async (url: string) => {
      expect(String(url)).not.toContain("ai_mode");
      return new Response(JSON.stringify(textAnswer(0.03)), { status: 200 });
    });
    const stores = createMemoryStores();
    const project = await projectWithPrompt(stores);
    await runProjectAeoCheck({
      project,
      stores,
      client: liveClient(fetchImpl),
      env: enabledEnv({ AI_GATEWAY_API_KEY: "gateway" }),
      now: octoberFirst,
      force: true,
      grokTransport: transport,
    });
    expect(transport).not.toHaveBeenCalled();
    const check = await stores.aeo.latestCompleted(project.id);
    const grok = (await stores.aeo.listResults(project.id, check!.id)).find((row) => row.engine === "grok");
    expect(grok?.origin).toBe("error");
    expect(grok?.excerpt).toContain(GROK_GATEWAY_MODEL_BLOCK);
  });

  it("keeps the answer when the provider omits a dollar amount", async () => {
    const stores = createMemoryStores();
    const project = await projectWithPrompt(stores);
    const transport = vi.fn(async () => ({ ok: true, status: 200, body: { text: "Riverbend pies.", citations: ["https://riverbend.example/a"] } }));
    await runProjectAeoCheck({
      project,
      stores,
      client: liveClient(async (url: string) => {
        if (String(url).includes("llm_mentions")) throw new Error("mentions down");
        return new Response(JSON.stringify(textAnswer(0.03)), { status: 200 });
      }),
      env: enabledEnv({ XAI_API_KEY: "xai", AEO_GROK_DIRECT_MODEL: "configured-direct", AEO_GROK_RESERVE_USD: "0.25" }),
      now: octoberFirst,
      force: true,
      grokTransport: transport,
    });
    const check = await stores.aeo.latestCompleted(project.id);
    const grok = (await stores.aeo.listResults(project.id, check!.id)).find((row) => row.engine === "grok");
    expect(grok?.origin).toBe("live");
    const spend = await stores.spend.list(project.id, 20);
    const grokSpend = spend.find((row) => row.endpoint === "aeo.grok");
    expect(grokSpend).toMatchObject({ costState: "unknown", costUsd: null, estimatedCostUsd: 0.25, error: null });
    expect(check?.error).toContain("Cost unknown for 1 calls. The check total excludes them.");
    expect(check?.costUsd).toBeCloseTo(0.03 * 4);
  });

  it("keeps stored answers when mentions throw", async () => {
    const stores = createMemoryStores();
    const project = await projectWithPrompt(stores);
    const fetchImpl = vi.fn(async (url: string) => {
      if (String(url).includes("llm_mentions")) throw new Error("mentions down");
      return new Response(JSON.stringify(textAnswer(0.03)), { status: 200 });
    });
    const result = await runProjectAeoCheck({
      project,
      stores,
      client: liveClient(fetchImpl),
      env: { DATAFORSEO_MODE: "live", DATAFORSEO_LOGIN: "login", DATAFORSEO_PASSWORD: "secret" },
      now: octoberFirst,
      force: true,
    });
    expect(result.status).toBe("ran");
    expect(result.error).toContain("LLM Mentions failed:");
    expect(result.error).toContain("mentions down");
    const check = await stores.aeo.latestCompleted(project.id);
    const rows = await stores.aeo.listResults(project.id, check!.id);
    expect(rows.find((row) => row.engine === "chatgpt")?.origin).toBe("live");
    expect(rows.find((row) => row.engine === "grok")?.origin).toBe("error");
    const snapshots = await stores.aeo.listSnapshots(project.id, check!.id);
    expect(snapshots.find((row) => row.engine === "chatgpt")?.origin).toBe("derived");
    expect(snapshots.some((row) => row.origin === "vendor")).toBe(false);
  });

  it("requests the prompt text at desktop depth 100 and does not call AI Mode", async () => {
    const bodies: unknown[] = [];
    const stores = createMemoryStores();
    const project = await projectWithPrompt(stores);
    const fetchImpl = vi.fn(async (url: string, init?: RequestInit) => {
      expect(String(url)).not.toContain("ai_mode");
      if (String(url).includes("/serp/google/organic/")) {
        bodies.push(JSON.parse(String(init?.body)));
        return new Response(JSON.stringify(serp([ref("https://riverbend.example/c")])), { status: 200 });
      }
      return new Response(JSON.stringify(textAnswer(0.03)), { status: 200 });
    });
    await runProjectAeoCheck({
      project,
      stores,
      client: liveClient(fetchImpl),
      env: {
        DATAFORSEO_MODE: "live",
        DATAFORSEO_LOGIN: "login",
        DATAFORSEO_PASSWORD: "secret",
        AEO_PROMPT_AIO_ENABLED: "1",
      },
      now: octoberFirst,
      force: true,
    });
    expect(bodies).toEqual([[{
      keyword: "Where can I buy a pie?",
      location_code: 2840,
      language_code: "en",
      device: "desktop",
      os: "windows",
      depth: 10,
      load_async_ai_overview: true,
    }]]);
    const check = await stores.aeo.latestCompleted(project.id);
    const aio = (await stores.aeo.listResults(project.id, check!.id)).find((row) => row.engine === "google_aio");
    expect(aio).toMatchObject({ origin: "live", rankInAnswer: 1, mentioned: true });
    expect(citationOrderLabel("google_aio", 1)).toBe("Citation order 1");
    expect(citationOrderLabel("google_aio", null)).toBe("—");
  });
});

function ref(url: string) {
  return { url };
}

function serp(references: Array<{ url: string }>) {
  return {
    status_code: 20000,
    cost: 0.002,
    tasks: [{
      status_code: 20000,
      result: [{ items: [{ type: "ai_overview", references }] }],
    }],
  };
}

function textAnswer(cost: number) {
  return {
    status_code: 20000,
    cost,
    tasks: [{
      status_code: 20000,
      cost,
      result: [{ items: [{ type: "message", sections: [{ text: "Riverbend is a bakery.", annotations: [] }] }] }],
    }],
  };
}

function liveClient(fetchImpl: (input: string, init?: RequestInit) => Promise<Response>) {
  return new DataForSeoClient({ config: { mode: "live" }, login: "login", password: "secret", fetchImpl });
}

function enabledEnv(extra: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return {
    DATAFORSEO_MODE: "live",
    DATAFORSEO_LOGIN: "login",
    DATAFORSEO_PASSWORD: "secret",
    AEO_GROK_ENABLED: "1",
    AEO_GROK_RESERVE_USD: "0.25",
    ...extra,
  };
}

async function projectWithPrompt(stores: Stores): Promise<Project> {
  const project = await stores.projects.create({
    name: "Riverbend",
    primaryDomain: "riverbend.example",
    competitorDomains: [],
    monthlyApiBudgetUsd: 40,
    seedKeywords: ["apple pie"],
    businessSummary: "Bakery selling fresh pies.",
    locationCode: 2840,
    languageCode: "en",
    rankCompetitorDomains: ["piedough.example"],
  });
  await stores.aeo.replacePrompts(project.id, [{ text: "Where can I buy a pie?", intent: null, active: true }]);
  return project;
}
