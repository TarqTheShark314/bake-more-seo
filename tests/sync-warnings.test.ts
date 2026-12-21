import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { AlertsPanel } from "@/components/alerts-panel";
import { ProjectSyncWarnings } from "@/components/project-warnings";
import { classifyGscSyncFailure, readStoredGscReason, recordGscSyncWarning } from "@/lib/alerts/sync-warnings";
import { evaluateClientAlerts } from "@/lib/alerts/evaluate";
import { loadGscQuickWins } from "@/lib/gsc/present";
import { deliveryRequests } from "@/lib/alerts/delivery";
import { DataForSeoClient } from "@/lib/dataforseo/client";
import { persistGscRefreshToken } from "@/lib/gsc/token";
import { MAX_ATTEMPTS } from "@/lib/schedule/attempts";
import { handleGscRefreshSchedule, handleRankSchedule } from "@/lib/schedule/http";
import { createMemoryStores } from "@/lib/store/memory";
import type { DataForSeoClient as DataForSeoClientType } from "@/lib/dataforseo/client";
import type { Notification, Stores } from "@/lib/store/types";

vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: () => undefined, refresh: () => undefined }) }));

const KEY = "gsc-token-encryption-key-32-characters";
const REFRESH = "1//refresh-token-which-must-stay-secret";
const ENV = {
  SCHEDULE_SECRET: "secret",
  GOOGLE_CLIENT_ID: "client-id",
  GOOGLE_CLIENT_SECRET: "client-secret",
  GSC_TOKEN_ENCRYPTION_KEY: KEY,
  GSC_MODE: "live",
};

async function connectedProject(stores: ReturnType<typeof createMemoryStores>, name = "Riverbend") {
  const project = await stores.projects.create({
    name,
    primaryDomain: "riverbend.example",
    competitorDomains: [],
    monthlyApiBudgetUsd: 10,
    gscProperty: "sc-domain:riverbend.example",
    seedKeywords: ["grass fed beef"],
    businessSummary: "Sells grass-fed beef boxes to households.",
  });
  expect(await persistGscRefreshToken(stores, ENV, project.id, REFRESH, new Date("2026-11-01T00:00:00.000Z"))).toEqual({ ok: true });
  return project;
}

function refusedToken(): Response {
  return new Response(JSON.stringify({ error: "invalid_grant" }), { status: 401 });
}

