import { beforeEach, describe, expect, it, vi } from "vitest";
import { createDataForSeoClient } from "@/lib/dataforseo/client";
import { resolveDataForSeoConfig } from "@/lib/dataforseo/config";
import { authorizeMcp } from "@/lib/mcp/auth";
import { getSiteAuditStatus, refreshDomainResearch, refreshKeywordResearch, runProjectAudit, type McpContext } from "@/lib/mcp/actions";
import { handleMcpRequest } from "@/lib/mcp/server";
import { budgetSourceFor } from "@/lib/research/service";
import { createMemoryStores } from "@/lib/store/memory";
import type { Stores } from "@/lib/store/types";
import { validateProjectInput } from "@/lib/projects/validation";

const { scheduledAfter } = vi.hoisted(() => ({
  scheduledAfter: [] as Array<() => Promise<void> | void>,
}));

vi.mock("next/server", () => ({
  after: (task: () => Promise<void> | void) => {
    scheduledAfter.push(task);
  },
}));

const SECRET = "schedule-secret";

const TOOL_NAMES = [
  "list_projects",
  "run_site_audit",
  "get_site_audit_status",
  "refresh_domain_research",
  "refresh_competitor_research",
  "refresh_keyword_research",
  "run_aeo_check",
  "refresh_traffic",
  "refresh_backlinks",
];

function mcpRequest(body: unknown, headers: Record<string, string> = {}) {
  return new Request("https://seo.example/api/mcp", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      ...headers,
    },
    body: JSON.stringify(body),
  });
}

function runtime(stores: Stores, env: NodeJS.ProcessEnv) {
  const config = resolveDataForSeoConfig(env);
  return {
    stores,
    client: createDataForSeoClient(env, async () => {
      throw new Error("network");
    }),
    config,
    budgetSource: budgetSourceFor(env),
  };
}

function mcpContext(stores: Stores, env: NodeJS.ProcessEnv): McpContext {
  return { ...runtime(stores, env), env };
}

async function riverbendProject(stores: Stores) {
  return stores.projects.create(
    validateProjectInput({
      name: "Riverbend",
      primaryDomain: "riverbend.example",
      competitorDomainsRaw: "tracked-rival.com",
      monthlyApiBudgetRaw: "40",
    }),
  );
}

async function callTool(stores: Stores, env: NodeJS.ProcessEnv, name: string, args: Record<string, unknown>) {
  const response = await handleMcpRequest(
    mcpRequest(
      { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name, arguments: args } },
      { authorization: `Bearer ${SECRET}` },
    ),
    env,
    () => runtime(stores, env),
  );
  expect(response.status).toBe(200);
  const body = (await response.json()) as { result: { isError?: boolean; content: Array<{ text: string }> } };
  const text = body.result.content[0]?.text ?? "";
  return { body, text, payload: JSON.parse(text) as Record<string, unknown> };
}

beforeEach(() => {
  scheduledAfter.length = 0;
});

describe("MCP auth", () => {
  it("fails closed when the secret is unset, missing, or wrong", () => {
    expect(authorizeMcp({}, "Bearer secret", null)).toMatchObject({ ok: false, status: 503 });
    expect(authorizeMcp({ SCHEDULE_SECRET: "" }, "Bearer secret", null).ok).toBe(false);
    expect(authorizeMcp({ SCHEDULE_SECRET: SECRET }, null, null)).toMatchObject({ status: 401, message: "Unauthorized." });
    expect(authorizeMcp({ SCHEDULE_SECRET: SECRET }, "Bearer no", null).ok).toBe(false);
    expect(authorizeMcp({ SCHEDULE_SECRET: SECRET }, null, "no").ok).toBe(false);
    expect(authorizeMcp({ SCHEDULE_SECRET: SECRET }, `Bearer ${SECRET}`, "other").ok).toBe(false);
    expect(authorizeMcp({ SCHEDULE_SECRET: SECRET }, `Bearer ${SECRET}`, null).ok).toBe(true);
    expect(authorizeMcp({ SCHEDULE_SECRET: SECRET }, null, SECRET).ok).toBe(true);
    const denied = authorizeMcp({ SCHEDULE_SECRET: SECRET }, "Bearer wrong-token", null);
    expect(JSON.stringify(denied)).not.toContain("wrong-token");
    expect(JSON.stringify(denied)).not.toContain(SECRET);
  });

  it("does not load the app when the request has no credential", async () => {
    let loaded = false;
    const response = await handleMcpRequest(mcpRequest({ jsonrpc: "2.0", id: 1, method: "tools/list" }), { SCHEDULE_SECRET: SECRET }, () => {
      loaded = true;
      throw new Error("context should not load");
    });
    expect(response.status).toBe(401);
    expect(loaded).toBe(false);
    const body = await response.json();
    expect(body).toEqual({ ok: false, error: "Unauthorized." });
    expect(JSON.stringify(body)).not.toContain(SECRET);
  });

  it("stays disabled when SCHEDULE_SECRET is empty", async () => {
    const response = await handleMcpRequest(
      mcpRequest({ jsonrpc: "2.0", id: 1, method: "tools/list" }, { authorization: `Bearer ${SECRET}` }),
      {},
      () => {
        throw new Error("context should not load");
      },
    );
    expect(response.status).toBe(503);
    const body = await response.json();
    expect(body.error).toBe("MCP is disabled until SCHEDULE_SECRET is set.");
    expect(JSON.stringify(body)).not.toContain(SECRET);
  });
});

