import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { GscPropertyForm } from "@/components/gsc-connect";
import { QuickWinsPanel } from "@/components/keyword-research";
import { decryptGscRefreshToken } from "@/lib/gsc/crypto";
import { ensureDemoGsc, RIVERBEND_GSC_ROWS, seedDemoGscProjects } from "@/lib/gsc/demo";
import { SEARCH_ANALYTICS_ROW_LIMIT } from "@/lib/gsc/analytics";
import { loadReadyGscQuickWins } from "@/lib/gsc/landing";
import { finishGscCallback, gscCallbackMessage, gscOauthView, readGscChoices, readOauthQuery, startGscConnect, visibleGscCallbackMessage } from "@/lib/gsc/oauth";
import { loadGscQuickWins } from "@/lib/gsc/present";
import { assignGscPropertyAndSync, handleGscSync, syncGscProject } from "@/lib/gsc/sync";
import { createMemoryStores } from "@/lib/store/memory";
import type { GscSnapshotRow } from "@/lib/store/types";

const SECRET = "client-secret";
const KEY = "gsc-token-encryption-key-32-characters";
const REFRESH = "1//refresh-token-which-must-stay-secret";
const NOW = new Date("2026-11-09T15:00:00.000Z");
const PROPERTY = "https://www.riverbendcattlecompany.com/";

function configuredEnv(extra: Record<string, string | undefined> = {}) {
  return { GOOGLE_CLIENT_ID: "client-id", GOOGLE_CLIENT_SECRET: SECRET, GSC_TOKEN_ENCRYPTION_KEY: KEY, GSC_MODE: "live", ...extra };
}

function markup(node: ReactNode) {
  return renderToStaticMarkup(node);
}

function text(html: string) {
  return html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
}

function analyticsRow(query: string, page: string) {
  return { keys: [query, page], clicks: 8, impressions: 240, ctr: 8 / 240, position: 9.5 };
}