describe("Search Console sync warnings", () => {
  it("classifies token, property, and API failures without copying the provider body", async () => {
    expect(classifyGscSyncFailure("Google refused this Search Console read. Connect the account again.")).toBe("token_revoked");
    expect(classifyGscSyncFailure("Search Console token expired.")).toBe("token_revoked");
    expect(classifyGscSyncFailure("Pick a Search Console property first.")).toBe("missing_property");
    expect(classifyGscSyncFailure("Search Console did not return data. Connect again.")).toBe("api_error");
    expect(classifyGscSyncFailure("Saved Google access could not be read. Connect Search Console again.")).toBe("token_unreadable");
    expect(classifyGscSyncFailure("Connect Search Console again to load queries for this property.")).toBe("not_connected");
    expect(classifyGscSyncFailure({ status: 403, code: "forbidden", message: "User does not have sufficient permission for this property." })).toBe("permission");
    expect(classifyGscSyncFailure({ status: 500, message: "Search Console property returned an error." })).toBe("api_error");
    expect(classifyGscSyncFailure({ status: 400, code: "invalid_grant", message: "Token revoked for this property." })).toBe("token_revoked");
    expect(classifyGscSyncFailure({ status: 404, message: "Requested entity was not found." })).toBe("property_not_found");
    expect(classifyGscSyncFailure({ status: 403, code: "quotaExceeded", message: "Quota exceeded for this property." })).toBe("quota");
    expect(classifyGscSyncFailure({ status: 0, code: "network" })).toBe("network");
    const stores = createMemoryStores();
    const project = await stores.projects.create({
      name: "Riverbend",
      primaryDomain: "riverbend.example",
      competitorDomains: [],
      monthlyApiBudgetUsd: 10,
      seedKeywords: ["grass fed beef"],
      businessSummary: "Sells grass-fed beef boxes to households.",
    });
    const saved = await recordGscSyncWarning(stores.alerts, {
      projectId: project.id,
      projectName: project.name,
      message: "Pick a Search Console property first.",
      now: new Date("2026-11-09T15:00:00.000Z"),
    });
    expect(saved.reason).toBe("missing_property");
    expect(saved.notice.body).toContain("Pick a property");
  });

  it("creates one warning when a project sync fails, skips a duplicate, and clears it after a later sync succeeds", async () => {
    const stores = createMemoryStores();
    const project = await connectedProject(stores);
    const failed = await handleGscRefreshSchedule({
      env: ENV,
      authorization: "Bearer secret",
      body: { offset: 0, limit: 1 },
      stores,
      now: new Date("2026-11-09T15:00:00.000Z"),
      fetchImpl: async () => refusedToken(),
    });
    expect(failed.status).toBe(502);
    expect(failed.body.ok).toBe(false);
    expect(failed.body.batch).toMatchObject({ done: true, totalProjects: 1 });
    expect(failed.body.failures).toEqual([{ projectId: project.id, reason: "token_revoked" }]);
    expect((failed.body.projects as Array<{ error: string | null }>)[0]?.error).toBe("token_revoked");
    expect(JSON.stringify(failed.body)).not.toContain(REFRESH);
    expect(JSON.stringify(failed.body)).not.toContain("invalid_grant");
    expect(JSON.stringify(failed.body)).not.toContain("Google refused");

    const first = await stores.alerts.listNotifications([project.id], 10);
    expect(first).toHaveLength(1);
    expect(first[0]).toMatchObject({
      kind: "gsc_sync",
      fingerprint: "gsc-sync:token_revoked",
      title: "Riverbend: Search Console sync failed",
    });
    expect(first[0]?.body).toContain("Google access expired or revoked — reconnect Search Console");
    expect(first[0]?.body).not.toContain(REFRESH);
    await stores.alerts.markRead(project.id, first[0]!.id, new Date("2026-11-10T00:00:00.000Z"));

    const again = await handleGscRefreshSchedule({
      env: ENV,
      authorization: "Bearer secret",
      body: { offset: 0, limit: 1 },
      stores,
      now: new Date("2026-11-16T15:00:00.000Z"),
      fetchImpl: async () => refusedToken(),
    });
    expect(again.status).toBe(502);
    expect(again.body.failures).toEqual([{ projectId: project.id, reason: "token_revoked" }]);
    const second = await stores.alerts.listNotifications([project.id], 10);
    expect(second).toHaveLength(1);
    expect(second[0]?.id).toBe(first[0]?.id);
    expect(second[0]?.readAt?.toISOString()).toBe("2026-11-10T00:00:00.000Z");
    expect(second[0]?.createdAt.toISOString()).toBe("2026-11-16T15:00:00.000Z");
    await stores.alerts.insertNotification({
      projectId: project.id,
      kind: "job_failed",
      fingerprint: "job:gsc:2026-11-01T00:00:00.000Z",
      title: "Riverbend: Search Console sync failed",
      body: "Search Console token expired.",
    });
    await stores.alerts.insertNotification({
      projectId: project.id,
      kind: "job_failed",
      fingerprint: "job:rank:keep",
      title: "Riverbend: rank check failed",
      body: "Keep this rank notice.",
    });

    const synced = await handleGscRefreshSchedule({
      env: ENV,
      authorization: "Bearer secret",
      body: { offset: 0, limit: 1 },
      stores,
      now: new Date("2026-11-23T15:00:00.000Z"),
      fetchImpl: async (url) => {
        if (String(url) === "https://oauth2.googleapis.com/token") {
          return new Response(JSON.stringify({ access_token: "ya29.not-a-secret-for-logs" }), { status: 200 });
        }
        return new Response(JSON.stringify({ rows: [] }), { status: 200 });
      },
    });
    expect(synced.status).toBe(200);
    expect(synced.body.failures).toEqual([]);
    expect(JSON.stringify(synced.body)).not.toContain(REFRESH);
    expect(JSON.stringify(synced.body)).not.toContain("ya29.not-a-secret-for-logs");
    expect((await stores.alerts.listNotifications([project.id], 10)).map((notice) => notice.fingerprint)).toEqual(["job:rank:keep"]);

    const failedAgain = await handleGscRefreshSchedule({
      env: ENV,
      authorization: "Bearer secret",
      body: { offset: 0, limit: 1 },
      stores,
      now: new Date("2026-11-30T15:00:00.000Z"),
      fetchImpl: async () => refusedToken(),
    });
    expect(failedAgain.status).toBe(502);
    expect(failedAgain.body.failures).toEqual([{ projectId: project.id, reason: "token_revoked" }]);
    const reopened = await stores.alerts.listNotifications([project.id], 10);
    expect(reopened.map((notice) => notice.fingerprint).sort()).toEqual(["gsc-sync:token_revoked", "job:rank:keep"]);
    expect(reopened.find((notice) => notice.fingerprint === "gsc-sync:token_revoked")?.readAt).toBeNull();
  });

  it("records an API error and replaces a different open Search Console warning", async () => {
    const stores = createMemoryStores();
    const project = await connectedProject(stores);
    await handleGscRefreshSchedule({
      env: ENV,
      authorization: "Bearer secret",
      body: { offset: 0, limit: 1 },
      stores,
      now: new Date("2026-11-09T15:00:00.000Z"),
      fetchImpl: async () => refusedToken(),
    });
    const api = await handleGscRefreshSchedule({
      env: ENV,
      authorization: "Bearer secret",
      body: { offset: 0, limit: 1 },
      stores,
      now: new Date("2026-11-10T15:00:00.000Z"),
      fetchImpl: async (url) => {
        if (String(url) === "https://oauth2.googleapis.com/token") {
          return new Response(JSON.stringify({ access_token: "ya29.live" }), { status: 200 });
        }
        return new Response("nope", { status: 500 });
      },
    });
    expect(api.status).toBe(502);
    expect(api.body.failures).toEqual([{ projectId: project.id, reason: "api_error" }]);
    const notices = await stores.alerts.listNotifications([project.id], 10);
    expect(notices.map((notice) => notice.fingerprint)).toEqual(["gsc-sync:api_error"]);
    expect(notices[0]?.body).toContain("Search Console returned an error");
  });

  it("shows the warning on the client page and in the agency alerts list, and does not email or Slack it", async () => {
    const stores = createMemoryStores();
    const project = await connectedProject(stores);
    await handleGscRefreshSchedule({
      env: ENV,
      authorization: "Bearer secret",
      body: { offset: 0, limit: 1 },
      stores,
      now: new Date("2026-11-09T15:00:00.000Z"),
      fetchImpl: async () => refusedToken(),
    });
    const notices = await stores.alerts.listByFingerprints(project.id, ["gsc-sync:token_revoked"]);
    const notice = notices[0];
    expect(notice).toBeTruthy();
    const clientHtml = renderToStaticMarkup(createElement(ProjectSyncWarnings, { notices }));
    expect(clientHtml).toContain("banner warn");
    expect(clientHtml).toContain("reconnect Search Console");
    expect(clientHtml).toContain("Riverbend: Search Console sync failed");

    const agencyHtml = renderToStaticMarkup(
      createElement(AlertsPanel, {
        projects: [{ id: project.id, name: project.name }],
        settings: [],
        notices: notices.map((item) => ({ ...item, projectName: project.name })),
      }),
    );
    expect(agencyHtml).toContain("Notifications");
    expect(agencyHtml).toContain("Riverbend");
    expect(agencyHtml).toContain("reconnect Search Console");
    expect(
      deliveryRequests(
        {
          ALERT_DELIVERY_SEND: "1",
          ALERT_EMAIL_ENABLED: "1",
          ALERT_EMAIL_TO: "ops@example.com",
          ALERT_EMAIL_URL: "https://mail.example/send",
          ALERT_SLACK_ENABLED: "1",
          ALERT_SLACK_WEBHOOK_URL: "https://hooks.example/slack",
        },
        notices,
      ),
    ).toEqual([]);
  });

  it("keeps a stored token reason when the daily check only has the generic sentence", async () => {
    const stores = createMemoryStores();
    const project = await connectedProject(stores);
    const failed = await handleGscRefreshSchedule({
      env: ENV,
      authorization: "Bearer secret",
      body: { offset: 0, limit: 1 },
      stores,
      now: new Date("2026-11-09T15:00:00.000Z"),
      fetchImpl: async () => new Response(JSON.stringify({ error: "invalid_grant" }), { status: 400 }),
    });
    expect(failed.body.failures).toEqual([{ projectId: project.id, reason: "token_revoked" }]);
    const stored = await stores.gsc.getConnection(project.id);
    const parsed = readStoredGscReason(stored?.lastSyncError);
    expect(parsed.reason).toBe("token_revoked");
    expect(parsed.message).toBe("Google access expired or revoked — reconnect Search Console");
    expect(parsed.code).toBe("invalid_grant");
    expect(classifyGscSyncFailure(parsed.message)).toBe("token_revoked");
    const opened = (await stores.alerts.listNotifications([project.id], 5))[0];
    await stores.alerts.markRead(project.id, opened!.id, new Date("2026-11-09T16:00:00.000Z"));

    const created = await evaluateClientAlerts(stores, new Date("2026-11-10T07:00:00.000Z"));
    expect(created.filter((notice) => notice.kind === "gsc_sync")).toEqual([]);
    const notices = await stores.alerts.listNotifications([project.id], 10);
    expect(notices.map((notice) => notice.fingerprint)).toEqual(["gsc-sync:token_revoked"]);
    expect(notices[0]?.body).toContain("expired or revoked");
    expect(notices[0]?.body).not.toContain("returned an error");
    expect(notices[0]?.readAt?.toISOString()).toBe("2026-11-09T16:00:00.000Z");
    expect(notices[0]?.createdAt.toISOString()).toBe("2026-11-10T07:00:00.000Z");
  });

  it("does not relabel an open sync warning when the saved sentence has no reason code yet", async () => {
    const stores = createMemoryStores();
    const project = await connectedProject(stores);
    await stores.gsc.saveSync(project.id, "error", "Search Console did not return data. Connect again.", new Date("2026-11-09T15:00:00.000Z"));
    await stores.alerts.insertNotification({
      projectId: project.id,
      kind: "gsc_sync",
      fingerprint: "gsc-sync:token_revoked",
      title: "Riverbend: Search Console sync failed",
      body: "Search Console sync failed because the Google connection expired or was revoked. Reconnect Search Console.",
      createdAt: new Date("2026-11-09T15:00:00.000Z"),
    });
    await evaluateClientAlerts(stores, new Date("2026-11-10T07:00:00.000Z"));
    expect((await stores.alerts.listNotifications([project.id], 10)).map((notice) => notice.fingerprint)).toEqual(["gsc-sync:token_revoked"]);
  });

  it("says Google can't find a selected property on a 404, not that none is selected", async () => {
    const stores = createMemoryStores();
    const project = await connectedProject(stores);
    const result = await handleGscRefreshSchedule({
      env: ENV,
      authorization: "Bearer secret",
      body: { offset: 0, limit: 1 },
      stores,
      now: new Date("2026-11-09T15:00:00.000Z"),
      fetchImpl: async (url) => {
        if (String(url) === "https://oauth2.googleapis.com/token") {
          return new Response(JSON.stringify({ access_token: "ya29.live" }), { status: 200 });
        }
        return new Response(JSON.stringify({ error: { code: 404, message: "Search Console property was not found.", errors: [{ reason: "notFound" }] } }), { status: 404 });
      },
    });
    expect(result.status).toBe(502);
    expect(result.body.failures).toEqual([{ projectId: project.id, reason: "property_not_found" }]);
    expect((result.body.projects as Array<{ error: string | null }>)[0]?.error).toBe("property_not_found");
    const notice = (await stores.alerts.listNotifications([project.id], 5))[0];
    expect(notice?.body).toContain("Google can't find that Search Console property");
    expect(notice?.body).not.toContain("no Search Console property is selected");
    const shown = await loadGscQuickWins(stores, project, ENV, new Date("2026-11-09T15:00:00.000Z"));
    expect(shown.message).not.toContain("gsc-reason");
    expect(shown.message).not.toContain("no Search Console property is selected");
    const connection = await stores.gsc.getConnection(project.id);
    expect(connection?.lastSyncError).toContain("gsc-reason:property_not_found");
    expect(connection?.lastSyncError).not.toContain(REFRESH);
  });

  it("labels a permission error by its API code even when the text mentions a property", async () => {
    const stores = createMemoryStores();
    const project = await connectedProject(stores);
    const result = await handleGscRefreshSchedule({
      env: ENV,
      authorization: "Bearer secret",
      body: { offset: 0, limit: 1 },
      stores,
      now: new Date("2026-11-09T15:00:00.000Z"),
      fetchImpl: async (url) => {
        if (String(url) === "https://oauth2.googleapis.com/token") {
          return new Response(JSON.stringify({ access_token: "ya29.live" }), { status: 200 });
        }
        return new Response(
          JSON.stringify({
            error: {
              code: 403,
              message: "User does not have sufficient permission for this property.",
              errors: [{ reason: "forbidden", message: "User does not have sufficient permission for this property." }],
            },
          }),
          { status: 403 },
        );
      },
    });
    expect(result.status).toBe(502);
    expect(result.body.failures).toEqual([{ projectId: project.id, reason: "permission" }]);
    expect((result.body.projects as Array<{ error: string | null }>)[0]?.error).toBe("permission");
    expect(JSON.stringify(result.body)).not.toContain("sufficient permission");
    expect(JSON.stringify(result.body)).not.toContain("forbidden");
  });

  it("still returns 200 when saving the warning fails", async () => {
    const stores = createMemoryStores();
    const project = await connectedProject(stores);
    stores.alerts.findByFingerprint = async () => {
      throw new Error("db down");
    };
    const logged: string[] = [];
    const spy = vi.spyOn(console, "error").mockImplementation((line: unknown) => {
      logged.push(String(line));
    });
    try {
      const result = await handleGscRefreshSchedule({
        env: ENV,
        authorization: "Bearer secret",
        body: { offset: 0, limit: 1 },
        stores,
        now: new Date("2026-11-09T15:00:00.000Z"),
        fetchImpl: async () => refusedToken(),
      });
      expect(result.status).toBe(502);
      expect(result.body.ok).toBe(false);
      expect(result.body.failures).toEqual([{ projectId: project.id, reason: "token_revoked" }]);
      expect(logged.join("\n")).toContain("schedule warning write failed (gsc-sync): db down");
      expect(logged.join("\n")).not.toContain(REFRESH);
    } finally {
      spy.mockRestore();
    }
  });
});

