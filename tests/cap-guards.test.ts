import { describe, expect, it, vi } from "vitest";
import { aeoKpis, enginesCoveringLabel } from "@/lib/aeo/aggregate";
import { runProjectAeoCheck } from "@/lib/aeo/run";
import { evaluateAudit } from "@/lib/audits/rules";
import { routeBrowserRequest } from "@/lib/audits/render-host";
import { DataForSeoClient } from "@/lib/dataforseo/client";
import { refreshBacklinks } from "@/lib/mcp/actions";
import { isBlockedAddress } from "@/lib/net/ssrf";
import { runProjectRankCheck } from "@/lib/ranks/run";
import { createMemoryStores } from "@/lib/store/memory";
import type { Project, Stores } from "@/lib/store/types";

const now = new Date("2026-11-01T12:00:00.000Z");

async function project(stores: Stores, domain: string, name = domain): Promise<Project> {
  return stores.projects.create({
    name,
    primaryDomain: domain,
    competitorDomains: [],
    monthlyApiBudgetUsd: 50,
    seedKeywords: ["apple pie"],
    businessSummary: "Bakery selling fresh pies for local pickup and delivery.",
    locationCode: 2840,
    languageCode: "en",
    rankCompetitorDomains: [],
  });
}

describe("failed live purchases stay on the cap", () => {
  it("records unknown engine estimates, stops the batch, and will not buy the check again the same day", async () => {
    const stores = createMemoryStores();
    const clientProject = await project(stores, "riverbend.example", "Riverbend");
    await stores.aeo.replacePrompts(clientProject.id, [
      { text: "Where can I buy a pie?", intent: null, active: true },
      { text: "A second prompt that must not be bought", intent: null, active: true },
    ]);
    const seen: string[] = [];
    const fetchImpl = vi.fn(async (url: string) => {
      seen.push(String(url));
      throw new Error("engine down");
    });
    const client = new DataForSeoClient({
      config: { mode: "live" },
      login: "login",
      password: "secret",
      fetchImpl,
    });
    const env = { DATAFORSEO_MODE: "live", DATAFORSEO_LOGIN: "login", DATAFORSEO_PASSWORD: "secret" };
    const first = await runProjectAeoCheck({ project: clientProject, stores, client, env, now, force: true });
    expect(first.status).toBe("failed");
    expect(seen.filter((url) => url.includes("llm_responses"))).toHaveLength(4);
    expect(seen.some((url) => url.includes("second") || seen.length > 5)).toBe(false);
    const spend = await stores.spend.list(clientProject.id, 10);
    const responses = spend.filter((row) => row.endpoint === "aeo.llm_responses" || row.endpoint === "aeo.grok");
    expect(responses.length).toBeGreaterThan(0);
    expect(responses.every((row) => row.costState === "measured" && row.costUsd === 0 && row.status === "failed")).toBe(true);
    expect(await stores.spend.monthSpend(clientProject.id, new Date("2026-11-01T00:00:00.000Z"), "live")).toBe(0);

    const again = await runProjectAeoCheck({
      project: clientProject,
      stores,
      client,
      env,
      now: new Date("2026-11-01T18:00:00.000Z"),
      force: false,
    });
    expect(again.status).toBe("skipped");
    expect(again.error).toMatch(/not bought/i);
    expect(seen.filter((url) => url.includes("llm_responses"))).toHaveLength(4);
  });

  it("keeps a partial mention bill and reserves the failed mention call", async () => {
    const stores = createMemoryStores();
    const clientProject = await project(stores, "riverbend.example", "Riverbend");
    await stores.aeo.replacePrompts(clientProject.id, [{ text: "Where can I buy a pie?", intent: null, active: true }]);
    const fetchImpl = vi.fn(async (url: string) => {
      if (String(url).includes("llm_mentions")) throw new Error("mentions down");
      return new Response(
        JSON.stringify({
          status_code: 20000,
          status_message: "Ok.",
          cost: 0.03,
          tasks: [{ status_code: 20000, cost: 0.03, result: [{ items: [{ type: "message", sections: [{ text: "Riverbend sells pies." }] }] }] }],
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
      project: clientProject,
      stores,
      client,
      env: { DATAFORSEO_MODE: "live", DATAFORSEO_LOGIN: "login", DATAFORSEO_PASSWORD: "secret" },
      now,
      force: true,
    });
    expect(result.status).toBe("ran");
    const mention = (await stores.spend.list(clientProject.id, 20)).find((row) => row.endpoint === "aeo.llm_mentions");
    expect(mention).toMatchObject({ costState: "measured", costUsd: 0, status: "failed", estimatedCostUsd: 0.11 });
  });

  it("reserves a failed rank keyword and will not buy that failed week again", async () => {
    const stores = createMemoryStores();
    const clientProject = await project(stores, "riverbend.example", "Riverbend");
    await stores.ranks.replaceKeywords(clientProject.id, [
      { projectId: clientProject.id, keyword: "apple pie", locationCode: 2840, device: "desktop" },
    ]);
    let calls = 0;
    const fetchImpl = vi.fn(async () => {
      calls += 1;
      throw new Error("serp down");
    });
    const client = new DataForSeoClient({
      config: { mode: "live" },
      login: "login",
      password: "secret",
      fetchImpl,
    });
    const env = { DATAFORSEO_MODE: "live", DATAFORSEO_LOGIN: "login", DATAFORSEO_PASSWORD: "secret" };
    const first = await runProjectRankCheck({ project: clientProject, stores, client, env, now, force: true });
    expect(first.status).toBe("failed");
    const spend = await stores.spend.list(clientProject.id, 5);
    expect(spend).toHaveLength(1);
    expect(spend[0]).toMatchObject({ costState: "measured", costUsd: 0, status: "failed", estimatedCostUsd: 0.022 });
    expect(await stores.spend.monthSpend(clientProject.id, new Date("2026-11-01T00:00:00.000Z"), "live")).toBe(0);

    const again = await runProjectRankCheck({ project: clientProject, stores, client, env, now, force: false });
    expect(again.status).toBe("skipped");
    expect(again.error).toMatch(/not bought again/i);
    expect(calls).toBe(1);
  });

  it("refuses another client's primary domain for a backlink refresh", async () => {
    const stores = createMemoryStores();
    const owner = await project(stores, "riverbend.example", "Riverbend");
    await project(stores, "other-client.example", "Other");
    const fetchImpl = vi.fn();
    const result = await refreshBacklinks(
      {
        env: { DATAFORSEO_MODE: "mock" },
        stores,
        client: new DataForSeoClient({ config: { mode: "mock", reason: "explicit" }, fetchImpl }),
        config: { mode: "mock", reason: "explicit" },
        budgetSource: "mock",
      },
      { projectId: owner.id, target: "other-client.example" },
    );
    expect(result.status).toBe("error");
    expect(result.summary).toMatch(/another client's primary domain/i);
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

describe("partial engine coverage and unknown robots", () => {
  it("does not present errored engines as zero of six", () => {
    const kpis = aeoKpis({
      results: [
        {
          engine: "chatgpt",
          origin: "live",
          mentioned: false,
          citedUrl: null,
        },
        {
          engine: "claude",
          origin: "error",
          mentioned: false,
          citedUrl: null,
        },
      ],
      slots: 2,
      primaryDomain: "riverbend.example",
    });
    expect(kpis.enginesCovering).toBe(0);
    expect(enginesCoveringLabel(kpis)).toBe("0 of 1 measured, 5 unknown");
  });

  it("does not turn a failed robots fetch into a disallow finding", () => {
    const findings = evaluateAudit({
      domain: "shop.example",
      pages: [],
      blocked: [],
      sitemapFound: true,
      robots: { status: null, body: null, fetchFailed: true },
      llmsTxt: { status: 200, body: "# site\n", fetchFailed: false },
    });
    expect(findings.some((finding) => finding.code === "robots_ai_bots")).toBe(false);
  });
});

describe("dashboard spend matches the cap", () => {
  it("counts measured, measured-with-note, unknown, and error rows the same way monthSpend does", async () => {
    const stores = createMemoryStores();
    const clientProject = await project(stores, "ledger.example", "Ledger");
    const createdAt = new Date("2026-11-02T00:00:00.000Z");
    const rows = [
      { endpoint: "aeo.llm_responses" as const, costUsd: 0.03, estimatedCostUsd: 0.03, costState: "measured" as const, error: null, budgetBlocked: false, cacheHit: false, source: "live" as const },
      { endpoint: "aeo.llm_mentions" as const, costUsd: 0.03, estimatedCostUsd: 0.21, costState: "measured" as const, error: "Cost unknown for 3 calls.", budgetBlocked: false, cacheHit: false, source: "live" as const },
      { endpoint: "aeo.llm_responses" as const, costUsd: null, estimatedCostUsd: 0.18, costState: "unknown" as const, error: "engine down", budgetBlocked: false, cacheHit: false, source: "live" as const },
      { endpoint: "serp.google_organic" as const, costUsd: 0, estimatedCostUsd: 0.03, costState: "measured" as const, error: "This engine failed.", budgetBlocked: false, cacheHit: false, source: "live" as const },
      { endpoint: "labs.keyword_overview" as const, costUsd: 0, estimatedCostUsd: 0.21, costState: "measured" as const, error: "budget", budgetBlocked: true, cacheHit: false, source: "live" as const },
      { endpoint: "labs.keyword_overview" as const, costUsd: 0, estimatedCostUsd: 0.21, costState: "measured" as const, error: null, budgetBlocked: false, cacheHit: true, source: "cache" as const },
    ];
    for (const row of rows) {
      await stores.spend.record({ projectId: clientProject.id, stale: false, createdAt, ...row });
    }
    const month = new Date("2026-11-01T00:00:00.000Z");
    const cap = await stores.spend.monthSpend(clientProject.id, month, "live");
    const dashboard = (await stores.spend.summarizeByProject(month)).get(clientProject.id);
    expect(dashboard?.liveSpendUsd).toBe(cap);
    expect(cap).toBe(0.06);
  });
});

describe("browser request guard", () => {
  it("blocks websocket and the local NAT64 prefix", async () => {
    expect(isBlockedAddress("64:ff9b:1::")).toBe(true);
    expect(isBlockedAddress("::7f00:1")).toBe(true);
    expect(isBlockedAddress("::a9fe:a9fe")).toBe(true);
    const lookup = async () => [{ address: "8.8.8.8" }];
    await expect(routeBrowserRequest("wss://shop.example/socket", lookup, 0)).resolves.toMatchObject({
      action: "block",
      reason: "WebSocket and non-HTTP requests are blocked.",
    });
  });
});
