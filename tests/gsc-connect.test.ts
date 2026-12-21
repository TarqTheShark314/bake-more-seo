import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { GscConnectPrompt, GscPropertyForm, OverviewGscSection } from "@/components/gsc-connect";
import { QuickWinsPanel } from "@/components/keyword-research";
import { assignGscProperty } from "@/lib/gsc/assign";
import {
  finishGscCallback,
  gscOauthView,
  gscSiteUrls,
  readGscChoices,
  readGscState,
  startGscConnect,
} from "@/lib/gsc/oauth";
import { createMemoryStores } from "@/lib/store/memory";
import { readFileSync } from "node:fs";

const PROJECT = "00000000-0000-4000-8000-000000000001";
const SECRET = "client-secret";
const NOW = new Date("2026-11-04T00:00:00.000Z");

function markup(node: ReactNode) {
  return renderToStaticMarkup(node);
}

function text(html: string) {
  return html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
}

function configuredEnv(extra: Record<string, string> = {}) {
  return { GOOGLE_CLIENT_ID: "client-id", GOOGLE_CLIENT_SECRET: SECRET, GSC_TOKEN_ENCRYPTION_KEY: "a".repeat(32), ...extra };
}

describe("Search Console connect", () => {
  it("shows setup steps when the Google client id or secret is missing", () => {
    const missing = gscOauthView({});
    expect(missing.ready).toBe(false);
    expect(missing.missing).toEqual(["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "GSC_TOKEN_ENCRYPTION_KEY"]);
    const one = gscOauthView({ GOOGLE_CLIENT_ID: "client-id", GOOGLE_CLIENT_SECRET: "  " });
    expect(one.missing).toEqual(["GOOGLE_CLIENT_SECRET", "GSC_TOKEN_ENCRYPTION_KEY"]);
    const ready = gscOauthView(configuredEnv());
    expect(ready.ready).toBe(true);
    expect(JSON.stringify(ready)).not.toContain(SECRET);

    const started = startGscConnect({ projectId: PROJECT, origin: "https://seo.example", env: {}, now: NOW });
    expect(started).toEqual({
      ok: false,
      reason: "setup",
      missing: ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "GSC_TOKEN_ENCRYPTION_KEY"],
    });

    const html = markup(createElement(GscConnectPrompt, { projectId: PROJECT, oauth: missing }));
    const body = text(html);
    expect(body).toContain("Connect Search Console");
    expect(body).toContain("GOOGLE_CLIENT_ID");
    expect(body).toContain("GOOGLE_CLIENT_SECRET");
    expect(body).toContain("/api/gsc/callback");
    expect(html).toContain(`/projects/${PROJECT}/edit`);
    expect(html).not.toContain("/api/gsc/connect");
    expect(body).toContain("Enter a Search Console property");
  });

  it("starts Google sign-in without putting the client secret in the URL", () => {
    const started = startGscConnect({
      projectId: PROJECT,
      origin: "https://seo.example",
      env: configuredEnv({ GOOGLE_OAUTH_REDIRECT_URI: "https://seo.example/custom-callback" }),
      now: NOW,
    });
    expect(started.ok).toBe(true);
    if (!started.ok) return;
    const url = new URL(started.url);
    expect(url.origin + url.pathname).toBe("https://accounts.google.com/o/oauth2/v2/auth");
    expect(url.searchParams.get("client_id")).toBe("client-id");
    expect(url.searchParams.get("redirect_uri")).toBe("https://seo.example/custom-callback");
    expect(url.searchParams.get("response_type")).toBe("code");
    expect(url.searchParams.get("scope")).toBe("https://www.googleapis.com/auth/webmasters.readonly");
    expect(url.searchParams.get("access_type")).toBe("offline");
    expect(url.searchParams.get("prompt")).toContain("consent");
    expect(url.searchParams.get("client_secret")).toBeNull();
    expect(started.url).not.toContain(SECRET);
    const state = url.searchParams.get("state") ?? "";
    expect(readGscState(state, SECRET, new Date("2026-11-04T00:05:00.000Z"))?.projectId).toBe(PROJECT);
    expect(readGscState(state, SECRET, new Date("2026-11-04T00:11:00.000Z"))).toBeNull();
    expect(readGscState(`${state}x`, SECRET, NOW)).toBeNull();

    const html = markup(createElement(GscConnectPrompt, { projectId: PROJECT, oauth: gscOauthView(configuredEnv()) }));
    expect(html).toContain(`/api/gsc/connect?projectId=${PROJECT}`);
    expect(html).toContain("Connect Search Console");
    expect(text(html)).not.toContain("GOOGLE_CLIENT_ID");
    expect(html).toContain(`/projects/${PROJECT}/edit`);
  });

  it("lists properties from Google and refuses a leaked token error", async () => {
    const started = startGscConnect({ projectId: PROJECT, origin: "https://seo.example", env: configuredEnv(), now: NOW });
    if (!started.ok) throw new Error("expected a redirect");
    const state = new URL(started.url).searchParams.get("state") ?? "";
    let calls = 0;
    const denied = await finishGscCallback({
      env: configuredEnv(),
      origin: "https://seo.example",
      code: null,
      state,
      error: "access_denied",
      now: NOW,
      fetchImpl: async () => {
        calls += 1;
        return new Response("nope", { status: 500 });
      },
    });
    expect(denied).toEqual({ ok: false, projectId: PROJECT, reason: "denied", googleError: "access_denied" });
    expect(calls).toBe(0);

    const leaked = await finishGscCallback({
      env: configuredEnv(),
      origin: "https://seo.example",
      code: "auth-code",
      state,
      error: null,
      now: NOW,
      fetchImpl: async () => new Response("secret-leak-body", { status: 400 }),
    });
    expect(leaked).toEqual({ ok: false, projectId: PROJECT, reason: "token", googleError: "http_400" });
    expect(JSON.stringify(leaked)).not.toContain("secret-leak");
    expect(JSON.stringify(leaked)).not.toContain(SECRET);

    const finished = await finishGscCallback({
      env: configuredEnv(),
      origin: "https://seo.example",
      code: "auth-code",
      state,
      error: null,
      now: NOW,
      fetchImpl: async (url, init) => {
        const target = String(url);
        if (target === "https://oauth2.googleapis.com/token") {
          expect(String(init?.body)).toContain("client_secret=client-secret");
          expect(String(init?.body)).toContain("code=auth-code");
          return new Response(JSON.stringify({ access_token: "ya29.token", token_type: "Bearer" }), { status: 200 });
        }
        expect(target).toBe("https://www.googleapis.com/webmasters/v3/sites");
        expect(new Headers(init?.headers).get("authorization")).toBe("Bearer ya29.token");
        return new Response(
          JSON.stringify({
            siteEntry: [
              { siteUrl: "sc-domain:Example.com", permissionLevel: "siteOwner" },
              { siteUrl: "not a property", permissionLevel: "siteOwner" },
              { siteUrl: "https://www.example.com/blog/", permissionLevel: "siteFullUser" },
            ],
          }),
          { status: 200 },
        );
      },
    });
    expect(finished.ok).toBe(true);
    if (!finished.ok) return;
    expect(finished.projectId).toBe(PROJECT);
    expect(JSON.stringify(finished)).not.toContain("ya29.token");
    const choices = readGscChoices(finished.cookie, SECRET, PROJECT, NOW);
    expect(choices?.sites).toEqual(["sc-domain:example.com", "https://www.example.com/blog/"]);
    expect(readGscChoices(finished.cookie, SECRET, "00000000-0000-4000-8000-000000000002", NOW)).toBeNull();
    expect(gscSiteUrls({ siteEntry: [] })).toEqual([]);
  });

  it("saves a picked property and leaves the rest of the project alone", async () => {
    const stores = createMemoryStores();
    const project = await stores.projects.create({
      name: "Bake More Pies",
      primaryDomain: "bakemorepies.com",
      competitorDomains: ["rival.example"],
      monthlyApiBudgetUsd: 6,
      seedKeywords: ["seo agency"],
      businessSummary: "Marketing agency selling local SEO and content for client websites.",
    });
    const other = await stores.projects.create({
      name: "Other",
      primaryDomain: "other.example",
      competitorDomains: [],
      monthlyApiBudgetUsd: 6,
      gscProperty: "sc-domain:taken.example",
    });
    const prospects = await stores.projects.insertSystemProject({
      systemKey: "prospects",
      name: "Prospects",
      primaryDomain: "prospects.example",
      competitorDomains: [],
      monthlyApiBudgetUsd: 20,
      crawlPageCap: 1,
      gscProperty: null,
    });
    const saved = await assignGscProperty(stores, {
      projectId: project.id,
      property: "sc-domain:bakemorepies.com",
      allowed: ["sc-domain:bakemorepies.com", "https://bakemorepies.com/"],
    });
    expect(saved).toEqual({ error: null });
    const next = await stores.projects.get(project.id);
    expect(next?.gscProperty).toBe("sc-domain:bakemorepies.com");
    expect(next?.name).toBe("Bake More Pies");
    expect(next?.seedKeywords).toEqual(["seo agency"]);
    expect(next?.businessSummary).toContain("Marketing agency");

    expect(
      await assignGscProperty(stores, { projectId: project.id, property: "sc-domain:other.example", allowed: ["sc-domain:bakemorepies.com"] }),
    ).toEqual({ error: "Pick a property from this Google account." });
    expect(await assignGscProperty(stores, { projectId: prospects.id, property: "sc-domain:prospects.example" })).toEqual({
      error: "The Prospects project cannot be edited.",
    });
    expect(await assignGscProperty(stores, { projectId: other.id, property: "sc-domain:bakemorepies.com" })).toEqual({
      error: "That Search Console property is already on Bake More Pies.",
    });
  });

  it("puts a primary connect action on Overview and Quick wins, and a picker after Google returns", () => {
    const oauth = gscOauthView(configuredEnv());
    const overview = text(markup(createElement(OverviewGscSection, { projectId: PROJECT, gscProperty: null, oauth })));
    expect(overview).toContain("Connect Search Console");
    const connected = markup(createElement(OverviewGscSection, { projectId: PROJECT, gscProperty: "sc-domain:bakemorepies.com", oauth }));
    expect(text(connected)).toContain("sc-domain:bakemorepies.com");
    expect(connected).toContain(`/projects/${PROJECT}/quick-wins`);

    const panel = markup(
      createElement(QuickWinsPanel, {
        projectId: PROJECT,
        gscProperty: null,
        gscPeriod: null,
        gscRows: [],
        oauth,
      }),
    );
    expect(panel).toContain(`/api/gsc/connect?projectId=${PROJECT}`);
    expect(text(panel)).toContain("Connect Search Console");

    const picker = markup(createElement(GscPropertyForm, { projectId: PROJECT, domain: "bakemorepies.com", sites: ["sc-domain:bakemorepies.com"] }));
    const pickerText = text(picker);
    expect(pickerText).toContain("Pick a Search Console property");
    expect(pickerText).toContain("Use this property");
    expect(picker).toContain("sc-domain:bakemorepies.com");
    expect(picker).toContain('type="radio"');

    const sidebar = readFileSync("src/lib/nav/sidebar.ts", "utf8");
    expect(sidebar).toContain('label: "Quick wins"');
    expect(sidebar).toContain('projectSuffix: "/quick-wins"');
    const page = readFileSync("src/app/(workspace)/projects/[projectId]/quick-wins/page.tsx", "utf8");
    expect(page).toContain("GscConnectPrompt");
    expect(page).toContain("loadReadyGscQuickWins");
    expect(page).toContain("domain={project.primaryDomain}");
    expect(page).toContain("notFound()");
    expect(page).toContain("requireUser()");
    const callback = readFileSync("src/app/api/gsc/callback/route.ts", "utf8");
    expect(callback).toContain("requireApiUser");
    expect(callback).toContain("revalidatePath");
    expect(callback).toContain("no-store");
    const keywords = readFileSync("src/app/(workspace)/projects/[projectId]/keywords/page.tsx", "utf8");
    expect(keywords).toContain("loadReadyGscQuickWins");
    const example = readFileSync(".env.example", "utf8");
    expect(example).toContain("GOOGLE_CLIENT_ID");
    expect(example).toContain("GOOGLE_CLIENT_SECRET");
    expect(example).toContain("GSC_TOKEN_ENCRYPTION_KEY");
    expect(example).not.toContain("NEXT_PUBLIC_GOOGLE");
  });
});