describe("MCP tools", () => {
  it("registers the action tools", async () => {
    const stores = createMemoryStores();
    const env = { SCHEDULE_SECRET: SECRET, DATAFORSEO_MODE: "mock", AUDIT_MODE: "mock" };
    const response = await handleMcpRequest(
      mcpRequest({ jsonrpc: "2.0", id: 1, method: "tools/list" }, { "x-api-key": SECRET }),
      env,
      () => runtime(stores, env),
    );
    expect(response.status).toBe(200);
    const body = await response.json();
    const tools = body.result.tools as Array<{ name: string; annotations?: { readOnlyHint?: boolean } }>;
    expect(tools.map((tool) => tool.name)).toEqual(TOOL_NAMES);
    expect(tools.find((tool) => tool.name === "list_projects")?.annotations?.readOnlyHint).toBe(true);
    expect(tools.find((tool) => tool.name === "run_site_audit")?.annotations?.readOnlyHint).toBe(false);
    expect(tools.find((tool) => tool.name === "get_site_audit_status")?.annotations?.readOnlyHint).toBe(true);
    expect(JSON.stringify(body)).not.toContain(SECRET);
  });

  it("starts a site audit without waiting for the crawl", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("network should not be used"));
    try {
      const stores = createMemoryStores();
      const project = await riverbendProject(stores);
      const env = { SCHEDULE_SECRET: SECRET, DATAFORSEO_MODE: "mock", AUDIT_MODE: "mock" };
      const started = await callTool(stores, env, "run_site_audit", { projectId: project.id });
      expect(started.payload).toMatchObject({
        ok: true,
        status: "started",
        projectId: project.id,
        costUsd: 0,
        error: null,
        summary: `Audit started; check status with get_site_audit_status or open /projects/${project.id}/audit`,
      });
      expect(started.body.result.isError).toBe(false);
      expect(started.text).not.toContain(SECRET);
      const auditRunId = started.payload.auditRunId;
      expect(typeof auditRunId).toBe("string");
      expect(scheduledAfter).toHaveLength(1);
      const runningRow = await stores.audits.getRun(project.id, String(auditRunId));
      expect(runningRow?.status).toBe("running");
      expect(runningRow?.pagesCrawled).toBe(0);

      const duplicate = await callTool(stores, env, "run_site_audit", { projectId: project.id });
      expect(duplicate.payload).toMatchObject({
        ok: true,
        status: "running",
        auditRunId,
        projectId: project.id,
      });
      expect(scheduledAfter).toHaveLength(1);
      expect(await stores.audits.listRuns(project.id, 5)).toHaveLength(1);

      const running = await callTool(stores, env, "get_site_audit_status", { projectId: project.id, auditRunId });
      expect(running.payload).toMatchObject({
        ok: true,
        status: "running",
        auditRunId,
        projectId: project.id,
        finishedAt: null,
        pagesCrawled: 0,
        issueCount: 0,
        passIndex: 1,
        note: null,
        error: null,
        needsAnotherPass: false,
        costUsd: 0,
      });
      expect(running.payload.startedAt).toEqual(runningRow?.startedAt.toISOString());
      expect(running.payload.coverage).toBe(runningRow?.coverage);

      const job = scheduledAfter[0];
      expect(job).toBeTypeOf("function");
      await job?.();
      expect(fetchSpy).not.toHaveBeenCalled();
      const finished = await stores.audits.getRun(project.id, String(auditRunId));
      expect(finished?.status).toBe("completed");
      expect(finished?.pagesCrawled).toBeGreaterThan(0);

      const status = await callTool(stores, env, "get_site_audit_status", { projectId: project.id });
      expect(status.payload).toMatchObject({
        ok: true,
        status: "completed",
        auditRunId,
        projectId: project.id,
        pagesCrawled: finished?.pagesCrawled,
        issueCount: finished?.issueCount,
        coverage: finished?.coverage,
        passIndex: finished?.passIndex,
        needsAnotherPass: false,
        note: finished?.error ?? null,
        error: null,
        costUsd: 0,
        startedAt: finished?.startedAt.toISOString(),
        finishedAt: finished?.finishedAt?.toISOString(),
      });
      expect(status.payload.issueCount).toBeGreaterThan(0);
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it("returns the in-progress run and does not schedule a second crawl", async () => {
    const stores = createMemoryStores();
    const project = await riverbendProject(stores);
    const existing = await stores.audits.createRun({
      projectId: project.id,
      mode: "mock",
      pageCap: project.crawlPageCap,
      startedAt: new Date(),
    });
    const env = { SCHEDULE_SECRET: SECRET, DATAFORSEO_MODE: "mock", AUDIT_MODE: "mock" };
    const result = await runProjectAudit(mcpContext(stores, env), { projectId: project.id });
    expect(result).toMatchObject({
      ok: true,
      status: "running",
      auditRunId: existing.id,
      projectId: project.id,
      costUsd: 0,
      error: null,
    });
    expect(scheduledAfter).toHaveLength(0);
    expect(await stores.audits.listRuns(project.id, 5)).toHaveLength(1);
  });

  it("shapes get_site_audit_status for the latest run, a chosen id, a partial, and a failure", async () => {
    const stores = createMemoryStores();
    const project = await riverbendProject(stores);
    const env = { AUDIT_MODE: "mock" };
    const ctx = mcpContext(stores, env);
    expect(await getSiteAuditStatus(ctx, { projectId: project.id })).toMatchObject({
      ok: false,
      status: "error",
      error: "No audit run for this project.",
    });

    const older = await stores.audits.createRun({
      projectId: project.id,
      mode: "mock",
      pageCap: 50,
      startedAt: new Date("2026-11-01T00:00:00.000Z"),
      passIndex: 1,
    });
    await stores.audits.finishRun(project.id, older.id, {
      status: "completed",
      pagesCrawled: 4,
      issueCount: 1,
      error: null,
      finishedAt: new Date("2026-11-01T00:02:00.000Z"),
      coverage: "complete",
    });
    const newer = await stores.audits.createRun({
      projectId: project.id,
      mode: "mock",
      pageCap: 50,
      startedAt: new Date("2026-11-02T00:00:00.000Z"),
      passIndex: 2,
    });
    await stores.audits.finishRun(project.id, newer.id, {
      status: "completed",
      pagesCrawled: 12,
      issueCount: 3,
      error: "Pass 2 is partial.",
      finishedAt: new Date("2026-11-02T00:04:00.000Z"),
      coverage: "partial",
    });

    const latest = await getSiteAuditStatus(ctx, { projectId: project.id });
    expect(latest).toMatchObject({
      ok: true,
      status: "completed",
      auditRunId: newer.id,
      projectId: project.id,
      startedAt: "2026-11-02T00:00:00.000Z",
      finishedAt: "2026-11-02T00:04:00.000Z",
      pagesCrawled: 12,
      issueCount: 3,
      coverage: "partial",
      passIndex: 2,
      note: "Pass 2 is partial.",
      error: null,
      needsAnotherPass: true,
      costUsd: 0,
    });
    expect(latest.summary).toMatch(/another pass/i);

    const picked = await getSiteAuditStatus(ctx, { projectId: project.id, auditRunId: older.id });
    expect(picked).toMatchObject({
      ok: true,
      status: "completed",
      auditRunId: older.id,
      pagesCrawled: 4,
      issueCount: 1,
      coverage: "complete",
      passIndex: 1,
      note: null,
      needsAnotherPass: false,
      finishedAt: "2026-11-01T00:02:00.000Z",
    });

    expect(await getSiteAuditStatus(ctx, { projectId: project.id, auditRunId: "00000000-0000-4000-8000-000000000000" })).toMatchObject({
      ok: false,
      status: "error",
      error: "Audit run not found.",
    });

    const failed = await stores.audits.createRun({
      projectId: project.id,
      mode: "mock",
      pageCap: 50,
      startedAt: new Date("2026-11-03T00:00:00.000Z"),
    });
    await stores.audits.finishRun(project.id, failed.id, {
      status: "failed",
      pagesCrawled: 0,
      issueCount: 0,
      error: "The crawl did not fetch any pages.",
      finishedAt: new Date("2026-11-03T00:01:00.000Z"),
    });
    expect(await getSiteAuditStatus(ctx, { projectId: project.id, auditRunId: failed.id })).toMatchObject({
      ok: false,
      status: "failed",
      auditRunId: failed.id,
      projectId: project.id,
      startedAt: "2026-11-03T00:00:00.000Z",
      finishedAt: "2026-11-03T00:01:00.000Z",
      pagesCrawled: 0,
      issueCount: 0,
      passIndex: 1,
      note: "The crawl did not fetch any pages.",
      error: "The crawl did not fetch any pages.",
      needsAnotherPass: false,
      costUsd: 0,
    });
  });

  it("skips keyword ideas and overview when the project has no seeds", async () => {
    const stores = createMemoryStores();
    const project = await stores.projects.create(
      validateProjectInput({
        name: "Riverbend",
        primaryDomain: "riverbend.example",
        competitorDomainsRaw: "tracked-rival.com",
        monthlyApiBudgetRaw: "40",
      }),
    );
    const env = { DATAFORSEO_MODE: "mock", AUDIT_MODE: "mock" };
    const result = await refreshKeywordResearch({ ...runtime(stores, env), env }, { projectId: project.id });
    expect(result.ok).toBe(true);
    expect(result.ideas).toBeNull();
    expect(result.overview).toBeNull();
    expect(result.keywordPlanLabel).toMatch(/skipped/i);
    expect(result.keywordPlanLabel).toMatch(/domain name is not used/i);
    expect(result.ranked?.rowCount).toBeGreaterThan(0);
    expect(await stores.cache.list(project.id, "labs.keyword_ideas", 10)).toEqual([]);
    expect(await stores.cache.list(project.id, "labs.keyword_overview", 10)).toEqual([]);
  });

  it("hides unexpected failures and does not return the database URL", async () => {
    const stores = createMemoryStores();
    stores.projects.list = async () => {
      throw new Error("connect failed postgres://seo:secret-db@localhost/seo");
    };
    const env = { SCHEDULE_SECRET: SECRET, DATAFORSEO_MODE: "mock" };
    const response = await handleMcpRequest(
      mcpRequest(
        { jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "list_projects", arguments: {} } },
        { authorization: `Bearer ${SECRET}` },
      ),
      env,
      () => runtime(stores, env),
    );
    const body = await response.json();
    const text = body.result.content[0].text as string;
    expect(JSON.parse(text)).toMatchObject({ ok: false, error: "The action failed." });
    expect(text).not.toContain("secret-db");
    expect(text).not.toContain(SECRET);
  });

  it("does not call DataForSEO when the mode is misconfigured", async () => {
    let calls = 0;
    const stores = createMemoryStores();
    const project = await stores.projects.create(
      validateProjectInput({
        name: "Riverbend",
        primaryDomain: "riverbend.example",
        competitorDomainsRaw: "tracked-rival.com",
        monthlyApiBudgetRaw: "40",
        seedKeywordsRaw: "cabin rentals",
        businessSummaryRaw: "Cabin rentals in the mountains for weekend stays.",
      }),
    );
    const env = { DATAFORSEO_MODE: "live" };
    const config = resolveDataForSeoConfig(env);
    const result = await refreshDomainResearch(
      {
        env,
        stores,
        config,
        budgetSource: "live",
        client: createDataForSeoClient(env, async () => {
          calls += 1;
          throw new Error("network");
        }),
      },
      { projectId: project.id, refresh: true },
    );
    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/DATAFORSEO_LOGIN/);
    expect(calls).toBe(0);
  });
});
