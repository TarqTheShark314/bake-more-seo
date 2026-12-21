import { createServer, type Server } from "node:http";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: () => undefined }),
}));

import { AuditWorkspace } from "@/components/audit-workspace";
import { AUDIT_CHUNK_BUDGET_SECONDS, AUDIT_CONTINUATION_MAX_AGE_MS, AUDIT_FUNCTION_MAX_DURATION_SECONDS, auditChunkLeaseMs, chunkStopBufferMs } from "@/lib/audits/constants";
import { POST as chunkPost } from "@/app/api/projects/[projectId]/audit/chunk/route";
import { POST as continuePost } from "@/app/api/schedule/audits/continue/route";
import { auditContinuationOrigin, dispatchAuditContinuation, handleAuditContinue, performAuditChunk } from "@/lib/audits/continue";
import type { CrawlCheckpoint } from "@/lib/audits/checkpoint";
import type { PageFetcher } from "@/lib/audits/fetch";
import { AUDIT_NO_PROGRESS_CHUNKS, auditChunkShouldContinue, continuationNoProgressStreak, describeVisibleContinuation } from "@/lib/audits/progress";
import { runSiteAudit, settleStaleAuditRun } from "@/lib/audits/run";
import { createMemoryStores } from "@/lib/store/memory";

const servers: Server[] = [];

afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => new Promise<void>((resolve) => server.close(() => resolve()))));
});

