import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { readStoredGscReason } from "@/lib/alerts/sync-warnings";
import { formatSyncedAtEt, gscSyncLabel } from "@/lib/gsc/freshness";
import { handleGscSync } from "@/lib/gsc/sync";
import { handleGscRefreshSchedule } from "@/lib/schedule/http";
import { persistGscRefreshToken } from "@/lib/gsc/token";
import { createMemoryStores } from "@/lib/store/memory";
import type { Stores } from "@/lib/store/types";

const KEY = "gsc-token-encryption-key-32-characters";
const REFRESH = "1//refresh-token-which-must-stay-secret";
const ENV = {
  SCHEDULE_SECRET: "secret",
  GOOGLE_CLIENT_ID: "client-id",
  GOOGLE_CLIENT_SECRET: "client-secret",
  GSC_TOKEN_ENCRYPTION_KEY: KEY,
  GSC_MODE: "live",
};

describe("Search Console freshness", () => {
  it("labels the sync in Eastern Time and warns after eight days", () => {
    const synced = new Date("2026-11-09T15:00:00.000Z");
    expect(formatSyncedAtEt(synced)).toContain("ET");
    expect(gscSyncLabel({ lastSuccessAt: synced, status: "ok", now: synced })?.label).toMatch(/^Last successful sync /);
    expect(gscSyncLabel({ lastSuccessAt: synced, status: "ok", now: synced })?.stale).toBe(false);
    const later = new Date(synced.getTime() + 9 * 24 * 60 * 60 * 1000);
    const stale = gscSyncLabel({ lastSuccessAt: synced, status: "ok", now: later });
    expect(stale?.stale).toBe(true);
    expect(stale?.label).toMatch(/more than 8 days old/);
    expect(gscSyncLabel({ lastSuccessAt: null, now: synced })).toBeNull();
  });

  it("refreshes a connected project with the schedule secret and skips a project that is already loading", async () => {
    const workflow = JSON.parse(readFileSync("n8n/weekly-gsc-sync.workflow.json", "utf8")) as {
      nodes: Array<{ name: string; parameters?: { url?: string } }>;
    };
    expect(workflow.nodes.some((node) => node.parameters?.url === "https://seo-platform.example/api/schedule/gsc-sync")).toBe(true);
    const stores = createMemoryStores();
    const project = await stores.projects.create({
      name: "Riverbend",
      primaryDomain: "riverbend.example",
      competitorDomains: [],
      monthlyApiBudgetUsd: 10,
      gscProperty: "sc-domain:riverbend.example",
      seedKeywords: ["grass fed beef"],
      businessSummary: "Sells grass-fed beef boxes to households.",
    });
    const env = {
      SCHEDULE_SECRET: "secret",
      GOOGLE_CLIENT_ID: "client-id",
      GOOGLE_CLIENT_SECRET: "client-secret",
      GSC_TOKEN_ENCRYPTION_KEY: KEY,
      GSC_MODE: "live",
    };
    expect(await persistGscRefreshToken(stores, env, project.id, REFRESH, new Date("2026-11-01T00:00:00.000Z"))).toEqual({ ok: true });
    const denied = await handleGscRefreshSchedule({
      env,
      authorization: "Bearer wrong",
      body: { offset: 0, limit: 1 },
      stores: stores as Stores,
    });
    expect(denied.status).toBe(401);

    const urls: string[] = [];
    const refreshed = await handleGscRefreshSchedule({
      env,
      authorization: "Bearer secret",
      body: { offset: 0, limit: 1 },
      stores,
      now: new Date("2026-11-09T15:00:00.000Z"),
      fetchImpl: async (url) => {
        urls.push(String(url));
        if (String(url) === "https://oauth2.googleapis.com/token") {
          return new Response(JSON.stringify({ access_token: "ya29.live" }), { status: 200 });
        }
        return new Response(JSON.stringify({ rows: [] }), { status: 200 });
      },
    });
    expect(refreshed.status).toBe(200);
    expect(refreshed.body.done).toBe(true);
    expect(urls.some((url) => url.includes("searchAnalytics"))).toBe(true);
    expect(JSON.stringify(refreshed.body)).not.toContain(REFRESH);
    const connection = await stores.gsc.getConnection(project.id);
    expect(connection?.lastSyncStatus === "ok" || connection?.lastSyncStatus === "empty").toBe(true);

    await stores.gsc.saveSync(project.id, "loading", null, new Date("2026-11-09T15:00:30.000Z"));
    const locked = await handleGscRefreshSchedule({
      env,
      authorization: "Bearer secret",
      body: { offset: 0, limit: 1 },
      stores,
      now: new Date("2026-11-09T15:00:40.000Z"),
      fetchImpl: async () => {
        throw new Error("must not start a second sync");
      },
    });
    expect(locked.status).toBe(200);
    const lockedProject = (locked.body.projects as Array<{ status: number; sync: string | null }>)[0];
    expect(lockedProject?.status).toBe(202);
    expect(lockedProject?.sync).toBe("loading");
  });

  it("keeps the last successful sync, names invalid_grant, and alerts in-app on a manual refresh", async () => {
    const stores = createMemoryStores();
    const project = await stores.projects.create({
      name: "Riverbend",
      primaryDomain: "riverbend.example",
      competitorDomains: [],
      monthlyApiBudgetUsd: 10,
      gscProperty: "sc-domain:riverbend.example",
      seedKeywords: ["grass fed beef"],
      businessSummary: "Sells grass-fed beef boxes to households.",
    });
    expect(await persistGscRefreshToken(stores, ENV, project.id, REFRESH, new Date("2026-11-01T00:00:00.000Z"))).toEqual({ ok: true });
    const successAt = new Date("2026-11-09T15:00:00.000Z");
    await handleGscSync({
      stores,
      projectId: project.id,
      env: ENV,
      now: successAt,
      force: true,
      fetchImpl: async (url) => {
        if (String(url) === "https://oauth2.googleapis.com/token") return new Response(JSON.stringify({ access_token: "ya29.live" }), { status: 200 });
        return new Response(JSON.stringify({ rows: [{ keys: ["beef", "https://riverbend.example/beef"], clicks: 1, impressions: 20, ctr: 0.05, position: 8 }] }), { status: 200 });
      },
    });
    const failedAt = new Date("2026-11-16T15:00:00.000Z");
    const manual = await handleGscSync({
      stores,
      projectId: project.id,
      env: ENV,
      now: failedAt,
      force: true,
      fetchImpl: async () => new Response(JSON.stringify({ error: "invalid_grant" }), { status: 400 }),
    });
    expect(manual.body.ok).toBe(false);
    expect(manual.body.error).toBe("Google access expired or revoked — reconnect Search Console");
    const connection = await stores.gsc.getConnection(project.id);
    expect(connection?.lastSyncAt?.toISOString()).toBe(successAt.toISOString());
    expect(connection?.lastSyncStatus).toBe("error");
    expect(readStoredGscReason(connection?.lastSyncError).code).toBe("invalid_grant");
    expect(readStoredGscReason(connection?.lastSyncError).attempt?.toISOString()).toBe(failedAt.toISOString());
    const notices = await stores.alerts.listNotifications([project.id], 5);
    expect(notices.map((notice) => notice.fingerprint)).toEqual(["gsc-sync:token_revoked"]);
    expect(notices[0]?.kind).toBe("gsc_sync");
    const label = gscSyncLabel({
      lastSuccessAt: connection?.lastSyncAt ?? null,
      status: connection?.lastSyncStatus,
      storedError: connection?.lastSyncError,
      periods: ["2026-10", "2026-11-13"],
      now: failedAt,
    });
    expect(label?.label).toContain(`Last successful sync ${formatSyncedAtEt(successAt)}`);
    expect(label?.label).toContain("Data window October 2026 and the 28 days ending Nov 13, 2026");
    expect(label?.label).toContain(`Last attempt failed at ${formatSyncedAtEt(failedAt)}`);
    expect(label?.label).toContain("Google access expired or revoked — reconnect Search Console");
    expect(label?.label.startsWith("Last synced ")).toBe(false);
  });

  it("stays 2xx while pages remain and returns 502 once the batch is done with a failure", async () => {
    const stores = createMemoryStores();
    const first = await stores.projects.create({
      name: "Alpha",
      primaryDomain: "alpha.example",
      competitorDomains: [],
      monthlyApiBudgetUsd: 10,
      gscProperty: "sc-domain:alpha.example",
      seedKeywords: ["alpha"],
      businessSummary: "Sells alpha parts to shops.",
    });
    const second = await stores.projects.create({
      name: "Beta",
      primaryDomain: "beta.example",
      competitorDomains: [],
      monthlyApiBudgetUsd: 10,
      gscProperty: "sc-domain:beta.example",
      seedKeywords: ["beta"],
      businessSummary: "Sells beta parts to shops.",
    });
    expect(await persistGscRefreshToken(stores, ENV, first.id, REFRESH, new Date("2026-11-01T00:00:00.000Z"))).toEqual({ ok: true });
    expect(await persistGscRefreshToken(stores, ENV, second.id, REFRESH, new Date("2026-11-01T00:00:00.000Z"))).toEqual({ ok: true });
    const env = { ...ENV };
    const fetchImpl = async (url: string) => {
      if (String(url) === "https://oauth2.googleapis.com/token") return new Response(JSON.stringify({ error: "invalid_grant" }), { status: 400 });
      return new Response(JSON.stringify({ rows: [] }), { status: 200 });
    };
    const page = await handleGscRefreshSchedule({
      env,
      authorization: "Bearer secret",
      body: { offset: 0, limit: 1 },
      stores,
      now: new Date("2026-11-16T15:00:00.000Z"),
      fetchImpl,
    });
    expect(page.status).toBe(200);
    expect(page.body.done).toBe(false);
    expect(page.body.failures).toHaveLength(1);
    const last = await handleGscRefreshSchedule({
      env,
      authorization: "Bearer secret",
      body: { offset: 1, limit: 1 },
      stores,
      now: new Date("2026-11-16T15:02:00.000Z"),
      fetchImpl,
    });
    expect(last.body.done).toBe(true);
    expect(last.status).toBe(502);
    expect(last.body.ok).toBe(false);
  });
});
