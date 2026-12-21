import { afterEach, describe, expect, it, vi } from "vitest";
import { POST as reply } from "@/app/api/content/brief-reply/route";
import { GET as getJob } from "@/app/api/content/brief-jobs/[jobId]/route";
import { generateContentBrief } from "@/lib/content/brief";
import {
  CONTENT_BRIEF_JOB_TIMEOUT_MS,
  CONTENT_BRIEF_OUTPUT_SCHEMA,
  CONTENT_BRIEF_TIMEOUT_ERROR,
  settleBriefJob,
} from "@/lib/content/jobs";
import { buildSkeleton } from "@/lib/content/skeleton";
import { completeContentBrief, mockOverlay } from "@/lib/content/llm";
import { resolveContentLlmProvider } from "@/lib/content/provider";
import { DataForSeoClient } from "@/lib/dataforseo/client";
import { DEFAULT_MARKET } from "@/lib/markets";
import { createMemoryStores } from "@/lib/store/memory";
import type { Stores } from "@/lib/store/types";
import { clearTestAuth, signInTestUser } from "./support/auth";

const WEBHOOK_KEY = "content-hook-key-should-not-leak";
const REPLY_SECRET = "content-reply-secret-should-not-leak";
const WEBHOOK_URL = "https://hooks.example.test/content-secret-path";

const storesHolder = vi.hoisted(() => ({ current: null as Stores | null }));

vi.mock("@/server/runtime", () => ({
  getRuntime: () => {
    if (!storesHolder.current) throw new Error("test stores are not set");
    return { stores: storesHolder.current };
  },
  isUuid: (value: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value),
}));

afterEach(() => {
  vi.unstubAllGlobals();
  storesHolder.current = null;
  delete process.env.CONTENT_BOT_REPLY_SECRET;
  delete process.env.CONTENT_BOT_WEBHOOK_URL;
  delete process.env.CONTENT_BOT_WEBHOOK_KEY;
  delete process.env.CONTENT_LLM_PROVIDER;
  clearTestAuth();
});