describe("chunked audit crawl", () => {
  it("prefers the canonical AUTH_URL and falls back to VERCEL_URL", () => {
    expect(
      auditContinuationOrigin({
        AUTH_URL: "https://seo-platform-rosy.vercel.app/sign-in",
        VERCEL_URL: "seo-platform-abc123-bmp16.vercel.app",
      }),
    ).toBe("https://seo-platform-rosy.vercel.app");
    expect(auditContinuationOrigin({ VERCEL_URL: "seo-platform-abc123-bmp16.vercel.app" })).toBe("https://seo-platform-abc123-bmp16.vercel.app");
    expect(auditContinuationOrigin({})).toBeNull();
  });

  it("continues a partial past the n8n pass cap and keeps the page poll on", () => {
    const partial = { status: "completed", coverage: "partial" as const, pagesCrawled: 2520, pageCap: 3000 };
    expect(auditChunkShouldContinue(partial, 2400)).toBe(true);
    expect(auditChunkShouldContinue(partial, 2520)).toBe(false);
    expect(auditChunkShouldContinue({ ...partial, pagesCrawled: 3000 }, 2520)).toBe(false);
    expect(auditChunkShouldContinue({ status: "completed", coverage: "complete", pagesCrawled: 4, pageCap: 50 }, 0)).toBe(false);
    expect(auditChunkShouldContinue({ status: "running", coverage: "partial", pagesCrawled: 4, pageCap: 50 }, 0)).toBe(false);
    expect(AUDIT_NO_PROGRESS_CHUNKS).toBeGreaterThan(0);
    const html = renderToStaticMarkup(
      createElement(AuditWorkspace, {
        projectId: "00000000-0000-4000-8000-000000000001",
        pageCap: 3000,
        cmsProvider: null,
        runs: [
          {
            id: "run",
            status: "completed",
            mode: "live",
            pageCap: 3000,
            pagesCrawled: 2520,
            coverage: "partial",
            passIndex: 21,
            issueCount: 0,
            error: null,
            startedAt: "2026-12-16T00:00:00.000Z",
            finishedAt: "2026-12-16T00:03:00.000Z",
          },
        ],
        issues: [],
        fixes: [],
        exports: [],
        publishEnabled: false,
        auditMode: "live",
        continuation: "poll",
      }),
    );
    expect(html).toContain('data-audit-poll="on"');
    expect(html).toContain("Crawled 2520 of up to 3000 pages.");
    const paused = renderToStaticMarkup(
      createElement(AuditWorkspace, {
        projectId: "00000000-0000-4000-8000-000000000001",
        pageCap: 3000,
        cmsProvider: null,
        runs: [
          {
            id: "run",
            status: "completed",
            mode: "live",
            pageCap: 3000,
            pagesCrawled: 2520,
            coverage: "partial",
            passIndex: 21,
            issueCount: 0,
            error: null,
            startedAt: "2026-12-16T00:00:00.000Z",
            finishedAt: "2026-12-16T00:03:00.000Z",
          },
        ],
        issues: [],
        fixes: [],
        exports: [],
        publishEnabled: false,
        auditMode: "live",
        continuation: "paused",
      }),
    );
    expect(paused).toContain('data-audit-poll="off"');
    expect(paused).toContain("Audit paused, no progress.");
    expect(paused).toContain("Continue audit");
  });

  it("rejects a chunk poll without a session and a continuation without SCHEDULE_SECRET", async () => {
    const chunk = await chunkPost(
      new Request("https://seo.example/api/projects/00000000-0000-4000-8000-000000000001/audit/chunk", { method: "POST" }),
      { params: Promise.resolve({ projectId: "00000000-0000-4000-8000-000000000001" }) },
    );
    expect(chunk.status).toBe(401);

    const previous = process.env.SCHEDULE_SECRET;
    delete process.env.SCHEDULE_SECRET;
    try {
      const response = await continuePost(new Request("https://seo.example/api/schedule/audits/continue", { method: "POST", body: "not-json" }));
      expect(response.status).toBe(503);
      const body = await response.json();
      expect(body).toEqual({ ok: false, error: "Schedule endpoints are disabled until SCHEDULE_SECRET is set." });
    } finally {
      if (previous === undefined) delete process.env.SCHEDULE_SECRET;
      else process.env.SCHEDULE_SECRET = previous;
    }
  });

  it("rejects a malformed continuation before reading the body when the caller is not authenticated", async () => {
    const previous = process.env.SCHEDULE_SECRET;
    process.env.SCHEDULE_SECRET = "schedule-secret";
    try {
      const denied = await continuePost(new Request("https://seo.example/api/schedule/audits/continue", { method: "POST", body: "not-json" }));
      expect(denied.status).toBe(401);
      const accepted = await continuePost(
        new Request("https://seo.example/api/schedule/audits/continue", {
          method: "POST",
          headers: { authorization: "Bearer schedule-secret" },
          body: "not-json",
        }),
      );
      expect(accepted.status).toBe(400);
      expect(await accepted.json()).toEqual({ ok: false, error: "Body must be JSON." });
    } finally {
      if (previous === undefined) delete process.env.SCHEDULE_SECRET;
      else process.env.SCHEDULE_SECRET = previous;
    }
  });

  it("does not follow a redirect and logs a non-2xx status without the secret", async () => {
    const logged: string[] = [];
    const spy = vi.spyOn(console, "error").mockImplementation((message?: unknown) => {
      logged.push(String(message ?? ""));
    });
    const fetchImpl = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      expect(init?.redirect).toBe("manual");
      expect(init?.signal).toBeInstanceOf(AbortSignal);
      return new Response("no", { status: 401 });
    });
    const result = await dispatchAuditContinuation({
      env: { SCHEDULE_SECRET: "schedule-secret" },
      origin: "https://seo-platform-rosy.vercel.app",
      projectId: "00000000-0000-4000-8000-000000000001",
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    expect(result).toBe("skipped");
    expect(logged.join(" ")).toMatch(/\(401\)/);
    expect(logged.join(" ")).not.toContain("schedule-secret");
    spy.mockRestore();
  });

  it("auto-continues only a same-run checkpoint that gained pages", () => {
    const now = new Date("2026-12-16T12:00:00.000Z");
    const run = {
      id: "run-1",
      status: "completed",
      coverage: "partial" as const,
      pagesCrawled: 4,
      pageCap: 20,
      mode: "live",
      finishedAt: now,
    };
    const checkpoint = { domain: "shop.example.com", targetCap: 20 };
    const base = {
      run,
      checkpoint,
      checkpointRunId: run.id,
      domain: "shop.example.com",
      mode: "live",
      projectPageCap: 20,
      now,
      previousPages: 0,
      noProgressStreak: 0,
      leaseOpen: false,
    };
    expect(describeVisibleContinuation(base)).toMatchObject({ crawl: true, poll: true, paused: false, reason: "continue" });
    expect(describeVisibleContinuation({ ...base, checkpoint: null, checkpointRunId: null }).reason).toBe("no_checkpoint");
    expect(describeVisibleContinuation({ ...base, checkpointRunId: "other-run" }).reason).toBe("no_checkpoint");
    expect(describeVisibleContinuation({ ...base, now: new Date(now.getTime() + AUDIT_CONTINUATION_MAX_AGE_MS + 1_000) }).reason).toBe("stale");
    expect(describeVisibleContinuation({ ...base, projectPageCap: 21 }).reason).toBe("cap");
    expect(describeVisibleContinuation({ ...base, checkpoint: { domain: "shop.example.com", targetCap: 19 } }).reason).toBe("cap");
    expect(describeVisibleContinuation({ ...base, mode: "mock" }).reason).toBe("mode");
    expect(describeVisibleContinuation({ ...base, previousPages: 4, noProgressStreak: AUDIT_NO_PROGRESS_CHUNKS })).toMatchObject({
      crawl: false,
      poll: false,
      paused: true,
      reason: "paused",
    });
    expect(describeVisibleContinuation({ ...base, run: { ...run, status: "running" }, leaseOpen: true })).toMatchObject({
      crawl: false,
      poll: true,
      reason: "running",
    });
    expect(describeVisibleContinuation({ ...base, run: { ...run, status: "running", coverage: "complete" }, leaseOpen: false })).toMatchObject({
      crawl: true,
      reason: "resume",
    });
    const chain = continuationNoProgressStreak(
      { id: "c", pagesCrawled: 4, continuesFrom: "b" },
      [
        { id: "a", pagesCrawled: 4, continuesFrom: null },
        { id: "b", pagesCrawled: 4, continuesFrom: "a" },
        { id: "c", pagesCrawled: 4, continuesFrom: "b" },
      ],
    );
    expect(chain).toBe(2);
  });

  it("does not insert a run when a viewed partial cannot resume", async () => {
    const stores = createMemoryStores();
    const project = await shop(stores, 20);
    const now = new Date("2026-12-16T12:00:00.000Z");
    const partial = await stores.audits.createRun({ projectId: project.id, mode: "live", pageCap: 20, startedAt: now });
    await stores.audits.finishRun(project.id, partial.id, {
      status: "completed",
      pagesCrawled: 2,
      issueCount: 0,
      error: null,
      finishedAt: now,
      coverage: "partial",
    });
    const missing = await performAuditChunk({ project, stores, env: liveEnv(), origin: null, dispatch: false, now });
    expect(missing.crawled).toBe(false);
    expect(missing.reason).toBe("no_checkpoint");
    expect(await stores.audits.listRuns(project.id, 10)).toHaveLength(1);

    await stores.audits.saveCheckpoint(project.id, partial.id, frontierCheckpoint("shop.example.com", 20));
    const stale = await performAuditChunk({
      project,
      stores,
      env: liveEnv(),
      origin: null,
      dispatch: false,
      now: new Date(now.getTime() + AUDIT_CONTINUATION_MAX_AGE_MS + 60_000),
    });
    expect(stale.reason).toBe("stale");
    expect(stale.crawled).toBe(false);
    expect(await stores.audits.listRuns(project.id, 10)).toHaveLength(1);

    const changedCap = await performAuditChunk({
      project: { ...project, crawlPageCap: 21 },
      stores,
      env: liveEnv(),
      origin: null,
      dispatch: false,
      now,
    });
    expect(changedCap.reason).toBe("cap");
    expect(changedCap.crawled).toBe(false);
    expect(await stores.audits.listRuns(project.id, 10)).toHaveLength(1);

    const stalledParent = await stores.audits.createRun({
      projectId: project.id,
      mode: "live",
      pageCap: 20,
      startedAt: new Date(now.getTime() + 1_000),
      continuesFrom: partial.id,
    });
    await stores.audits.finishRun(project.id, stalledParent.id, {
      status: "completed",
      pagesCrawled: 2,
      issueCount: 0,
      error: null,
      finishedAt: new Date(now.getTime() + 2_000),
      coverage: "partial",
    });
    await stores.audits.saveCheckpoint(project.id, stalledParent.id, frontierCheckpoint("shop.example.com", 20));
    const stalled = await performAuditChunk({ project, stores, env: liveEnv(), origin: null, dispatch: false, now: new Date(now.getTime() + 3_000) });
    expect(stalled.crawled).toBe(false);
    expect(stalled.paused).toBe(true);
    expect(stalled.reason).toBe("paused");
    expect(await stores.audits.listRuns(project.id, 10)).toHaveLength(2);

    const running = await stores.audits.createRun({
      projectId: project.id,
      mode: "live",
      pageCap: 20,
      startedAt: new Date(now.getTime() + 4_000),
    });
    const busy = await performAuditChunk({ project, stores, env: liveEnv(), origin: null, dispatch: false, now: new Date(now.getTime() + 5_000) });
    expect(busy.crawled).toBe(false);
    expect(busy.reason).toBe("running");
    expect((await stores.audits.listRuns(project.id, 10)).some((run) => run.id === running.id && run.status === "running")).toBe(true);
    expect(await stores.audits.listRuns(project.id, 10)).toHaveLength(3);
  });

  it("stops a live chunk 200s into the 300s function budget", () => {
    expect(AUDIT_CHUNK_BUDGET_SECONDS).toBe(200);
    expect(AUDIT_CHUNK_BUDGET_SECONDS).toBeLessThan(AUDIT_FUNCTION_MAX_DURATION_SECONDS);
    const budget = AUDIT_FUNCTION_MAX_DURATION_SECONDS * 1000;
    expect(chunkStopBufferMs(budget)).toBe(100_000);
    expect(budget - chunkStopBufferMs(budget)).toBe(AUDIT_CHUNK_BUDGET_SECONDS * 1000);
    expect(auditChunkLeaseMs()).toBeGreaterThan(budget);
  });

  it("shows crawled X of up to N while a partial run can continue", () => {
    const html = renderToStaticMarkup(
      createElement(AuditWorkspace, {
        projectId: "00000000-0000-4000-8000-000000000001",
        pageCap: 500,
        cmsProvider: null,
        runs: [
          {
            id: "run",
            status: "completed",
            mode: "live",
            pageCap: 500,
            pagesCrawled: 4,
            coverage: "partial",
            passIndex: 1,
            issueCount: 0,
            error: null,
            startedAt: "2026-12-16T00:00:00.000Z",
            finishedAt: "2026-12-16T00:03:00.000Z",
          },
        ],
        issues: [],
        fixes: [],
        exports: [],
        publishEnabled: false,
        auditMode: "live",
      }),
    );
    expect(html).toContain("Crawled 4 of up to 500 pages.");
    expect(html).toContain('data-audit-poll="off"');
  });

  it("keeps a one-page site on a single completed run", async () => {
    const site = await startSite(["/"]);
    const stores = createMemoryStores();
    const project = await shop(stores);
    let scores = 0;
    const insert = stores.audits.insertIssues.bind(stores.audits);
    stores.audits.insertIssues = async (...args) => {
      scores += 1;
      return insert(...args);
    };
    const result = await runSiteAudit({
      project,
      stores,
      env: liveEnv(),
      fetcher: site.fetcher,
      renderer: async () => null,
      chunkPageLimit: 2,
    });
    expect(result.run.status).toBe("completed");
    expect(result.run.coverage).toBe("complete");
    expect(result.run.passIndex).toBe(1);
    expect(result.run.pagesCrawled).toBe(1);
    expect(result.run.error).toBeNull();
    expect(result.issues.length).toBeGreaterThan(0);
    expect(scores).toBe(1);
    expect(site.hits.get("/")).toBe(1);
    expect(await stores.audits.getCheckpoint(project.id, result.run.id)).toBeNull();
  });

  it("finishes a site that takes more than one chunk and scores once", async () => {
    const site = await startSite(["/", "/p/2", "/p/3", "/p/4", "/p/5"]);
    const stores = createMemoryStores();
    const project = await shop(stores, 20);
    let scores = 0;
    const insert = stores.audits.insertIssues.bind(stores.audits);
    stores.audits.insertIssues = async (...args) => {
      scores += 1;
      return insert(...args);
    };
    let latest = await runSiteAudit({
      project,
      stores,
      env: liveEnv(),
      fetcher: site.fetcher,
      renderer: async () => null,
      chunkPageLimit: 2,
    });
    expect(latest.run.coverage).toBe("partial");
    expect(latest.issues).toEqual([]);
    for (let pass = 0; pass < 6 && latest.run.coverage !== "complete"; pass += 1) {
      latest = await runSiteAudit({
        project,
        stores,
        env: liveEnv(),
        fetcher: site.fetcher,
        renderer: async () => null,
        chunkPageLimit: 2,
      });
    }
    expect(latest.run.coverage).toBe("complete");
    expect(latest.run.pagesCrawled).toBe(5);
    expect(latest.run.passIndex).toBeGreaterThan(1);
    expect(scores).toBe(1);
    for (const path of ["/", "/p/2", "/p/3", "/p/4", "/p/5"]) expect(site.hits.get(path)).toBe(1);
  });

  it("lets the second concurrent chunk invocation leave the pages to the first", async () => {
    const site = await startSite(["/", "/p/2", "/p/3"]);
    const stores = createMemoryStores();
    const project = await shop(stores, 10);
    let release = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let homeStarts = 0;
    const fetcher: PageFetcher = {
      async fetch(url: string) {
        if (new URL(url).pathname === "/") {
          homeStarts += 1;
          if (homeStarts === 1) await gate;
        }
        return site.fetcher.fetch(url);
      },
    };
    const first = runSiteAudit({
      project,
      stores,
      env: liveEnv(),
      fetcher,
      renderer: async () => null,
      chunkPageLimit: 2,
    });
    await vi.waitUntil(() => homeStarts === 1);
    await expect(
      runSiteAudit({
        project,
        stores,
        env: liveEnv(),
        fetcher,
        renderer: async () => null,
        chunkPageLimit: 2,
      }),
    ).rejects.toThrow(/already running/);
    release();
    const done = await first;
    expect(done.run.pagesCrawled).toBe(2);
    expect(site.hits.get("/")).toBe(1);
    expect(site.hits.get("/p/2")).toBe(1);
    expect(homeStarts).toBe(1);
  });

  it("resumes a crashed chunk after the lease expires without fetching saved pages again", async () => {
    const site = await startSite(["/", "/guide"]);
    const stores = createMemoryStores();
    const project = await shop(stores, 20);
    const now = new Date("2026-12-16T12:00:00.000Z");
    const crashed = await stores.audits.createRun({
      projectId: project.id,
      mode: "live",
      pageCap: 20,
      startedAt: new Date(now.getTime() - auditChunkLeaseMs() - 1_000),
    });
    const checkpoint: CrawlCheckpoint = {
      version: 1,
      domain: project.primaryDomain,
      targetCap: 20,
      pass: 1,
      sitemapFound: false,
      robots: { status: 404, body: "", fetchFailed: false },
      llmsTxt: { status: 404, body: "", fetchFailed: false },
      blocked: [],
      frontier: {
        primary: [{ url: "https://shop.example.com/guide", key: "https://shop.example.com/guide", fromSitemap: false, seed: false }],
        deferred: [],
        queued: ["https://shop.example.com/", "https://shop.example.com/guide"],
        completed: ["https://shop.example.com/"],
      },
      pages: [
        {
          hit: {
            requestedUrl: "https://shop.example.com/",
            finalUrl: "https://shop.example.com/",
            status: 200,
            redirectChain: [],
            redirectStatuses: [],
            contentType: "text/html",
            offHost: false,
            jsRendered: false,
            jsRenderFailed: false,
            renderState: "raw",
            renderReason: null,
            fromSitemap: false,
            fetchFailed: false,
            error: null,
          },
          parsed: null,
        },
      ],
    };
    await stores.audits.saveCheckpoint(project.id, crashed.id, checkpoint);
    await settleStaleAuditRun(stores, project.id, now);
    expect((await stores.audits.getRun(project.id, crashed.id))?.status).toBe("running");
    let scores = 0;
    const insert = stores.audits.insertIssues.bind(stores.audits);
    stores.audits.insertIssues = async (...args) => {
      scores += 1;
      return insert(...args);
    };
    const result = await runSiteAudit({
      project,
      stores,
      env: liveEnv(),
      fetcher: site.fetcher,
      renderer: async () => null,
      now,
      chunkPageLimit: 2,
    });
    expect(result.run.id).toBe(crashed.id);
    expect(result.run.passIndex).toBe(1);
    expect(result.run.coverage).toBe("complete");
    expect(result.run.pagesCrawled).toBe(2);
    expect(site.hits.get("/")).toBeUndefined();
    expect(site.hits.get("/guide")).toBe(1);
    expect(scores).toBe(1);
  });

  it("dispatches one authenticated continuation and ignores a duplicate follow-up", async () => {
    const site = await startSite(["/", "/p/2", "/p/3", "/p/4", "/p/5"]);
    const stores = createMemoryStores();
    const project = await shop(stores, 10);
    const calls: Array<{ url: string; authorization: string | null; body: string }> = [];
    const fetchImpl = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({
        url: String(url),
        authorization: new Headers(init?.headers).get("authorization"),
        body: String(init?.body ?? ""),
      });
      return new Response(JSON.stringify({ ok: true, accepted: true }), { status: 202 });
    });
    const env = { ...liveEnv(), SCHEDULE_SECRET: "schedule-secret" };
    const seeded = await runSiteAudit({
      project,
      stores,
      env,
      fetcher: site.fetcher,
      renderer: async () => null,
      chunkPageLimit: 2,
    });
    expect(seeded.run.coverage).toBe("partial");
    const result = await performAuditChunk({
      project,
      stores,
      env,
      origin: "https://seo.example",
      fetchImpl: fetchImpl as unknown as typeof fetch,
      fetcher: site.fetcher,
      renderer: async () => null,
      chunkPageLimit: 2,
    });
    expect(result.crawled).toBe(true);
    expect(result.status).toBe("ran");
    expect(result.coverage).toBe("partial");
    expect(result.passIndex).toBe(2);
    expect(result.needsAnotherPass).toBe(true);
    expect(calls).toEqual([
      {
        url: "https://seo.example/api/schedule/audits/continue",
        authorization: "Bearer schedule-secret",
        body: JSON.stringify({ projectId: project.id }),
      },
    ]);

    const denied = await handleAuditContinue({
      env,
      authorization: null,
      body: { projectId: project.id },
      stores,
      origin: "https://seo.example",
    });
    expect(denied.status).toBe(401);
    expect(denied.followUp).toBeNull();

    const accepted = await handleAuditContinue({
      env,
      authorization: "Bearer schedule-secret",
      body: { projectId: project.id },
      stores,
      origin: "https://seo.example",
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    expect(accepted.status).toBe(202);
    expect(accepted.body.progress).toMatch(/Crawled \d+ of up to 10 pages/);
    expect(accepted.followUp).toBeTypeOf("function");
  });
});

