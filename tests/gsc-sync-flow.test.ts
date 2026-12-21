import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { QuickWinsPanel } from "@/components/keyword-research";
import { assignGscProperty } from "@/lib/gsc/assign";
import { loadReadyGscQuickWins } from "@/lib/gsc/landing";
import { rankGscProperties } from "@/lib/gsc/match";
import { finishGscCallback, gscOauthView, readGscChoices, startGscConnect } from "@/lib/gsc/oauth";
import { GSC_STALE_SYNC_MESSAGE, loadGscQuickWins } from "@/lib/gsc/present";
import { GSC_SYNC_LOCK_MS, handleGscSync } from "@/lib/gsc/sync";
import { createMemoryStores } from "@/lib/store/memory";

const SECRET = "client-secret";
const KEY = "gsc-token-encryption-key-32-characters";
const REFRESH = "1//refresh-token-which-must-stay-secret";
const NOW = new Date("2026-11-09T15:00:00.000Z");
const DOMAIN = "riverbendcattlecompany.com";
const PROPERTY = "sc-domain:riverbendcattlecompany.com";

function configuredEnv() {
  return { GOOGLE_CLIENT_ID: "client-id", GOOGLE_CLIENT_SECRET: SECRET, GSC_TOKEN_ENCRYPTION_KEY: KEY, GSC_MODE: "live" };
}

function markup(node: ReactNode) {
  return renderToStaticMarkup(node);
}

function text(html: string) {
  return html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
}

function analytics(query: string) {
  return { keys: [query, `https://${DOMAIN}/beef`], clicks: 8, impressions: 240, ctr: 8 / 240, position: 9.5 };
}

