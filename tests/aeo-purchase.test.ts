import { describe, expect, it } from "vitest";
import {
  AEO_REQUEST_BUDGET_MS,
  AEO_RESUME_SAVED,
  AEO_RUNNING_GUARD_MS,
  AEO_SAVE_MARGIN_MS,
  AEO_STOPPED_FOR_TIME,
  LLM_CALL_TIMEOUT_MS,
  PROMPT_AIO_TIMEOUT_MS,
  canStartPaidCall,
  classifyExistingClaim,
} from "@/lib/aeo/call-window";
import { runProjectAeoCheck, runScheduledAeoBatch } from "@/lib/aeo/run";
import { DataForSeoClient } from "@/lib/dataforseo/client";
import { createMemoryStores } from "@/lib/store/memory";
import type { Project } from "@/lib/store/types";

const now = new Date("2026-10-01T12:00:00.000Z");

function textAnswer(cost: number) {
  return {
    status_code: 20000,
    cost,
    tasks: [{ status_code: 20000, cost, result: [{ items: [{ text: "Riverbend pies." }] }] }],
  };
}

async function projectWithPrompt(stores: ReturnType<typeof createMemoryStores>) {
  const project = await stores.projects.create({
    name: "Riverbend",
    primaryDomain: "riverbend.example",
    competitorDomains: ["piedough.example"],
    monthlyApiBudgetUsd: null,
    seedKeywords: ["pies"],
    businessSummary: "Sells pies to households.",
    locationCode: 2840,
    languageCode: "en",
  });
  await stores.projects.update(project.id, { ...project, rankCompetitorDomains: ["piedough.example"] });
  const saved = await stores.projects.get(project.id);
  await stores.aeo.replacePrompts(project.id, [{ text: "Where can I buy a pie?", intent: null, active: true }]);
  return saved as Project;
}

function liveClient(fetchImpl: (url: string, init?: RequestInit) => Promise<Response>) {
  return new DataForSeoClient({
    config: { mode: "live" },
    login: "login",
    password: "secret",
    fetchImpl,
  });
}

describe("paid call window", () => {
  it("starts a call only when the full timeout fits, and does not shrink the timeout", () => {
    expect(canStartPaidCall(0, LLM_CALL_TIMEOUT_MS + AEO_SAVE_MARGIN_MS, LLM_CALL_TIMEOUT_MS)).toBe(true);
    expect(canStartPaidCall(0, LLM_CALL_TIMEOUT_MS + AEO_SAVE_MARGIN_MS - 1, LLM_CALL_TIMEOUT_MS)).toBe(false);
    expect(canStartPaidCall(0, PROMPT_AIO_TIMEOUT_MS + AEO_SAVE_MARGIN_MS, PROMPT_AIO_TIMEOUT_MS)).toBe(true);
    expect(PROMPT_AIO_TIMEOUT_MS).toBe(60_000);
    expect(LLM_CALL_TIMEOUT_MS).toBe(120_000);
  });
});