describe("live Search Console", () => {
  it("persists an encrypted refresh token from the callback and leaves it out of the cookie", async () => {
    const stores = createMemoryStores();
    const project = await stores.projects.create({
      name: "Riverbend Cattle Company",
      primaryDomain: "riverbendcattlecompany.com",
      competitorDomains: [],
      monthlyApiBudgetUsd: 10,
      seedKeywords: ["cattle"],
      businessSummary: "Raises and sells beef cattle.",
    });
    const env = configuredEnv();
    const started = startGscConnect({ projectId: project.id, origin: "https://seo.example", env, now: NOW });
    expect(started.ok).toBe(true);
    if (!started.ok) return;
    const authUrl = new URL(started.url);
    expect(authUrl.searchParams.get("access_type")).toBe("offline");
    expect(authUrl.searchParams.get("prompt")).toContain("consent");
    expect(authUrl.searchParams.get("scope")).toBe("https://www.googleapis.com/auth/webmasters.readonly");
    const state = authUrl.searchParams.get("state") ?? "";

    const finished = await finishGscCallback({
      env,
      origin: "https://seo.example",
      code: "auth-code",
      state,
      error: null,
      now: NOW,
      stores,
      fetchImpl: async (url, init) => {
        const target = String(url);
        if (target === "https://oauth2.googleapis.com/token") {
          expect(String(init?.body)).toContain("grant_type=authorization_code");
          return new Response(JSON.stringify({ access_token: "ya29.access", refresh_token: REFRESH, expires_in: 3600 }), { status: 200 });
        }
        expect(new Headers(init?.headers).get("authorization")).toBe("Bearer ya29.access");
        return new Response(JSON.stringify({ siteEntry: [{ siteUrl: PROPERTY, permissionLevel: "siteOwner" }] }), { status: 200 });
      },
    });

    expect(finished.ok).toBe(true);
    if (!finished.ok) return;
    expect(JSON.stringify(finished)).not.toContain(REFRESH);
    expect(JSON.stringify(finished)).not.toContain("ya29.access");
    expect(finished.cookie).not.toContain(REFRESH);
    expect(readGscChoices(finished.cookie, SECRET, project.id, NOW)?.sites).toEqual([PROPERTY]);
    const connection = await stores.gsc.getConnection(project.id);
    expect(connection?.refreshToken).toBeTruthy();
    expect(connection?.refreshToken).not.toContain(REFRESH);
    expect(decryptGscRefreshToken(connection?.refreshToken ?? "", KEY)).toBe(REFRESH);

    const logs: Array<{ googleError: string; step: string }> = [];
    const missingRefresh = await finishGscCallback({
      env,
      origin: "https://seo.example",
      code: "auth-code",
      state,
      error: null,
      now: NOW,
      stores,
      log: (event) => logs.push({ googleError: event.googleError, step: event.step }),
      fetchImpl: async (url) => {
        if (String(url) === "https://oauth2.googleapis.com/token") {
          return new Response(JSON.stringify({ access_token: "ya29.access" }), { status: 200 });
        }
        return new Response(JSON.stringify({ siteEntry: [{ siteUrl: PROPERTY, permissionLevel: "siteOwner" }] }), { status: 200 });
      },
    });
    expect(missingRefresh.ok).toBe(true);
    if (!missingRefresh.ok) return;
    expect(missingRefresh.refreshStored).toBe(false);
    expect(readGscChoices(missingRefresh.cookie, SECRET, project.id, NOW)?.sites).toEqual([PROPERTY]);
    expect(JSON.stringify(missingRefresh)).not.toContain("ya29.access");
    expect(logs).toContainEqual({ step: "token", googleError: "missing_refresh_token" });
    expect(gscCallbackMessage("refresh")).toContain("did not grant refresh");
    expect(gscCallbackMessage("token", "invalid_grant")).toBe("Google rejected the sign-in (invalid_grant). Connect again.");
    expect(gscCallbackMessage("token", "invalid_grant")).not.toContain("client id");
  });

  it("fetches Search Analytics when a property is chosen and replaces demo rows", async () => {
    const stores = createMemoryStores();
    const project = await stores.projects.create({
      name: "Riverbend Cattle Company",
      primaryDomain: "riverbendcattlecompany.com",
      competitorDomains: [],
      monthlyApiBudgetUsd: 10,
      seedKeywords: ["cattle"],
      businessSummary: "Raises and sells beef cattle.",
    });
    expect(await ensureDemoGsc(stores, project, { GSC_MODE: "mock" })).toBe(true);
    expect(await stores.gsc.listProject(project.id)).not.toHaveLength(0);
    const env = configuredEnv();
    const { persistGscRefreshToken } = await import("@/lib/gsc/token");
    expect(await persistGscRefreshToken(stores, env, project.id, REFRESH, NOW)).toEqual({ ok: true });

    const calls: string[] = [];
    const saved = await assignGscPropertyAndSync({
      stores,
      projectId: project.id,
      property: PROPERTY,
      allowed: [PROPERTY],
      env,
      now: NOW,
      fetchImpl: async (url, init) => {
        const target = String(url);
        calls.push(target);
        const body = String(init?.body ?? "");
        if (target === "https://oauth2.googleapis.com/token") {
          expect(body).toContain("grant_type=refresh_token");
          expect(body).toContain(encodeURIComponent(REFRESH));
          expect(new Headers(init?.headers).get("authorization")).toBeNull();
          return new Response(JSON.stringify({ access_token: "ya29.live", expires_in: 3600 }), { status: 200 });
        }
        expect(target).toBe(`https://www.googleapis.com/webmasters/v3/sites/${encodeURIComponent(PROPERTY)}/searchAnalytics/query`);
        expect(new Headers(init?.headers).get("authorization")).toBe("Bearer ya29.live");
        expect(body).not.toContain(REFRESH);
        const parsed = JSON.parse(body) as { startDate: string; endDate: string; dimensions: string[]; dataState: string };
        expect(parsed.dimensions).toEqual(["query", "page"]);
        if (parsed.dataState === "final") {
          expect(parsed.startDate).toBe("2026-10-01");
          expect(parsed.endDate).toBe("2026-10-31");
          return new Response(JSON.stringify({ rows: [analyticsRow("grass fed beef", `${PROPERTY}cattle`)] }), { status: 200 });
        }
        expect(parsed.dataState).toBe("all");
        expect(parsed.startDate).toBe("2026-10-10");
        expect(parsed.endDate).toBe("2026-11-06");
        return new Response(JSON.stringify({ rows: [analyticsRow("cattle for sale", `${PROPERTY}sale`)] }), { status: 200 });
      },
    });

    expect(saved).toEqual({ error: null });
    expect(calls).toHaveLength(3);
    const rows = await stores.gsc.listProject(project.id);
    expect(rows.map((row) => row.query).sort()).toEqual(["cattle for sale", "grass fed beef"]);
    expect(rows.every((row) => row.source === "live")).toBe(true);
    expect(rows.some((row) => row.query === "apple pie near me" || row.query === "pecan pie")).toBe(false);
    const view = await loadGscQuickWins(stores, { id: project.id, gscProperty: PROPERTY }, env);
    expect(view.period).toBe("2026-11-06");
    expect(view.rows.map((row) => row.query)).toEqual(["cattle for sale"]);
    expect(view.status).toBe("ok");
    const connection = await stores.gsc.getConnection(project.id);
    expect(connection?.refreshToken).not.toContain(REFRESH);
    expect(connection?.lastSyncError).toBeNull();
  });

  it("blocks demo rows in live mode and shows a reconnect error instead of fixtures", async () => {
    const stores = createMemoryStores();
    const project = await stores.projects.create({
      name: "Riverbend Cattle Company",
      primaryDomain: "riverbendcattlecompany.com",
      competitorDomains: [],
      monthlyApiBudgetUsd: 10,
      seedKeywords: ["cattle"],
      businessSummary: "Raises and sells beef cattle.",
    });
    const production = { VERCEL_ENV: "production", GSC_MODE: "mock", NODE_ENV: "production" };
    expect(await ensureDemoGsc(stores, project, production)).toBe(false);
    expect(await seedDemoGscProjects(stores, production)).toEqual({ seeded: [], skipped: [], missing: [], blocked: true });
    expect(await stores.gsc.countRows(project.id)).toBe(0);
    expect(await ensureDemoGsc(stores, project, { GSC_MODE: "mock" })).toBe(true);
    const saved = await stores.projects.get(project.id);
    if (!saved) throw new Error("missing project");

    const hidden = await loadGscQuickWins(stores, saved, { GSC_MODE: "live" });
    expect(hidden.rows).toEqual([]);
    expect(hidden.hasSnapshot).toBe(false);
    expect(hidden.message).toContain("Connect Search Console");
    expect(hidden.rows.map((row) => row.query)).not.toContain("apple pie near me");

    await stores.gsc.upsertRows(project.id, "2026-10", [
      { query: "bakery", page: null, clicks: 4, impressions: 80, ctr: 0.05, position: 8, source: "live" },
    ]);
    const liveBakery = await loadGscQuickWins(stores, saved, { GSC_MODE: "live" });
    expect(liveBakery.rows.map((row) => row.query)).toEqual(["bakery"]);

    const env = configuredEnv();
    const { persistGscRefreshToken } = await import("@/lib/gsc/token");
    expect(await persistGscRefreshToken(stores, env, project.id, REFRESH, NOW)).toEqual({ ok: true });
    const failed = await syncGscProject({
      stores,
      projectId: project.id,
      env,
      now: NOW,
      fetchImpl: async (url) => {
        if (String(url) === "https://oauth2.googleapis.com/token") {
          return new Response(JSON.stringify({ access_token: "ya29.live" }), { status: 200 });
        }
        return new Response("nope", { status: 503 });
      },
    });
    expect(failed.ok).toBe(false);
    if (failed.ok) return;
    expect(failed.message).not.toContain(REFRESH);
    expect(failed.message).not.toContain("ya29.live");
    const afterError = await stores.gsc.listProject(project.id);
    expect(afterError.some((row) => row.query === "apple pie near me" || row.query === "pecan pie")).toBe(false);
    expect(afterError.some((row) => row.query === "bakery" && row.source === "live")).toBe(true);
    const connection = await stores.gsc.getConnection(project.id);
    expect(connection?.lastSyncStatus).toBe("error");
    expect(connection?.lastSyncError ?? "").not.toContain(REFRESH);
    expect(connection?.refreshToken).not.toContain(REFRESH);

    const errored = await loadGscQuickWins(stores, { id: project.id, gscProperty: PROPERTY }, env);
    const fixture: GscSnapshotRow = {
      id: "fixture",
      projectId: project.id,
      period: "2026-10",
      query: "apple pie near me",
      page: "https://riverbendcattlecompany.com/order",
      clicks: RIVERBEND_GSC_ROWS[0].clicks,
      impressions: RIVERBEND_GSC_ROWS[0].impressions,
      ctr: RIVERBEND_GSC_ROWS[0].ctr,
      position: RIVERBEND_GSC_ROWS[0].position,
      source: "demo",
    };
    const html = markup(
      createElement(QuickWinsPanel, {
        projectId: project.id,
        gscProperty: PROPERTY,
        gscPeriod: errored.period,
        gscRows: [...errored.rows, fixture],
        oauth: gscOauthView(env),
        sync: {
          live: true,
          status: "error",
          message: errored.message,
          canRefresh: true,
          hasSnapshot: false,
        },
      }),
    );
    const body = text(html);
    expect(body).toContain("Reconnect Search Console");
    expect(body).toContain("Search Console returned an error");
    expect(body).not.toContain("apple pie near me");
    expect(body).not.toContain("pecan pie");
    expect(html).toContain(`/api/gsc/connect?projectId=${project.id}`);

    const emptyStores = createMemoryStores();
    const emptyProject = await emptyStores.projects.create({
      name: "Riverbend Cattle Company",
      primaryDomain: "riverbendcattlecompany.com",
      competitorDomains: [],
      monthlyApiBudgetUsd: 10,
    });
    await emptyStores.projects.update(emptyProject.id, {
      name: emptyProject.name,
      primaryDomain: emptyProject.primaryDomain,
      competitorDomains: [],
      monthlyApiBudgetUsd: 10,
      gscProperty: PROPERTY,
    });
    await emptyStores.gsc.upsertRows(emptyProject.id, "2026-10", [
      { query: "apple pie near me", page: null, clicks: 1, impressions: 10, ctr: 0.1, position: 8, source: "demo" },
    ]);
    expect(await persistGscRefreshToken(emptyStores, env, emptyProject.id, REFRESH, NOW)).toEqual({ ok: true });
    const emptied = await syncGscProject({
      stores: emptyStores,
      projectId: emptyProject.id,
      env,
      now: NOW,
      fetchImpl: async (url) => {
        if (String(url) === "https://oauth2.googleapis.com/token") {
          return new Response(JSON.stringify({ access_token: "ya29.live" }), { status: 200 });
        }
        return new Response(JSON.stringify({ rows: [] }), { status: 200 });
      },
    });
    expect(emptied).toEqual({ ok: true, status: "empty" });
    expect(await emptyStores.gsc.countRows(emptyProject.id)).toBe(0);
    const emptyView = await loadGscQuickWins(emptyStores, { id: emptyProject.id, gscProperty: PROPERTY }, env);
    const emptyHtml = text(
      markup(
        createElement(QuickWinsPanel, {
          projectId: emptyProject.id,
          gscProperty: PROPERTY,
          gscPeriod: emptyView.period,
          gscRows: emptyView.rows,
          oauth: gscOauthView(env),
          sync: {
            live: true,
            status: emptyView.status,
            message: emptyView.message,
            canRefresh: emptyView.canRefresh,
            hasSnapshot: emptyView.hasSnapshot,
          },
        }),
      ),
    );
    expect(emptyHtml).toContain("Search Console returned no queries");
    expect(emptyHtml).toContain("Reconnect Search Console");
    expect(emptyHtml).not.toContain("apple pie");
  });

  it("keeps a plus sign in the auth code and logs only Google's error code", async () => {
    const code = "4/0A+auth+code";
    const callbackUrl = `https://seo-platform-rosy.vercel.app/api/gsc/callback?code=${encodeURIComponent(code).replace(/%2B/g, "+")}&state=ignored&error=`;
    expect(readOauthQuery(callbackUrl, "code")).toBe(code);
    expect(new URL(callbackUrl).searchParams.get("code")).not.toBe(code);

    const stores = createMemoryStores();
    const project = await stores.projects.create({
      name: "Riverbend Cattle Company",
      primaryDomain: "riverbendcattlecompany.com",
      competitorDomains: [],
      monthlyApiBudgetUsd: 10,
    });
    const started = startGscConnect({ projectId: project.id, origin: "https://seo.example", env: configuredEnv(), now: NOW });
    if (!started.ok) throw new Error("expected a redirect");
    const state = new URL(started.url).searchParams.get("state") ?? "";
    const logs: string[] = [];
    const failed = await finishGscCallback({
      env: configuredEnv(),
      origin: "https://seo.example",
      code: readOauthQuery(`https://seo.example/api/gsc/callback?code=4%2F0A+auth+code&state=${encodeURIComponent(state)}`, "code"),
      state,
      error: null,
      now: NOW,
      stores,
      log: (event) => logs.push(JSON.stringify(event)),
      fetchImpl: async (_url, init) => {
        expect(String(init?.body)).toContain("code=4%2F0A%2Bauth%2Bcode");
        expect(String(init?.body)).not.toContain("4/0A auth");
        return new Response(JSON.stringify({ error: "invalid_grant", error_description: "Malformed auth code.", access_token: "ya29.leaked" }), { status: 400 });
      },
    });
    expect(failed).toMatchObject({ ok: false, projectId: project.id, reason: "token", googleError: "invalid_grant" });
    const logged = logs.join("\n");
    expect(logged).toContain("invalid_grant");
    expect(logged).not.toContain(code);
    expect(logged).not.toContain("ya29.leaked");
    expect(logged).not.toContain(SECRET);
    expect(logged).not.toContain("Malformed");
  });

  it("lists properties and loads the saved property when Google omits the refresh token", async () => {
    const stores = createMemoryStores();
    const project = await stores.projects.create({
      name: "Riverbend Cattle Company",
      primaryDomain: "riverbendcattlecompany.com",
      competitorDomains: [],
      monthlyApiBudgetUsd: 10,
      gscProperty: PROPERTY,
      seedKeywords: ["cattle"],
      businessSummary: "Raises and sells beef cattle.",
    });
    await stores.gsc.upsertRows(project.id, "2026-10", [
      { query: "apple pie near me", page: null, clicks: 40, impressions: 900, ctr: 40 / 900, position: 6.2, source: "demo" },
    ]);
    const started = startGscConnect({ projectId: project.id, origin: "https://seo.example", env: configuredEnv(), now: NOW });
    if (!started.ok) throw new Error("expected a redirect");
    expect(new URL(started.url).searchParams.get("access_type")).toBe("offline");
    expect(new URL(started.url).searchParams.get("prompt")).toBe("select_account consent");
    const state = new URL(started.url).searchParams.get("state") ?? "";
    const seen = new Set<string>();
    const finished = await finishGscCallback({
      env: configuredEnv(),
      origin: "https://seo.example",
      code: "auth-code",
      state,
      error: null,
      now: NOW,
      stores,
      onReady: async ({ accessToken, sites }) => {
        expect(accessToken).toBe("ya29.live");
        expect(sites).toContain(PROPERTY);
        await syncGscProject({
          stores,
          projectId: project.id,
          env: configuredEnv(),
          now: NOW,
          accessToken,
          fetchImpl: async (url, init) => {
            seen.add(String(url));
            expect(new Headers(init?.headers).get("authorization")).toBe("Bearer ya29.live");
            return new Response(JSON.stringify({ rows: [analyticsRow("grass fed beef", `${PROPERTY}cattle`)] }), { status: 200 });
          },
        });
      },
      fetchImpl: async (url) => {
        if (String(url) === "https://oauth2.googleapis.com/token") {
          return new Response(JSON.stringify({ access_token: "ya29.live", expires_in: 3600 }), { status: 200 });
        }
        return new Response(JSON.stringify({ siteEntry: [{ siteUrl: PROPERTY, permissionLevel: "siteOwner" }] }), { status: 200 });
      },
    });
    expect(finished.ok).toBe(true);
    if (!finished.ok) return;
    expect(finished.refreshStored).toBe(false);
    expect(JSON.stringify(finished)).not.toContain("ya29.live");
    expect(await stores.gsc.getConnection(project.id)).toBeNull();
    expect(seen.size).toBeGreaterThan(0);
    const rows = await stores.gsc.listProject(project.id);
    expect(rows.map((row) => row.query)).toEqual(["grass fed beef", "grass fed beef"]);
    expect(rows.every((row) => row.source === "live")).toBe(true);
    expect(rows.some((row) => row.query === "apple pie near me")).toBe(false);
  });

  it("still lists properties when saving the refresh token throws", async () => {
    const stores = createMemoryStores();
    const project = await stores.projects.create({
      name: "Riverbend Cattle Company",
      primaryDomain: "riverbendcattlecompany.com",
      competitorDomains: [],
      monthlyApiBudgetUsd: 10,
    });
    stores.gsc.saveConnection = async () => {
      throw new Error(`db failed ${REFRESH} ya29.access`);
    };
    const started = startGscConnect({ projectId: project.id, origin: "https://seo.example", env: configuredEnv(), now: NOW });
    if (!started.ok) throw new Error("expected a redirect");
    const state = new URL(started.url).searchParams.get("state") ?? "";
    const logs: string[] = [];
    const finished = await finishGscCallback({
      env: configuredEnv(),
      origin: "https://seo.example",
      code: "auth-code",
      state,
      error: null,
      now: NOW,
      stores,
      log: (event) => logs.push(JSON.stringify(event)),
      fetchImpl: async (url) => {
        if (String(url) === "https://oauth2.googleapis.com/token") {
          return new Response(JSON.stringify({ access_token: "ya29.access", refresh_token: REFRESH }), { status: 200 });
        }
        return new Response(JSON.stringify({ siteEntry: [{ siteUrl: PROPERTY, permissionLevel: "siteOwner" }] }), { status: 200 });
      },
    });
    expect(finished.ok).toBe(true);
    if (!finished.ok) return;
    expect(finished.refreshStored).toBe(false);
    expect(readGscChoices(finished.cookie, SECRET, project.id, NOW)?.sites).toEqual([PROPERTY]);
    const logged = logs.join("\n");
    expect(logged).toContain("save_failed");
    expect(logged).not.toContain(REFRESH);
    expect(logged).not.toContain("ya29.access");
  });

  it("returns the callback before Search Analytics and ignores a replayed code when a connection exists", async () => {
    const stores = createMemoryStores();
    const project = await stores.projects.create({
      name: "Riverbend Cattle Company",
      primaryDomain: "riverbendcattlecompany.com",
      competitorDomains: [],
      monthlyApiBudgetUsd: 10,
      gscProperty: PROPERTY,
    });
    const env = configuredEnv();
    const { persistGscRefreshToken } = await import("@/lib/gsc/token");
    expect(await persistGscRefreshToken(stores, env, project.id, REFRESH, NOW)).toEqual({ ok: true });
    const started = startGscConnect({ projectId: project.id, origin: "https://seo.example", env, now: NOW });
    if (!started.ok) throw new Error("expected a redirect");
    const state = new URL(started.url).searchParams.get("state") ?? "";
    const calls: string[] = [];
    const finished = await finishGscCallback({
      env,
      origin: "https://seo.example",
      code: "auth-code",
      state,
      error: null,
      now: NOW,
      stores,
      fetchImpl: async (url) => {
        const target = String(url);
        calls.push(target);
        expect(target).not.toContain("searchAnalytics");
        if (target === "https://oauth2.googleapis.com/token") {
          return new Response(JSON.stringify({ access_token: "ya29.live", refresh_token: REFRESH }), { status: 200 });
        }
        return new Response(JSON.stringify({ siteEntry: [{ siteUrl: PROPERTY, permissionLevel: "siteOwner" }] }), { status: 200 });
      },
    });
    expect(finished.ok).toBe(true);
    if (!finished.ok) return;
    expect(finished.syncQueued).toBe(true);
    expect(finished.replay).toBe(false);
    expect((await stores.gsc.getConnection(project.id))?.lastSyncStatus).toBeNull();
    expect(calls).toEqual(["https://oauth2.googleapis.com/token", "https://www.googleapis.com/webmasters/v3/sites"]);

    const replay = await finishGscCallback({
      env,
      origin: "https://seo.example",
      code: "used-code",
      state,
      error: null,
      now: NOW,
      stores,
      fetchImpl: async () => new Response(JSON.stringify({ error: "invalid_grant" }), { status: 400 }),
    });
    expect(replay).toMatchObject({ ok: true, replay: true, projectId: project.id });
    expect(visibleGscCallbackMessage("token", "invalid_grant", true)).toBeNull();
    expect(visibleGscCallbackMessage("token", "invalid_grant", false)).toContain("invalid_grant");

    const view = await loadGscQuickWins(stores, project, env);
    expect(view.status).toBe("loading");
    const html = text(
      markup(
        createElement(QuickWinsPanel, {
          projectId: project.id,
          gscProperty: PROPERTY,
          gscPeriod: view.period,
          gscRows: view.rows,
          oauth: gscOauthView(env),
          sync: {
            live: true,
            status: view.status,
            message: view.message,
            canRefresh: view.canRefresh,
            hasSnapshot: view.hasSnapshot,
          },
        }),
      ),
    );
    expect(html).toContain("Loading Search Console data");
    expect(html).not.toContain("invalid_grant");
  });

  it("fetches one page of query and page rows per window and skips a sync that is already running", async () => {
    const stores = createMemoryStores();
    const project = await stores.projects.create({
      name: "Riverbend Cattle Company",
      primaryDomain: "riverbendcattlecompany.com",
      competitorDomains: [],
      monthlyApiBudgetUsd: 10,
      gscProperty: PROPERTY,
    });
    const env = configuredEnv();
    const { persistGscRefreshToken } = await import("@/lib/gsc/token");
    expect(await persistGscRefreshToken(stores, env, project.id, REFRESH, NOW)).toEqual({ ok: true });
    await stores.gsc.upsertRows(project.id, "2026-10", [
      { query: "apple pie near me", page: null, clicks: 40, impressions: 900, ctr: 40 / 900, position: 6.2, source: "demo" },
    ]);
    const bodies: Array<{ rowLimit?: number; startRow?: number }> = [];
    let analyticsCalls = 0;
    const first = await handleGscSync({
      stores,
      projectId: project.id,
      env,
      now: NOW,
      fetchImpl: async (url, init) => {
        if (String(url) === "https://oauth2.googleapis.com/token") {
          return new Response(JSON.stringify({ access_token: "ya29.live" }), { status: 200 });
        }
        analyticsCalls += 1;
        const parsed = JSON.parse(String(init?.body)) as { rowLimit?: number; startRow?: number; dimensions?: string[] };
        bodies.push(parsed);
        expect(parsed.dimensions).toEqual(["query", "page"]);
        const rows = [
          { keys: ["grass fed beef", `${PROPERTY}beef`], clicks: 4, impressions: 80, ctr: 0.05, position: 6 },
          { keys: ["cattle company", `${PROPERTY}about`], clicks: 2, impressions: 40, ctr: 0.05, position: 9 },
        ];
        return new Response(JSON.stringify({ rows }), { status: 200 });
      },
    });
    expect(first).toMatchObject({ status: 200, body: { ok: true, status: "ok" } });
    expect(analyticsCalls).toBe(2);
    expect(bodies.every((body) => body.rowLimit === SEARCH_ANALYTICS_ROW_LIMIT && body.startRow === 0)).toBe(true);
    expect((await stores.gsc.listProject(project.id)).some((row) => row.query === "apple pie near me")).toBe(false);
    await stores.gsc.saveSync(project.id, "loading", null, new Date(NOW.getTime() + 500));
    const again = await handleGscSync({
      stores,
      projectId: project.id,
      env,
      now: new Date(NOW.getTime() + 1000),
      fetchImpl: async () => {
        throw new Error("must not start a second sync");
      },
    });
    expect(again).toEqual({ status: 202, body: { ok: true, status: "loading" } });
  });

  it("shows the loaded period in the subtitle after a sync is still marked loading", async () => {
    const stores = createMemoryStores();
    const project = await stores.projects.create({
      name: "Riverbend Cattle Company",
      primaryDomain: "riverbendcattlecompany.com",
      competitorDomains: [],
      monthlyApiBudgetUsd: 10,
      gscProperty: PROPERTY,
    });
    await stores.gsc.saveConnection(project.id, "ciphertext", NOW);
    await stores.gsc.saveSync(project.id, "loading", null, NOW);
    await stores.gsc.upsertRows(project.id, "2026-10", [
      { query: "riverbend ranch beef", page: `${PROPERTY}beef`, clicks: 59, impressions: 2909, ctr: 59 / 2909, position: 4.1, source: "live" },
    ]);
    await stores.gsc.upsertRows(project.id, "2026-11-06", [
      { query: "riverbend ranch beef", page: `${PROPERTY}beef`, clicks: 20, impressions: 800, ctr: 0.025, position: 6, source: "live" },
    ]);
    const view = await loadGscQuickWins(stores, project, configuredEnv());
    expect(view.period).toBe("2026-11-06");
    expect(view.status).toBe("ok");
    expect(view.rows[0]?.query).toBe("riverbend ranch beef");

    const month = text(
      markup(
        createElement(QuickWinsPanel, {
          projectId: project.id,
          gscProperty: PROPERTY,
          gscPeriod: "2026-10",
          gscRows: view.rows,
          oauth: gscOauthView(configuredEnv()),
          sync: { live: true, status: "loading", message: null, canRefresh: true, hasSnapshot: true },
        }),
      ),
    );
    expect(month).toContain("Search Console · October 2026 ·");
    expect(month).not.toContain("Search Console · loading ·");

    const recent = text(
      markup(
        createElement(QuickWinsPanel, {
          projectId: project.id,
          gscProperty: PROPERTY,
          gscPeriod: "2026-11-06",
          gscRows: view.rows,
          oauth: gscOauthView(configuredEnv()),
          sync: { live: true, status: "loading", message: null, canRefresh: true, hasSnapshot: true },
        }),
      ),
    );
    expect(recent).toContain("Search Console · 28 days ending Nov 6, 2026 ·");
    expect(recent).not.toContain("Search Console · loading ·");
  });

  it("shows the matching property and stored rows on the first render after the OAuth callback", async () => {
    const stores = createMemoryStores();
    const project = await stores.projects.create({
      name: "Riverbend Cattle Company",
      primaryDomain: "riverbendcattlecompany.com",
      competitorDomains: [],
      monthlyApiBudgetUsd: 10,
      gscProperty: PROPERTY,
    });
    const env = configuredEnv();
    const started = startGscConnect({ projectId: project.id, origin: "https://seo.example", env, now: NOW });
    if (!started.ok) throw new Error("expected a redirect");
    const state = new URL(started.url).searchParams.get("state") ?? "";
    const callbackCalls: string[] = [];
    const finished = await finishGscCallback({
      env,
      origin: "https://seo.example",
      code: "auth-code",
      state,
      error: null,
      now: NOW,
      stores,
      fetchImpl: async (url) => {
        const target = String(url);
        callbackCalls.push(target);
        if (target === "https://oauth2.googleapis.com/token") {
          return new Response(JSON.stringify({ access_token: "ya29.access", refresh_token: REFRESH }), { status: 200 });
        }
        return new Response(
          JSON.stringify({
            siteEntry: [
              { siteUrl: PROPERTY, permissionLevel: "siteOwner" },
              { siteUrl: "sc-domain:unrelated.example", permissionLevel: "siteOwner" },
            ],
          }),
          { status: 200 },
        );
      },
    });
    expect(finished.ok).toBe(true);
    if (!finished.ok) return;
    expect(callbackCalls.some((target) => target.includes("searchAnalytics"))).toBe(false);
    expect((await stores.gsc.getConnection(project.id))?.lastSyncStatus).toBeNull();
    const choices = readGscChoices(finished.cookie, SECRET, project.id, NOW);
    expect(choices?.sites).toEqual([PROPERTY, "sc-domain:unrelated.example"]);

    const picker = markup(
      createElement(GscPropertyForm, {
        projectId: project.id,
        domain: project.primaryDomain,
        sites: choices?.sites ?? [],
      }),
    );
    expect(picker).toContain(PROPERTY);
    expect(picker).toContain("Show all properties");
    expect(picker).toContain('checked=""');
    expect(picker).toContain("Nothing is saved until you do.");
    expect(picker).not.toContain("unrelated.example");

    const landingCalls: string[] = [];
    const view = await loadReadyGscQuickWins(stores, project, env, async (url) => {
      const target = String(url);
      landingCalls.push(target);
      if (target === "https://oauth2.googleapis.com/token") {
        return new Response(JSON.stringify({ access_token: "ya29.live" }), { status: 200 });
      }
      return new Response(JSON.stringify({ rows: [analyticsRow("grass fed beef", `${PROPERTY}beef`)] }), { status: 200 });
    });
    expect(landingCalls.some((target) => target.includes("searchAnalytics"))).toBe(true);
    expect(view.rows.map((item) => item.query)).toContain("grass fed beef");
    expect(view.status).toBe("ok");
    const panel = text(
      markup(
        createElement(QuickWinsPanel, {
          projectId: project.id,
          gscProperty: PROPERTY,
          gscPeriod: view.period,
          gscRows: view.rows,
          oauth: gscOauthView(env),
          sync: {
            live: view.live,
            status: view.status,
            message: view.message,
            canRefresh: view.canRefresh,
            hasSnapshot: view.hasSnapshot,
          },
        }),
      ),
    );
    expect(panel).toContain("grass fed beef");
    expect(panel).toContain("Est. extra clicks");
    expect(panel).toContain("Clicks");
    expect(panel).toContain("Impressions");
    expect(panel).not.toContain("Loading Search Console data");
  });
});