describe("Search Console connect through first render", () => {
  it("connects, picks the domain property, saves, and shows rows without Refresh", async () => {
    const stores = createMemoryStores();
    const project = await stores.projects.create({
      name: "Riverbend Cattle Company",
      primaryDomain: DOMAIN,
      competitorDomains: [],
      monthlyApiBudgetUsd: 10,
    });
    const env = configuredEnv();
    const started = startGscConnect({ projectId: project.id, origin: "https://seo.example", env, now: NOW });
    if (!started.ok) throw new Error("expected a redirect");
    const state = new URL(started.url).searchParams.get("state") ?? "";
    const finished = await finishGscCallback({
      env,
      origin: "https://seo.example",
      code: "auth-code",
      state,
      error: null,
      now: NOW,
      stores,
      fetchImpl: async (url) => {
        if (String(url) === "https://oauth2.googleapis.com/token") {
          return new Response(JSON.stringify({ access_token: "ya29.access", refresh_token: REFRESH }), { status: 200 });
        }
        return new Response(
          JSON.stringify({
            siteEntry: [
              { siteUrl: "https://www.riverbendcattlecompany.com/", permissionLevel: "siteOwner" },
              { siteUrl: "http://riverbendcattlecompany.com/", permissionLevel: "siteOwner" },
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
    const choices = readGscChoices(finished.cookie, SECRET, project.id, NOW);
    const ranked = rankGscProperties(DOMAIN, choices?.sites ?? [], { projectName: project.name });
    expect(ranked.preselect).toBe(PROPERTY);
    expect(ranked.other).toEqual(["sc-domain:unrelated.example"]);
    expect(await assignGscProperty(stores, { projectId: project.id, property: ranked.preselect ?? "", allowed: choices?.sites })).toEqual({
      error: null,
    });
    const saved = await handleGscSync({
      stores,
      projectId: project.id,
      env,
      now: NOW,
      force: true,
      fetchImpl: async (url) => {
        if (String(url) === "https://oauth2.googleapis.com/token") return new Response(JSON.stringify({ access_token: "ya29.live" }), { status: 200 });
        return new Response(JSON.stringify({ rows: [analytics("grass fed beef")] }), { status: 200 });
      },
    });
    expect(saved).toMatchObject({ status: 200, body: { ok: true, status: "ok" } });
    expect((await stores.gsc.getConnection(project.id))?.lastSyncStatus).toBe("ok");
    const loaded = await stores.projects.get(project.id);
    const view = await loadReadyGscQuickWins(stores, loaded ?? project, env, async () => {
      throw new Error("rows are already stored");
    });
    expect(view.status).toBe("ok");
    expect(view.rows.map((row) => row.query)).toContain("grass fed beef");
    const html = markup(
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
    );
    const body = text(html);
    expect(body).toContain("grass fed beef");
    expect(body).toContain("Est. extra clicks");
    expect(body).not.toContain("Loading Search Console data");
    expect(html).not.toContain("http-equiv");
  });

  it("keeps an in-flight sync locked and does not emit a document refresh", async () => {
    const stores = createMemoryStores();
    const project = await stores.projects.create({
      name: "Riverbend Cattle Company",
      primaryDomain: DOMAIN,
      competitorDomains: [],
      monthlyApiBudgetUsd: 10,
      gscProperty: PROPERTY,
    });
    const env = configuredEnv();
    const { persistGscRefreshToken } = await import("@/lib/gsc/token");
    expect(await persistGscRefreshToken(stores, env, project.id, REFRESH, NOW)).toEqual({ ok: true });
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let analyticsHits = 0;
    const running = handleGscSync({
      stores,
      projectId: project.id,
      env,
      now: NOW,
      fetchImpl: async (url) => {
        if (String(url) === "https://oauth2.googleapis.com/token") return new Response(JSON.stringify({ access_token: "ya29.live" }), { status: 200 });
        analyticsHits += 1;
        await gate;
        return new Response(JSON.stringify({ rows: [analytics("grass fed beef")] }), { status: 200 });
      },
    });
    await viWait(() => analyticsHits > 0);
    expect((await stores.gsc.getConnection(project.id))?.lastSyncStatus).toBe("loading");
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
    const during = await loadReadyGscQuickWins(stores, project, env, async () => {
      throw new Error("landing must not sync while loading");
    }, NOW);
    expect(during.status).toBe("loading");
    const html = markup(
      createElement(QuickWinsPanel, {
        projectId: project.id,
        gscProperty: PROPERTY,
        gscPeriod: null,
        gscRows: [],
        sync: { live: true, status: "loading", message: null, canRefresh: true, hasSnapshot: false },
      }),
    );
    expect(html).toContain("Loading Search Console data");
    expect(html).not.toContain("http-equiv");
    expect(html).not.toContain("refresh");
    release();
    const finished = await running;
    expect(finished).toMatchObject({ status: 200, body: { ok: true, status: "ok" } });
    expect((await stores.gsc.getConnection(project.id))?.lastSyncStatus).toBe("ok");
    expect((await stores.gsc.listProject(project.id)).some((row) => row.query === "grass fed beef")).toBe(true);
  });

  it("does not leave status loading when the sync cannot fetch", async () => {
    const stores = createMemoryStores();
    const project = await stores.projects.create({
      name: "Riverbend Cattle Company",
      primaryDomain: DOMAIN,
      competitorDomains: [],
      monthlyApiBudgetUsd: 10,
    });
    const env = configuredEnv();
    const { persistGscRefreshToken } = await import("@/lib/gsc/token");
    expect(await persistGscRefreshToken(stores, env, project.id, REFRESH, NOW)).toEqual({ ok: true });
    const missingProperty = await handleGscSync({ stores, projectId: project.id, env, now: NOW, fetchImpl: async () => new Response("nope", { status: 500 }) });
    expect(missingProperty.body.status).toBe("error");
    expect((await stores.gsc.getConnection(project.id))?.lastSyncStatus).not.toBe("loading");
    expect((await stores.gsc.getConnection(project.id))?.lastSyncStatus).toBe("error");

    await stores.projects.update(project.id, {
      name: project.name,
      primaryDomain: project.primaryDomain,
      competitorDomains: [],
      monthlyApiBudgetUsd: 10,
      gscProperty: PROPERTY,
    });
    stores.gsc.replaceRows = async () => {
      throw new Error("db write failed");
    };
    const thrown = await handleGscSync({
      stores,
      projectId: project.id,
      env,
      now: NOW,
      force: true,
      fetchImpl: async (url) => {
        if (String(url) === "https://oauth2.googleapis.com/token") return new Response(JSON.stringify({ access_token: "ya29.live" }), { status: 200 });
        return new Response(JSON.stringify({ rows: [analytics("grass fed beef")] }), { status: 200 });
      },
    });
    expect(thrown.body.status).toBe("error");
    expect((await stores.gsc.getConnection(project.id))?.lastSyncStatus).toBe("error");
  });

  it("treats a loading row older than the lock as stale and does not sync it", async () => {
    const stores = createMemoryStores();
    const project = await stores.projects.create({
      name: "Riverbend Cattle Company",
      primaryDomain: DOMAIN,
      competitorDomains: [],
      monthlyApiBudgetUsd: 10,
      gscProperty: PROPERTY,
    });
    const env = configuredEnv();
    const { persistGscRefreshToken } = await import("@/lib/gsc/token");
    expect(await persistGscRefreshToken(stores, env, project.id, REFRESH, NOW)).toEqual({ ok: true });
    const staleAt = new Date(NOW.getTime() - GSC_SYNC_LOCK_MS - 1);
    await stores.gsc.saveSync(project.id, "loading", null, staleAt);
    const view = await loadGscQuickWins(stores, project, env, NOW);
    expect(view.status).toBe("error");
    expect(view.message).toBe(GSC_STALE_SYNC_MESSAGE);
    const ready = await loadReadyGscQuickWins(
      stores,
      project,
      env,
      async () => {
        throw new Error("stale loading must not start a sync");
      },
      NOW,
    );
    expect(ready.status).toBe("error");
    const html = text(
      markup(
        createElement(QuickWinsPanel, {
          projectId: project.id,
          gscProperty: PROPERTY,
          gscPeriod: null,
          gscRows: [],
          sync: { live: true, status: ready.status, message: ready.message, canRefresh: true, hasSnapshot: false },
        }),
      ),
    );
    expect(html).toContain("Refresh Search Console");
    expect(html).toContain("did not finish");
    expect(html).not.toContain("Loading Search Console data");
  });
});

async function viWait(ready: () => boolean) {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    if (ready()) return;
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  throw new Error("timed out waiting");
}