describe("AEO purchases", () => {
  it("saves a paid result before the next engine call", async () => {
    const events: string[] = [];
    const stores = createMemoryStores();
    const project = await projectWithPrompt(stores);
    const insert = stores.aeo.insertResults.bind(stores.aeo);
    stores.aeo.insertResults = async (projectId, rows) => {
      events.push(`save:${rows[0]?.engine}`);
      return insert(projectId, rows);
    };
    const fetchImpl = async (url: string) => {
      events.push(`fetch:${url}`);
      return new Response(JSON.stringify(textAnswer(0.03)), { status: 200 });
    };
    await runProjectAeoCheck({
      project,
      stores,
      client: liveClient(fetchImpl),
      env: { DATAFORSEO_MODE: "live", DATAFORSEO_LOGIN: "login", DATAFORSEO_PASSWORD: "secret" },
      now,
      force: true,
    });
    const saveChat = events.indexOf("save:chatgpt");
    const fetchNext = events.findIndex((event) => event.startsWith("fetch:") && event.includes("perplexity"));
    expect(saveChat).toBeGreaterThanOrEqual(0);
    expect(fetchNext).toBeGreaterThan(saveChat);
  });

  it("does not start an engine when its full timeout does not fit, and passes the full timeout when it does", async () => {
    const stores = createMemoryStores();
    const project = await projectWithPrompt(stores);
    let clockMs = 0;
    const urls: string[] = [];
    const timeouts: number[] = [];
    const client = liveClient(async (url) => {
      urls.push(url);
      clockMs += LLM_CALL_TIMEOUT_MS;
      return new Response(JSON.stringify(textAnswer(0.03)), { status: 200 });
    });
    const serp = client.serpOrganic.bind(client);
    client.serpOrganic = async (task, ctx, timeoutMs) => {
      timeouts.push(timeoutMs ?? -1);
      return serp(task, ctx, timeoutMs);
    };
    const first = await runProjectAeoCheck({
      project,
      stores,
      client,
      env: {
        DATAFORSEO_MODE: "live",
        DATAFORSEO_LOGIN: "login",
        DATAFORSEO_PASSWORD: "secret",
        AEO_PROMPT_AIO_ENABLED: "1",
      },
      now,
      force: true,
      clock: () => clockMs,
      deadlineAt: LLM_CALL_TIMEOUT_MS + PROMPT_AIO_TIMEOUT_MS,
    });
    expect(first.error).toContain(AEO_STOPPED_FOR_TIME);
    expect(urls.filter((url) => url.includes("chat_gpt"))).toHaveLength(1);
    expect(urls.filter((url) => url.includes("perplexity"))).toHaveLength(0);
    expect(timeouts).toEqual([]);
    const check = await stores.aeo.listChecks(project.id, 5);
    const saved = await stores.aeo.listResults(project.id, check[0]!.id);
    expect(saved.map((row) => row.engine)).toEqual(["chatgpt"]);
  });

  it("does not buy a prompt engine that already has a saved result, and keeps the full overview timeout", async () => {
    const stores = createMemoryStores();
    const project = await projectWithPrompt(stores);
    const check = await stores.aeo.createCheck({ projectId: project.id, mode: "live", startedAt: now });
    await stores.aeo.insertResults(project.id, [{
      projectId: project.id,
      checkId: check.id,
      promptId: null,
      prompt: "Where can I buy a pie?",
      engine: "chatgpt",
      origin: "live",
      mentioned: true,
      citedUrl: null,
      rankInAnswer: null,
      competitorsNamed: [],
      excerpt: "already saved",
    }]);
    await stores.aeo.finishCheck(project.id, check.id, {
      status: "failed",
      promptCount: 1,
      costUsd: 0.03,
      error: AEO_STOPPED_FOR_TIME,
      finishedAt: now,
    });
    const urls: string[] = [];
    const timeouts: number[] = [];
    const client = liveClient(async (url) => {
      urls.push(url);
      return new Response(JSON.stringify(textAnswer(0.03)), { status: 200 });
    });
    const serp = client.serpOrganic.bind(client);
    client.serpOrganic = async (task, ctx, timeoutMs) => {
      timeouts.push(timeoutMs ?? -1);
      return serp(task, ctx, timeoutMs);
    };
    const result = await runProjectAeoCheck({
      project,
      stores,
      client,
      env: {
        DATAFORSEO_MODE: "live",
        DATAFORSEO_LOGIN: "login",
        DATAFORSEO_PASSWORD: "secret",
        AEO_PROMPT_AIO_ENABLED: "1",
      },
      now: new Date(now.getTime() + 60_000),
      force: true,
    });
    expect(result.status).toBe("ran");
    expect(urls.some((url) => url.includes("chat_gpt"))).toBe(false);
    expect(urls.some((url) => url.includes("perplexity"))).toBe(true);
    expect(timeouts).toEqual([PROMPT_AIO_TIMEOUT_MS]);
    expect(await stores.aeo.listChecks(project.id, 5)).toHaveLength(1);
    const rows = await stores.aeo.listResults(project.id, check.id);
    expect(rows.find((row) => row.engine === "chatgpt")?.excerpt).toBe("already saved");
  });

  it("writes a result once when the same prompt and engine are saved again", async () => {
    const stores = createMemoryStores();
    const project = await projectWithPrompt(stores);
    const check = await stores.aeo.createCheck({ projectId: project.id, mode: "live", startedAt: now });
    const draft = {
      projectId: project.id,
      checkId: check.id,
      promptId: null,
      prompt: "Where can I buy a pie?",
      engine: "chatgpt" as const,
      origin: "live" as const,
      mentioned: true,
      citedUrl: null,
      rankInAnswer: null,
      competitorsNamed: [],
      excerpt: "saved",
    };
    await stores.aeo.insertResults(project.id, [draft]);
    await stores.aeo.insertResults(project.id, [{ ...draft, excerpt: "again" }]);
    const rows = await stores.aeo.listResults(project.id, check.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.excerpt).toBe("saved");
  });

  it("lets only one run claim a prompt and engine", async () => {
    const stores = createMemoryStores();
    const project = await projectWithPrompt(stores);
    const first = await stores.aeo.createCheck({ projectId: project.id, mode: "live", startedAt: now });
    const second = await stores.aeo.createCheck({ projectId: project.id, mode: "live", startedAt: now });
    await stores.aeo.finishCheck(project.id, first.id, { status: "failed", promptCount: 1, costUsd: 0, error: null, finishedAt: now });
    await stores.aeo.claimEngine(project.id, first.id, "where can i buy a pie?", "chatgpt");
    const urls: string[] = [];
    await runProjectAeoCheck({
      project,
      stores,
      client: liveClient(async (url) => {
        urls.push(url);
        return new Response(JSON.stringify(textAnswer(0.03)), { status: 200 });
      }),
      env: { DATAFORSEO_MODE: "live", DATAFORSEO_LOGIN: "login", DATAFORSEO_PASSWORD: "secret" },
      now: new Date(now.getTime() + AEO_REQUEST_BUDGET_MS),
      force: true,
    });
    expect(urls.some((url) => url.includes("chat_gpt"))).toBe(false);
    expect(urls.some((url) => url.includes("perplexity"))).toBe(true);
    expect(await stores.aeo.claimEngine(project.id, second.id, "where can i buy a pie?", "chatgpt")).toBe("blocked");
    expect(await stores.aeo.claimEngine(project.id, first.id, "where can i buy a pie?", "chatgpt")).toBe("owned");
  });

  it("upserts snapshots for a resumed check and does not buy a vendor mention again", async () => {
    const stores = createMemoryStores();
    const project = await projectWithPrompt(stores);
    let clockMs = 0;
    const urls: string[] = [];
    const client = liveClient(async (url) => {
      urls.push(url);
      clockMs += LLM_CALL_TIMEOUT_MS;
      return new Response(JSON.stringify(textAnswer(0.03)), { status: 200 });
    });
    const first = await runProjectAeoCheck({
      project,
      stores,
      client,
      env: { DATAFORSEO_MODE: "live", DATAFORSEO_LOGIN: "login", DATAFORSEO_PASSWORD: "secret" },
      now,
      force: true,
      clock: () => clockMs,
      deadlineAt: LLM_CALL_TIMEOUT_MS + AEO_SAVE_MARGIN_MS,
    });
    expect(first.error).toContain(AEO_STOPPED_FOR_TIME);
    const check = (await stores.aeo.listChecks(project.id, 5))[0]!;
    const before = await stores.aeo.listSnapshots(project.id, check.id);
    expect(before.length).toBeGreaterThan(0);
    expect(new Set(before.map((row) => row.engine)).size).toBe(before.length);
    await stores.aeo.insertSnapshots(project.id, [
      ...before.map((row) => (row.engine === "chatgpt" ? { ...row, origin: "vendor" as const, mentionCount: 4 } : row)),
      {
        projectId: project.id,
        checkId: check.id,
        engine: "google_aio",
        origin: "vendor" as const,
        mentionCount: 4,
        competitors: [],
      },
    ]);
    const mentionsBefore = urls.filter((url) => url.includes("llm_mentions")).length;
    clockMs = 0;
    const second = await runProjectAeoCheck({
      project,
      stores,
      client,
      env: { DATAFORSEO_MODE: "live", DATAFORSEO_LOGIN: "login", DATAFORSEO_PASSWORD: "secret" },
      now: new Date(now.getTime() + 60_000),
      force: true,
      clock: () => clockMs,
      deadlineAt: LLM_CALL_TIMEOUT_MS * 4 + AEO_SAVE_MARGIN_MS,
    });
    expect(second.error ?? "").not.toContain("duplicate");
    const after = await stores.aeo.listSnapshots(project.id, check.id);
    expect(new Set(after.map((row) => row.engine)).size).toBe(after.length);
    expect(after.find((row) => row.engine === "chatgpt")).toMatchObject({ origin: "vendor", mentionCount: 4 });
    expect(urls.filter((url) => url.includes("chat_gpt/llm_responses"))).toHaveLength(1);
    expect(urls.filter((url) => url.includes("llm_mentions")).length).toBe(mentionsBefore);
  });

  it("does not resume last month or a budget-blocked check", async () => {
    const stores = createMemoryStores();
    const project = await projectWithPrompt(stores);
    const lastMonth = await stores.aeo.createCheck({
      projectId: project.id,
      mode: "live",
      startedAt: new Date("2026-09-02T12:00:00.000Z"),
    });
    await stores.aeo.finishCheck(project.id, lastMonth.id, {
      status: "failed",
      promptCount: 1,
      costUsd: 0,
      error: AEO_STOPPED_FOR_TIME,
      finishedAt: new Date("2026-09-02T12:05:00.000Z"),
    });
    await runProjectAeoCheck({
      project,
      stores,
      client: liveClient(async () => new Response(JSON.stringify(textAnswer(0.03)), { status: 200 })),
      env: { DATAFORSEO_MODE: "live", DATAFORSEO_LOGIN: "login", DATAFORSEO_PASSWORD: "secret" },
      now,
      force: true,
    });
    const afterMonth = await stores.aeo.listChecks(project.id, 5);
    expect(afterMonth.some((check) => check.id !== lastMonth.id)).toBe(true);
    expect((await stores.aeo.listResults(project.id, lastMonth.id))).toHaveLength(0);

    const storesBlocked = createMemoryStores();
    const blockedProject = await projectWithPrompt(storesBlocked);
    const blocked = await storesBlocked.aeo.createCheck({ projectId: blockedProject.id, mode: "live", startedAt: now });
    await storesBlocked.aeo.finishCheck(blockedProject.id, blocked.id, {
      status: "failed",
      promptCount: 1,
      costUsd: 0,
      error: "Monthly API budget reached. Spent 0.0000 USD of 1.0000 USD; this call is estimated at 2.0000 USD and 1.0000 USD remains. No vendor call was made.",
      finishedAt: now,
    });
    await runProjectAeoCheck({
      project: blockedProject,
      stores: storesBlocked,
      client: liveClient(async () => new Response(JSON.stringify(textAnswer(0.03)), { status: 200 })),
      env: { DATAFORSEO_MODE: "live", DATAFORSEO_LOGIN: "login", DATAFORSEO_PASSWORD: "secret" },
      now: new Date(now.getTime() + 86_400_000),
      force: true,
    });
    expect((await storesBlocked.aeo.listResults(blockedProject.id, blocked.id))).toHaveLength(0);
    expect((await storesBlocked.aeo.listChecks(blockedProject.id, 5)).some((check) => check.id !== blocked.id)).toBe(true);
  });

  it("estimates only unsaved engines and records an unknown cost for an owned claim with no result", async () => {
    const stores = createMemoryStores();
    const project = await projectWithPrompt(stores);
    await stores.projects.update(project.id, { ...project, monthlyApiBudgetUsd: 0.4 });
    const tight = (await stores.projects.get(project.id)) as Project;
    const check = await stores.aeo.createCheck({ projectId: tight.id, mode: "live", startedAt: now });
    await stores.aeo.insertResults(tight.id, [{
      projectId: tight.id,
      checkId: check.id,
      promptId: null,
      prompt: "Where can I buy a pie?",
      engine: "chatgpt",
      origin: "live",
      mentioned: true,
      citedUrl: null,
      rankInAnswer: null,
      competitorsNamed: [],
      excerpt: "already saved",
    }]);
    await stores.aeo.finishCheck(tight.id, check.id, {
      status: "failed",
      promptCount: 1,
      costUsd: 0.03,
      error: AEO_STOPPED_FOR_TIME,
      finishedAt: now,
    });
    const urls: string[] = [];
    const resumed = await runProjectAeoCheck({
      project: tight,
      stores,
      client: liveClient(async (url) => {
        urls.push(url);
        return new Response(JSON.stringify(textAnswer(0.03)), { status: 200 });
      }),
      env: { DATAFORSEO_MODE: "live", DATAFORSEO_LOGIN: "login", DATAFORSEO_PASSWORD: "secret" },
      now: new Date(now.getTime() + 60_000),
      force: true,
    });
    expect(resumed.error ?? "").not.toContain("Monthly API budget reached");
    expect(urls.some((url) => url.includes("perplexity"))).toBe(true);

    const heldStores = createMemoryStores();
    const heldProject = await projectWithPrompt(heldStores);
    const held = await heldStores.aeo.createCheck({
      projectId: heldProject.id,
      mode: "live",
      startedAt: new Date(now.getTime() - AEO_REQUEST_BUDGET_MS - 60_000),
    });
    await heldStores.aeo.claimEngine(heldProject.id, held.id, "where can i buy a pie?", "chatgpt");
    const heldUrls: string[] = [];
    await runProjectAeoCheck({
      project: heldProject,
      stores: heldStores,
      client: liveClient(async (url) => {
        heldUrls.push(url);
        return new Response(JSON.stringify(textAnswer(0.03)), { status: 200 });
      }),
      env: { DATAFORSEO_MODE: "live", DATAFORSEO_LOGIN: "login", DATAFORSEO_PASSWORD: "secret" },
      now,
      force: true,
    });
    expect(heldUrls.some((url) => url.includes("chat_gpt"))).toBe(false);
    const spend = await heldStores.spend.list(heldProject.id, 20);
    expect(spend.some((row) => row.endpoint === "aeo.llm_responses" && row.costUsd === null && (row.error ?? "").includes("may have been billed"))).toBe(true);
  });

  it("uses one batch deadline for every project", async () => {
    const stores = createMemoryStores();
    const first = await projectWithPrompt(stores);
    const secondProject = await stores.projects.create({
      name: "Second",
      primaryDomain: "second.example",
      competitorDomains: [],
      monthlyApiBudgetUsd: null,
      seedKeywords: ["pies"],
      businessSummary: "Sells pies to households.",
      locationCode: 2840,
      languageCode: "en",
    });
    await stores.aeo.replacePrompts(secondProject.id, [{ text: "Where can I buy a pie?", intent: null, active: true }]);
    let clockMs = 0;
    const urls: string[] = [];
    await runScheduledAeoBatch({
      projects: [first, secondProject],
      stores,
      client: liveClient(async (url) => {
        urls.push(url);
        clockMs += LLM_CALL_TIMEOUT_MS;
        return new Response(JSON.stringify(textAnswer(0.03)), { status: 200 });
      }),
      env: { DATAFORSEO_MODE: "live", DATAFORSEO_LOGIN: "login", DATAFORSEO_PASSWORD: "secret" },
      now,
      force: true,
      clock: () => clockMs,
      deadlineAt: LLM_CALL_TIMEOUT_MS + AEO_SAVE_MARGIN_MS,
    });
    expect(urls.filter((url) => url.includes("chat_gpt"))).toHaveLength(1);
  });

  it("releases a stale engine claim and keeps a fresh one", async () => {
    const stores = createMemoryStores();
    const project = await projectWithPrompt(stores);
    const check = await stores.aeo.createCheck({ projectId: project.id, mode: "live", startedAt: now });
    expect(await stores.aeo.claimEngine(project.id, check.id, "where can i buy a pie?", "chatgpt")).toBe("claimed");
    await stores.aeo.releaseStaleClaims(project.id, new Date(Date.now() - 60_000));
    expect(await stores.aeo.claimEngine(project.id, check.id, "where can i buy a pie?", "chatgpt")).toBe("owned");
    await stores.aeo.releaseStaleClaims(project.id, new Date(Date.now() + 1_000));
    expect(await stores.aeo.claimEngine(project.id, check.id, "where can i buy a pie?", "chatgpt")).toBe("claimed");
  });

  it("resumes the stopped check under a newer budget-blocked row and does not rebuy its saved prompt", async () => {
    const stores = createMemoryStores();
    const project = await projectWithPrompt(stores);
    const stopped = await stores.aeo.createCheck({ projectId: project.id, mode: "live", startedAt: now });
    await stores.aeo.insertResults(project.id, [{
      projectId: project.id,
      checkId: stopped.id,
      promptId: null,
      prompt: "Where can I buy a pie?",
      engine: "chatgpt",
      origin: "live",
      mentioned: true,
      citedUrl: null,
      rankInAnswer: null,
      competitorsNamed: [],
      excerpt: "already saved",
    }]);
    await stores.aeo.finishCheck(project.id, stopped.id, {
      status: "failed",
      promptCount: 1,
      costUsd: 0.03,
      error: AEO_STOPPED_FOR_TIME,
      finishedAt: now,
    });
    const budget = await stores.aeo.createCheck({ projectId: project.id, mode: "live", startedAt: new Date(now.getTime() + 120_000) });
    await stores.aeo.finishCheck(project.id, budget.id, {
      status: "failed",
      promptCount: 1,
      costUsd: 0,
      error: "Monthly API budget reached. Spent 0.0000 USD of 1.0000 USD; this call is estimated at 2.0000 USD and 1.0000 USD remains. No vendor call was made.",
      finishedAt: new Date(now.getTime() + 120_000),
    });
    const urls: string[] = [];
    await runProjectAeoCheck({
      project,
      stores,
      client: liveClient(async (url) => {
        urls.push(url);
        return new Response(JSON.stringify(textAnswer(0.03)), { status: 200 });
      }),
      env: { DATAFORSEO_MODE: "live", DATAFORSEO_LOGIN: "login", DATAFORSEO_PASSWORD: "secret" },
      now: new Date(now.getTime() + 180_000),
      force: true,
    });
    expect(urls.some((url) => url.includes("chat_gpt"))).toBe(false);
    expect((await stores.aeo.listResults(project.id, stopped.id)).find((row) => row.engine === "chatgpt")?.excerpt).toBe("already saved");
    expect(await stores.aeo.listChecks(project.id, 5)).toHaveLength(2);
  });

  it("marks a thrown check that already saved rows so the next run does not rebuy them or double-count the estimate", async () => {
    const stores = createMemoryStores();
    const project = await projectWithPrompt(stores);
    const insertSnapshots = stores.aeo.insertSnapshots.bind(stores.aeo);
    stores.aeo.insertSnapshots = async () => {
      throw new Error("snapshot write failed");
    };
    let clockMs = 0;
    const first = await runProjectAeoCheck({
      project,
      stores,
      client: liveClient(async (url) => {
        clockMs += LLM_CALL_TIMEOUT_MS;
        return new Response(JSON.stringify(textAnswer(0.03)), { status: 200 });
      }),
      env: { DATAFORSEO_MODE: "live", DATAFORSEO_LOGIN: "login", DATAFORSEO_PASSWORD: "secret" },
      now,
      force: true,
      clock: () => clockMs,
      deadlineAt: LLM_CALL_TIMEOUT_MS + AEO_SAVE_MARGIN_MS,
    });
    expect(first.error).toContain("snapshot write failed");
    expect(first.error).toContain(AEO_RESUME_SAVED);
    expect(first.error).not.toContain("This engine was not bought.");
    expect(first.error).not.toContain("Buyer prompt rows");
    const spend = await stores.spend.list(project.id, 20);
    expect(spend.some((row) => row.costUsd === null)).toBe(false);
    stores.aeo.insertSnapshots = insertSnapshots;
    const urls: string[] = [];
    clockMs = 0;
    await runProjectAeoCheck({
      project,
      stores,
      client: liveClient(async (url) => {
        urls.push(url);
        return new Response(JSON.stringify(textAnswer(0.03)), { status: 200 });
      }),
      env: { DATAFORSEO_MODE: "live", DATAFORSEO_LOGIN: "login", DATAFORSEO_PASSWORD: "secret" },
      now: new Date(now.getTime() + 60_000),
      force: true,
    });
    expect(urls.some((url) => url.includes("chat_gpt"))).toBe(false);
    expect(await stores.aeo.listChecks(project.id, 5)).toHaveLength(1);
  });

  it("keeps the claim when the first result write fails after a billed call", async () => {
    const stores = createMemoryStores();
    const project = await projectWithPrompt(stores);
    const urls: string[] = [];
    const insertResults = stores.aeo.insertResults.bind(stores.aeo);
    stores.aeo.insertResults = async () => {
      throw new Error("result write failed");
    };
    const first = await runProjectAeoCheck({
      project,
      stores,
      client: liveClient(async (url) => {
        urls.push(url);
        return new Response(JSON.stringify(textAnswer(0.03)), { status: 200 });
      }),
      env: { DATAFORSEO_MODE: "live", DATAFORSEO_LOGIN: "login", DATAFORSEO_PASSWORD: "secret" },
      now,
      force: true,
    });
    expect(first.error).toContain("result write failed");
    expect(first.error).toContain(AEO_RESUME_SAVED);
    expect(urls.filter((url) => url.includes("chat_gpt"))).toHaveLength(1);
    expect((await stores.spend.list(project.id, 20)).filter((row) => row.costUsd === null)).toHaveLength(0);
    stores.aeo.insertResults = insertResults;
    const secondUrls: string[] = [];
    await runProjectAeoCheck({
      project,
      stores,
      client: liveClient(async (url) => {
        secondUrls.push(url);
        return new Response(JSON.stringify(textAnswer(0.03)), { status: 200 });
      }),
      env: { DATAFORSEO_MODE: "live", DATAFORSEO_LOGIN: "login", DATAFORSEO_PASSWORD: "secret" },
      now: new Date(now.getTime() + 60_000),
      force: true,
    });
    expect(secondUrls.some((url) => url.includes("chat_gpt"))).toBe(false);
    expect(await stores.aeo.listChecks(project.id, 5)).toHaveLength(1);
    const unknown = (await stores.spend.list(project.id, 20)).filter((row) => row.costUsd === null);
    expect(unknown).toHaveLength(1);
    expect(unknown[0]?.estimatedCostUsd).toBe(0.03);
  });

  it("treats a fresh concurrent surface claim as blocked and a stale claim as already billed", async () => {
    const stores = createMemoryStores();
    const project = await projectWithPrompt(stores);
    expect(await stores.aeo.claimEngine(project.id, null, "how do i test soil", "google_ai_mode")).toBe("claimed");
    expect(await stores.aeo.claimEngine(project.id, null, "how do i test soil", "google_ai_mode")).toBe("blocked");
    expect(
      classifyExistingClaim({
        existingCheckId: null,
        existingCreatedAt: new Date(Date.now() - AEO_RUNNING_GUARD_MS - 1_000),
        checkId: null,
        now: Date.now(),
      }),
    ).toBe("owned");
  });
});