function frontierCheckpoint(domain: string, targetCap: number): CrawlCheckpoint {
  return {
    version: 1,
    domain,
    targetCap,
    pass: 1,
    sitemapFound: false,
    robots: { status: 404, body: "", fetchFailed: false },
    llmsTxt: { status: 404, body: "", fetchFailed: false },
    blocked: [],
    frontier: {
      primary: [{ url: `https://${domain}/guide`, key: `https://${domain}/guide`, fromSitemap: false, seed: false }],
      deferred: [],
      queued: [`https://${domain}/`, `https://${domain}/guide`],
      completed: [`https://${domain}/`],
    },
    pages: [],
  };
}

function liveEnv(): NodeJS.ProcessEnv {
  return { AUDIT_MODE: "live", AUDIT_PLAYWRIGHT: "0", AUDIT_DELAY_MS: "0" };
}

async function shop(stores: ReturnType<typeof createMemoryStores>, crawlPageCap = 50) {
  return stores.projects.create({
    name: "Riverbend",
    primaryDomain: "shop.example.com",
    competitorDomains: [],
    monthlyApiBudgetUsd: null,
    crawlPageCap,
  });
}

async function startSite(paths: string[]): Promise<{ hits: Map<string, number>; fetcher: PageFetcher }> {
  const hits = new Map<string, number>();
  const pages = new Map<string, string>();
  paths.forEach((path, index) => {
    const next = paths[index + 1] ?? null;
    const link = next ? `<a href="${next}">Next</a>` : "";
    pages.set(path, `<!doctype html><html><head><title>${path}</title></head><body><h1>${path}</h1>${link}</body></html>`);
  });
  const server = createServer((request, response) => {
    const path = new URL(request.url ?? "/", "http://127.0.0.1").pathname;
    hits.set(path, (hits.get(path) ?? 0) + 1);
    const body = pages.get(path);
    if (body === undefined) {
      response.writeHead(404, { "content-type": "text/plain" });
      response.end("");
      return;
    }
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    response.end(body);
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  const fetcher: PageFetcher = {
    async fetch(url: string) {
      const parsed = new URL(url);
      const response = await fetch(`http://127.0.0.1:${port}${parsed.pathname}${parsed.search}`);
      const body = await response.text();
      const headers: Record<string, string> = {};
      response.headers.forEach((value, key) => {
        headers[key] = value;
      });
      return { url, status: response.status, headers, body };
    },
  };
  return { hits, fetcher };
}