describe("weekly rank incomplete warnings", () => {
  it("keeps the rank retry cap aligned with the n8n workflow", () => {
    expect(MAX_ATTEMPTS).toBe(12);
    const workflow = readFileSync("n8n/weekly-ranks.workflow.json", "utf8");
    expect(workflow).toContain(`attempt < ${MAX_ATTEMPTS}`);
  });

  async function rankProject(stores: ReturnType<typeof createMemoryStores>) {
    const project = await stores.projects.create({
      name: "Riverbend",
      primaryDomain: "riverbendcattlecompany.com",
      competitorDomains: [],
      monthlyApiBudgetUsd: 40,
      seedKeywords: ["grass fed beef"],
      businessSummary: "Cattle farm selling grass-fed beef.",
    });
    await stores.ranks.replaceKeywords(project.id, [
      { projectId: project.id, keyword: "grass fed beef", locationCode: 2840, device: "desktop" },
      { projectId: project.id, keyword: "riverbend cattle company", locationCode: 2840, device: "desktop" },
    ]);
    return project;
  }

  function blockingClient(calls: { count: number }): DataForSeoClientType {
    return {
      serpOrganic: async () => {
        calls.count += 1;
        throw new Error("rank warning must not buy a check");
      },
    } as unknown as DataForSeoClientType;
  }

  function scheduleInput(stores: Stores, client: DataForSeoClientType, now: string) {
    return {
      env: { SCHEDULE_SECRET: "secret", DATAFORSEO_MODE: "mock" },
      authorization: "Bearer secret",
      stores,
      client,
      budgetSource: "mock" as const,
      now: new Date(now),
    };
  }

  it("does not warn before the last pass", async () => {
    const stores = createMemoryStores();
    const project = await rankProject(stores);
    const calls = { count: 0 };
    const result = await handleRankSchedule({
      ...scheduleInput(stores, blockingClient(calls), "2026-11-09T11:00:00.000Z"),
      body: { offset: 0, limit: 1, attempt: MAX_ATTEMPTS - 1 },
      budgetMs: 0,
    });
    expect(result.status).toBe(202);
    expect(result.body.attempt).toBe(11);
    expect(calls.count).toBe(0);
    expect(await stores.alerts.listNotifications([project.id], 10)).toEqual([]);
  });

  it("warns once when attempt 12 still has unchecked keywords, and clears the warning when a later run finishes", async () => {
    const stores = createMemoryStores();
    const project = await rankProject(stores);
    const calls = { count: 0 };
    const client = blockingClient(calls);
    const first = await handleRankSchedule({
      ...scheduleInput(stores, client, "2026-11-09T11:00:00.000Z"),
      body: { offset: 0, limit: 1, attempt: MAX_ATTEMPTS },
      budgetMs: 0,
    });
    expect(first.status).toBe(202);
    expect(calls.count).toBe(0);
    const created = await stores.alerts.listNotifications([project.id], 10);
    expect(created).toHaveLength(1);
    expect(created[0]).toMatchObject({
      kind: "rank_incomplete",
      fingerprint: "rank-weekly:incomplete",
      title: "Riverbend: Weekly rank check incomplete",
    });
    expect(created[0]?.body).toBe("Weekly rank check incomplete: 2 of 2 keywords not checked this week (2026-11-09).");
    await stores.alerts.markRead(project.id, created[0]!.id, new Date("2026-11-10T00:00:00.000Z"));

    const repeat = await handleRankSchedule({
      ...scheduleInput(stores, client, "2026-11-16T11:00:00.000Z"),
      body: { offset: 0, limit: 1, attempt: MAX_ATTEMPTS },
      budgetMs: 0,
    });
    expect(repeat.status).toBe(202);
    expect(calls.count).toBe(0);
    const still = await stores.alerts.listNotifications([project.id], 10);
    expect(still).toHaveLength(1);
    expect(still[0]?.id).toBe(created[0]?.id);
    expect(still[0]?.readAt).toBeNull();
    expect(still[0]?.createdAt.toISOString()).toBe("2026-11-16T11:00:00.000Z");
    expect(still[0]?.body).toBe("Weekly rank check incomplete: 2 of 2 keywords not checked this week (2026-11-16).");

    const earlier = await handleRankSchedule({
      ...scheduleInput(stores, client, "2026-11-16T12:00:00.000Z"),
      body: { offset: 0, limit: 1, attempt: 3 },
      budgetMs: 0,
    });
    expect(earlier.status).toBe(202);
    expect(calls.count).toBe(0);
    expect(await stores.alerts.listNotifications([project.id], 10)).toHaveLength(1);

    const finished = await handleRankSchedule({
      ...scheduleInput(stores, new DataForSeoClient({ config: { mode: "mock", reason: "explicit" } }), "2026-11-16T13:00:00.000Z"),
      body: { offset: 0, limit: 1, attempt: 1 },
    });
    expect(finished.status).toBe(200);
    expect(finished.body.done).toBe(true);
    expect(calls.count).toBe(0);
    expect(await stores.alerts.listNotifications([project.id], 10)).toEqual([]);

    const reopened = await handleRankSchedule({
      ...scheduleInput(stores, client, "2026-11-25T11:00:00.000Z"),
      body: { offset: 0, limit: 1, attempt: MAX_ATTEMPTS },
      budgetMs: 0,
    });
    expect(reopened.status).toBe(202);
    expect(calls.count).toBe(0);
    const again = await stores.alerts.listNotifications([project.id], 10);
    expect(again).toHaveLength(1);
    expect(again[0]?.body).toBe("Weekly rank check incomplete: 2 of 2 keywords not checked this week (2026-11-25).");

    const clientHtml = renderToStaticMarkup(createElement(ProjectSyncWarnings, { notices: created as Notification[] }));
    expect(clientHtml).toContain("2 of 2 keywords not checked this week");
    const agencyHtml = renderToStaticMarkup(
      createElement(AlertsPanel, {
        projects: [{ id: project.id, name: "Riverbend" }],
        settings: [],
        notices: (created as Notification[]).map((notice) => ({ ...notice, projectName: "Riverbend" })),
      }),
    );
    expect(agencyHtml).toContain("2 of 2 keywords not checked this week");
    expect(agencyHtml).toContain("Riverbend");
  });

  it("warns when a pass ends with keyword errors before attempt 12, without another check", async () => {
    const stores = createMemoryStores();
    const project = await rankProject(stores);
    const calls = { count: 0 };
    const result = await handleRankSchedule({
      ...scheduleInput(stores, blockingClient(calls), "2026-11-09T11:00:00.000Z"),
      body: { offset: 0, limit: 1, attempt: 1 },
    });
    expect(result.status).toBe(200);
    expect(result.body.done).toBe(true);
    expect(calls.count).toBe(2);
    const notices = await stores.alerts.listNotifications([project.id], 10);
    expect(notices).toHaveLength(1);
    expect(notices[0]?.body).toBe("Weekly rank check incomplete: 2 of 2 keywords not checked this week (2026-11-09).");
  });

  it("warns when a live weekly run skips a project that already failed this week, and does not buy ranks", async () => {
    const stores = createMemoryStores();
    const project = await rankProject(stores);
    const now = new Date("2026-11-09T11:00:00.000Z");
    const check = await stores.ranks.createCheck({ projectId: project.id, mode: "live", startedAt: now });
    await stores.ranks.finishCheck(project.id, check.id, {
      status: "failed",
      keywordCount: 2,
      costUsd: 0,
      error: "Rank vendor failed.",
      finishedAt: now,
    });
    const calls = { count: 0 };
    const result = await handleRankSchedule({
      env: { SCHEDULE_SECRET: "secret", DATAFORSEO_MODE: "live", DATAFORSEO_LOGIN: "login", DATAFORSEO_PASSWORD: "password" },
      authorization: "Bearer secret",
      stores,
      client: blockingClient(calls),
      budgetSource: "live",
      now,
      body: { offset: 0, limit: 1, attempt: 1 },
    });
    expect(result.status).toBe(200);
    expect(result.body.done).toBe(true);
    expect(calls.count).toBe(0);
    const notices = await stores.alerts.listNotifications([project.id], 10);
    expect(notices).toHaveLength(1);
    expect(notices[0]?.fingerprint).toBe("rank-weekly:incomplete");
  });

  it("still returns the rank batch when saving the warning fails", async () => {
    const stores = createMemoryStores();
    await rankProject(stores);
    stores.alerts.findByFingerprint = async () => {
      throw new Error("db down");
    };
    const logged: string[] = [];
    const spy = vi.spyOn(console, "error").mockImplementation((line: unknown) => {
      logged.push(String(line));
    });
    const calls = { count: 0 };
    try {
      const result = await handleRankSchedule({
        ...scheduleInput(stores, blockingClient(calls), "2026-11-09T11:00:00.000Z"),
        body: { offset: 0, limit: 1, attempt: MAX_ATTEMPTS },
        budgetMs: 0,
      });
      expect(result.status).toBe(202);
      expect(result.body.ok).toBe(true);
      expect(result.body.done).toBe(false);
      expect(calls.count).toBe(0);
      expect(logged.join("\n")).toContain("schedule warning write failed (ranks): db down");
    } finally {
      spy.mockRestore();
    }
  });
});