function jsonRequest(url: string, body: unknown, headers?: Record<string, string>) {
  return new Request(url, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
}

function mockContentClient() {
  return new DataForSeoClient({
    config: { mode: "mock", reason: "explicit" },
    fetchImpl: async () => {
      throw new Error("mock must not fetch");
    },
  });
}

function grokEnv(extra: Record<string, string | undefined> = {}) {
  return {
    CONTENT_LLM_PROVIDER: "grokbot",
    CONTENT_BOT_WEBHOOK_URL: WEBHOOK_URL,
    CONTENT_BOT_WEBHOOK_KEY: WEBHOOK_KEY,
    DATAFORSEO_MODE: "mock",
    ...extra,
  };
}

const validBrief = {
  relatedKeywords: ["pie crust", "apple filling", "baking time", "pie spice"],
  outline: [
    { h2: "Choose the apples", h3s: ["Granny Smith"] },
    { h2: "Make the crust", h3s: [] },
    { h2: "Fill the pie", h3s: ["Spice the fruit"] },
    { h2: "Bake the pie", h3s: ["Oven temperature"] },
  ],
  entities: ["Granny Smith", "Honeycrisp"],
  faq: [
    { question: "How long do you bake apple pie?", answerAngle: "Answer in two sentences using the rival pages." },
    { question: "Which apples hold their shape?", answerAngle: null },
  ],
  titleTip: "Start the title with apple pie. Keep it between 50 and 60 characters.",
  metaTip: "Mention apple pie once in the first 120 characters. Keep the description between 140 and 160 characters.",
};

describe("content LLM provider", () => {
  it("selects grokbot, anthropic, or the OpenAI-compatible default", () => {
    expect(resolveContentLlmProvider({})).toBe("openai");
    expect(resolveContentLlmProvider({ CONTENT_LLM_PROVIDER: "  Anthropic " })).toBe("anthropic");
    expect(resolveContentLlmProvider({ CONTENT_LLM_PROVIDER: "GrokBot" })).toBe("grokbot");
    expect(resolveContentLlmProvider({ CONTENT_LLM_PROVIDER: "other" })).toBe("openai");
  });

  it("does not call a model API when the provider is grokbot", async () => {
    const skeleton = buildSkeleton({ keyword: "pecan pie", paa: [], pages: [], wordCounts: [], fleschScores: [] });
    const fetchImpl = vi.fn(async () => new Response("{}", { status: 200 }));
    await expect(
      completeContentBrief(
        { keyword: "pecan pie", paa: [], rivals: [], skeleton },
        { DATAFORSEO_MODE: "live", CONTENT_LLM_PROVIDER: "grokbot", CONTENT_LLM_API_KEY: "sk-ant-should-not-send" },
        fetchImpl,
      ),
    ).rejects.toThrow(/grokbot/);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("still calls the Anthropic Messages API when that provider is selected", async () => {
    const skeleton = buildSkeleton({ keyword: "pecan pie", paa: [], pages: [], wordCounts: [], fleschScores: [] });
    const input = { keyword: "pecan pie", paa: [], rivals: [], skeleton };
    let url = "";
    const raw = await completeContentBrief(
      input,
      { DATAFORSEO_MODE: "live", CONTENT_LLM_PROVIDER: "anthropic", CONTENT_LLM_API_KEY: "sk-ant-test" },
      async (seen, init) => {
        url = String(seen);
        expect(new Headers(init?.headers).get("x-api-key")).toBe("sk-ant-test");
        return new Response(JSON.stringify({ content: [{ type: "text", text: JSON.stringify(mockOverlay(input)) }] }), { status: 200 });
      },
    );
    expect(url).toBe("https://api.anthropic.com/v1/messages");
    expect(raw).toEqual(mockOverlay(input));
  });
});

describe("content brief job state", () => {
  it("expires a pending job at five minutes and leaves a finished job alone", () => {
    const created = new Date("2026-11-09T12:00:00.000Z");
    const pending = {
      id: "job-1",
      projectId: "project-1",
      status: "pending" as "pending" | "done" | "error",
      keyword: "apple pie",
      locationCode: 2840,
      languageCode: "en",
      serpNote: null,
      context: null,
      briefId: null,
      error: null,
      createdAt: created,
      updatedAt: created,
    };
    expect(settleBriefJob(pending, new Date(created.getTime() + CONTENT_BRIEF_JOB_TIMEOUT_MS - 1)).status).toBe("pending");
    const expired = settleBriefJob(pending, new Date(created.getTime() + CONTENT_BRIEF_JOB_TIMEOUT_MS));
    expect(expired.status).toBe("error");
    expect(expired.error).toBe(CONTENT_BRIEF_TIMEOUT_ERROR);
    expect(expired.briefId).toBeNull();
    const later = settleBriefJob(expired, new Date(created.getTime() + CONTENT_BRIEF_JOB_TIMEOUT_MS * 2));
    expect(later).toEqual(expired);
  });

  it("wakes the content bot with project seeds and does not invent keywords from the domain", async () => {
    const stores = createMemoryStores();
    const project = await stores.projects.create({
      name: "Bake More Pies",
      primaryDomain: "bakemorepies.com",
      competitorDomains: ["rival.example"],
      monthlyApiBudgetUsd: 40,
      seedKeywords: ["seo retainer"],
      businessSummary: "An agency that plans search programs.",
    });
    const fetchImpl = vi.fn(async (_url: string, _init?: RequestInit) => new Response(null, { status: 202 }));
    let completed = false;
    const result = await generateContentBrief(
      {
        stores,
        client: mockContentClient(),
        budgetSource: "mock",
        now: new Date("2026-11-09T12:00:00.000Z"),
        env: grokEnv(),
        fetchImpl,
        completeBrief: async () => {
          completed = true;
          throw new Error("anthropic should not run");
        },
      },
      { projectId: project.id, keyword: "seo retainer", market: DEFAULT_MARKET, refresh: false },
    );
    expect(completed).toBe(false);
    expect(result).toMatchObject({ error: null, briefId: null, serpNote: null });
    expect(result.jobId).toEqual(expect.any(String));
    const job = await stores.content.getBriefJob(result.jobId ?? "");
    expect(job?.status).toBe("pending");
    expect(await stores.content.listBriefs(project.id, 10)).toEqual([]);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0] ?? [];
    if (!init) throw new Error("missing webhook init");
    expect(url).toBe(WEBHOOK_URL);
    const headers = init.headers as Record<string, string>;
    expect(headers.Authorization).toBe(`Bearer ${WEBHOOK_KEY}`);
    expect(headers["X-Automation-Key"]).toBe(WEBHOOK_KEY);
    const posted = JSON.parse(String(init.body));
    expect(posted).toMatchObject({
      action: "content_brief",
      jobId: result.jobId,
      projectId: project.id,
      domain: "bakemorepies.com",
      targetKeyword: "seo retainer",
      businessSummary: "An agency that plans search programs.",
      seedKeywords: ["seo retainer"],
      market: { locationCode: 2840, languageCode: "en" },
      competitors: ["rival.example"],
      outputSchema: CONTENT_BRIEF_OUTPUT_SCHEMA,
    });
    expect(posted.serp.paa).toEqual(expect.any(Array));
    expect(posted.serp.rivals.length).toBeGreaterThan(0);
    expect(posted.serp.rivals[0]).toEqual({
      url: expect.any(String),
      title: expect.any(String),
      h2: expect.any(Array),
      h3: expect.any(Array),
    });
    expect(Object.keys(posted.serp.rivals[0])).toEqual(["url", "title", "h2", "h3"]);
    expect(posted.seedKeywords).not.toContain("bakemorepies");
    expect(posted.targetKeyword).not.toContain("bakemorepies");
    expect(JSON.stringify(posted)).not.toContain(WEBHOOK_KEY);
    expect(JSON.stringify(posted)).not.toContain("visibleText");
  });

  it("keeps an empty seed list empty when the domain looks like a niche", async () => {
    const stores = createMemoryStores();
    const project = await stores.projects.create({
      name: "Bake More Pies",
      primaryDomain: "bakery.example",
      competitorDomains: [],
      monthlyApiBudgetUsd: 40,
      seedKeywords: [],
      businessSummary: null,
    });
    const fetchImpl = vi.fn(async (_url: string, _init?: RequestInit) => new Response(null, { status: 200 }));
    const result = await generateContentBrief(
      {
        stores,
        client: mockContentClient(),
        budgetSource: "mock",
        now: new Date("2026-11-09T12:00:00.000Z"),
        env: grokEnv(),
        fetchImpl,
      },
      { projectId: project.id, keyword: "apple pie", market: DEFAULT_MARKET, refresh: false },
    );
    const posted = JSON.parse(String(fetchImpl.mock.calls[0]?.[1]?.body));
    expect(result.jobId).toBeTruthy();
    expect(posted.seedKeywords).toEqual([]);
    expect(posted.businessSummary).toBeNull();
    expect(posted.seedKeywords).not.toContain("bakery");
    expect(posted.targetKeyword).toBe("apple pie");
  });

  it("records an error job when the content bot webhook is missing or rejects the wake", async () => {
    const stores = createMemoryStores();
    const project = await stores.projects.create({
      name: "Bake More Pies",
      primaryDomain: "bakemorepies.com",
      competitorDomains: [],
      monthlyApiBudgetUsd: 40,
      seedKeywords: ["seo retainer"],
      businessSummary: "An agency that plans search programs.",
    });
    const missing = await generateContentBrief(
      {
        stores,
        client: mockContentClient(),
        budgetSource: "mock",
        now: new Date("2026-11-09T12:00:00.000Z"),
        env: { CONTENT_LLM_PROVIDER: "grokbot" },
        fetchImpl: vi.fn(async () => new Response(null, { status: 200 })),
      },
      { projectId: project.id, keyword: "apple pie", market: DEFAULT_MARKET, refresh: false },
    );
    expect(missing.briefId).toBeNull();
    expect(missing.error).toContain("CONTENT_BOT_WEBHOOK_URL");
    expect(missing.error).toContain("CONTENT_BOT_WEBHOOK_KEY");
    expect(JSON.stringify(missing)).not.toContain(WEBHOOK_KEY);
    const missingJob = await stores.content.getBriefJob(missing.jobId ?? "");
    expect(missingJob?.status).toBe("error");

    const fetchImpl = vi.fn(async () => new Response("secret body " + WEBHOOK_URL, { status: 502 }));
    const rejected = await generateContentBrief(
      {
        stores,
        client: mockContentClient(),
        budgetSource: "mock",
        now: new Date("2026-11-09T12:05:00.000Z"),
        env: grokEnv(),
        fetchImpl,
      },
      { projectId: project.id, keyword: "apple pie", market: DEFAULT_MARKET, refresh: true },
    );
    expect(rejected.error).toMatch(/content bot/i);
    expect(JSON.stringify(rejected)).not.toContain(WEBHOOK_URL);
    expect(JSON.stringify(rejected)).not.toContain("secret body");
    expect((await stores.content.getBriefJob(rejected.jobId ?? ""))?.status).toBe("error");
  });

  it("saves a thin brief without a job when the SERP has no organic rows", async () => {
    const stores = createMemoryStores();
    const project = await stores.projects.create({
      name: "Bake More Pies",
      primaryDomain: "bakemorepies.com",
      competitorDomains: [],
      monthlyApiBudgetUsd: 40,
      seedKeywords: ["seo retainer"],
      businessSummary: "An agency that plans search programs.",
    });
    const emptySerp = {
      status_code: 20000,
      cost: 0.002,
      tasks: [{ status_code: 20000, cost: 0.002, result: [{ items: [{ type: "people_also_ask", items: [{ type: "people_also_ask_element", title: "How long do you bake apple pie?" }] }] }] }],
    };
    const client = new DataForSeoClient({
      config: { mode: "live" },
      login: "login",
      password: "password",
      fetchImpl: async () => new Response(JSON.stringify(emptySerp), { status: 200 }),
    });
    const fetchImpl = vi.fn(async () => new Response(null, { status: 200 }));
    const result = await generateContentBrief(
      {
        stores,
        client,
        budgetSource: "live",
        now: new Date("2026-11-09T12:00:00.000Z"),
        env: grokEnv(),
        fetchImpl,
      },
      { projectId: project.id, keyword: "apple pie", market: DEFAULT_MARKET, refresh: false },
    );
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(result.jobId).toBeNull();
    const brief = await stores.content.getBrief(project.id, result.briefId ?? "");
    expect(brief).toMatchObject({ status: "incomplete", incompleteReason: "thin_sources", llmError: null });
  });
});

describe("content brief reply route", () => {
  async function pendingAppleJob() {
    const stores = createMemoryStores();
    storesHolder.current = stores;
    const project = await stores.projects.create({
      name: "Bake More Pies",
      primaryDomain: "bakemorepies.com",
      competitorDomains: ["rival.example"],
      monthlyApiBudgetUsd: 40,
      seedKeywords: ["apple pie"],
      businessSummary: "A bakery that sells apple pie.",
    });
    const fetchImpl = vi.fn(async () => new Response(null, { status: 200 }));
    const result = await generateContentBrief(
      {
        stores,
        client: mockContentClient(),
        budgetSource: "mock",
        now: new Date(),
        env: grokEnv(),
        fetchImpl,
      },
      { projectId: project.id, keyword: "apple pie", market: DEFAULT_MARKET, refresh: false },
    );
    return { stores, project, jobId: result.jobId ?? "" };
  }

  it("requires the reply secret and does not echo it", async () => {
    const { jobId } = await pendingAppleJob();
    const disabled = await reply(jsonRequest("http://localhost/api/content/brief-reply", { jobId, ok: false, error: "nope" }));
    expect(disabled.status).toBe(503);
    expect(JSON.stringify(await disabled.json())).not.toContain(REPLY_SECRET);

    process.env.CONTENT_BOT_REPLY_SECRET = REPLY_SECRET;
    const denied = await reply(jsonRequest("http://localhost/api/content/brief-reply", { jobId, ok: false, error: "nope" }));
    expect(denied.status).toBe(401);
    expect(JSON.stringify(await denied.json())).not.toContain(REPLY_SECRET);

    const mismatched = await reply(
      jsonRequest(
        "http://localhost/api/content/brief-reply",
        { jobId, ok: false, error: "nope" },
        { authorization: `Bearer ${REPLY_SECRET}`, "x-content-reply-secret": "other-secret" },
      ),
    );
    expect(mismatched.status).toBe(401);

    const missing = await reply(
      jsonRequest(
        "http://localhost/api/content/brief-reply",
        { jobId: "00000000-0000-4000-8000-000000000000", ok: false, error: "gone" },
        { authorization: `Bearer ${REPLY_SECRET}` },
      ),
    );
    expect(missing.status).toBe(404);
    expect(await missing.json()).toEqual({ ok: false, error: "Job not found." });
  });

  it("rejects a brief that is not the overlay shape and leaves the job pending", async () => {
    process.env.CONTENT_BOT_REPLY_SECRET = REPLY_SECRET;
    const { stores, jobId } = await pendingAppleJob();
    const invalid = await reply(
      jsonRequest(
        "http://localhost/api/content/brief-reply",
        { jobId, ok: true, brief: { titleTip: "only one field" } },
        { "x-content-reply-secret": REPLY_SECRET },
      ),
    );
    expect(invalid.status).toBe(400);
    expect(await invalid.json()).toEqual({ ok: false, error: "Invalid body." });
    expect((await stores.content.getBriefJob(jobId))?.status).toBe("pending");
    expect(await stores.content.listBriefs((await stores.content.getBriefJob(jobId))?.projectId ?? "", 10)).toEqual([]);

    const notJson = await reply(
      new Request("http://localhost/api/content/brief-reply", {
        method: "POST",
        headers: { authorization: `Bearer ${REPLY_SECRET}`, "content-type": "application/json" },
        body: "{",
      }),
    );
    expect(notJson.status).toBe(400);
  });

  it("saves the brief when the bot replies ok and records an error without a brief otherwise", async () => {
    process.env.CONTENT_BOT_REPLY_SECRET = REPLY_SECRET;
    const { stores, project, jobId } = await pendingAppleJob();
    const accepted = await reply(
      jsonRequest(
        "http://localhost/api/content/brief-reply",
        { jobId, ok: true, brief: validBrief },
        { authorization: `Bearer ${REPLY_SECRET}` },
      ),
    );
    expect(accepted.status).toBe(200);
    expect(await accepted.json()).toEqual({ ok: true });
    const done = await stores.content.getBriefJob(jobId);
    expect(done?.status).toBe("done");
    expect(done?.error).toBeNull();
    const brief = await stores.content.getBrief(project.id, done?.briefId ?? "");
    expect(brief?.keyword).toBe("apple pie");
    expect(brief?.titleTip).toBe(validBrief.titleTip);
    expect(brief?.entities).toEqual(["Granny Smith", "Honeycrisp"]);
    expect(brief?.status).toBe("complete");

    const again = await reply(
      jsonRequest(
        "http://localhost/api/content/brief-reply",
        { jobId, ok: true, brief: validBrief },
        { authorization: `Bearer ${REPLY_SECRET}` },
      ),
    );
    expect(again.status).toBe(400);
    expect(await stores.content.listBriefs(project.id, 10)).toHaveLength(1);

    const failed = await pendingAppleJob();
    const errored = await reply(
      jsonRequest(
        "http://localhost/api/content/brief-reply",
        { jobId: failed.jobId, ok: false, error: "The model returned nothing." },
        { authorization: `Bearer ${REPLY_SECRET}` },
      ),
    );
    expect(errored.status).toBe(200);
    const failedJob = await failed.stores.content.getBriefJob(failed.jobId);
    expect(failedJob?.status).toBe("error");
    expect(failedJob?.error).toBe("The model returned nothing.");
    expect(failedJob?.briefId).toBeNull();
    expect(await failed.stores.content.listBriefs(failed.project.id, 10)).toEqual([]);
  });

  it("turns a poll of an old pending job into a timeout error", async () => {
    const stores = createMemoryStores();
    storesHolder.current = stores;
    const project = await stores.projects.create({
      name: "Bake More Pies",
      primaryDomain: "bakemorepies.com",
      competitorDomains: [],
      monthlyApiBudgetUsd: 40,
      seedKeywords: ["apple pie"],
      businessSummary: "A bakery that sells apple pie.",
    });
    const createdAt = new Date(Date.now() - CONTENT_BRIEF_JOB_TIMEOUT_MS - 1_000);
    const job = await stores.content.insertBriefJob({
      projectId: project.id,
      status: "pending",
      keyword: "apple pie",
      locationCode: 2840,
      languageCode: "en",
      serpNote: null,
      context: {
        domain: project.primaryDomain,
        businessSummary: project.businessSummary,
        seedKeywords: project.seedKeywords,
        competitors: [],
        paa: [],
        rivals: [],
        cards: [],
        skeleton: buildSkeleton({ keyword: "apple pie", paa: [], pages: [], wordCounts: [], fleschScores: [] }),
      },
      briefId: null,
      error: null,
      createdAt,
      updatedAt: createdAt,
    });
    const session = await signInTestUser();
    const hidden = await getJob(
      new Request(`http://localhost/api/content/brief-jobs/${job.id}?project=11111111-1111-4111-8111-111111111111`, { headers: { cookie: session.cookie } }),
      { params: Promise.resolve({ jobId: job.id }) },
    );
    expect(hidden.status).toBe(404);
    expect(JSON.stringify(await hidden.json())).not.toContain(project.id);
    expect((await stores.content.getBriefJob(job.id))?.status).toBe("pending");
    const res = await getJob(new Request(`http://localhost/api/content/brief-jobs/${job.id}?project=${project.id}`, { headers: { cookie: session.cookie } }), {
      params: Promise.resolve({ jobId: job.id }),
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({
      ok: true,
      jobId: job.id,
      projectId: project.id,
      status: "error",
      briefId: null,
      error: CONTENT_BRIEF_TIMEOUT_ERROR,
    });
    expect((await stores.content.getBriefJob(job.id))?.status).toBe("error");
    expect(JSON.stringify(body)).not.toContain(WEBHOOK_KEY);

    process.env.CONTENT_BOT_REPLY_SECRET = REPLY_SECRET;
    const late = await reply(
      jsonRequest(
        "http://localhost/api/content/brief-reply",
        { jobId: job.id, ok: true, brief: validBrief },
        { authorization: `Bearer ${REPLY_SECRET}` },
      ),
    );
    expect(late.status).toBe(400);
    expect(await stores.content.listBriefs(project.id, 10)).toEqual([]);
  });
});
