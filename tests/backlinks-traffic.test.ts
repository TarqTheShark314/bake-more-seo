import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { endpointLabel } from "@/lib/cache/ttl";
import { DataForSeoClient } from "@/lib/dataforseo/client";
import { buildMockBacklinks } from "@/lib/dataforseo/backlinks-mock";
import { normalizeBacklinkSummary, normalizeBacklinks, normalizeReferringDomains } from "@/lib/dataforseo/normalize";
import { backlinkListTask, backlinkSummaryTask } from "@/lib/dataforseo/tasks";
import { parseBacklinkTarget } from "@/lib/domains";
import { DEFAULT_MARKET } from "@/lib/markets";
import { clientProjects, ensureProspectsProject } from "@/lib/projects/system";
import { runBacklinkCheck } from "@/lib/research/backlinks";
import { runBulkTraffic } from "@/lib/research/service";
import { resolveTrafficTargets } from "@/lib/research/traffic";
import { createMemoryStores } from "@/lib/store/memory";
import { VendorError } from "@/lib/dataforseo/types";

describe("backlink targets", () => {
  it("accepts a domain or a page and drops www, query, and hash", () => {
    expect(parseBacklinkTarget("https://www.Riverbend.example/")).toEqual({ target: "riverbend.example", kind: "domain" });
    expect(parseBacklinkTarget("https://www.riverbend.example/order/?ref=1#top")).toEqual({
      target: "https://riverbend.example/order",
      kind: "page",
    });
    expect(parseBacklinkTarget("http://riverbend.example/Menu")).toEqual({ target: "http://riverbend.example/menu", kind: "page" });
    expect(() => parseBacklinkTarget("not a domain")).toThrow(/domain/);
    expect(() => parseBacklinkTarget("ftp://riverbend.example/menu")).toThrow(/http/);
  });
});

describe("backlink fixtures", () => {
  it("pins Riverbend summary, referring domains, and one nofollow link", () => {
    const summaryTask = backlinkSummaryTask({ target: "riverbend.example", kind: "domain" });
    const summary = normalizeBacklinkSummary(buildMockBacklinks("backlinks.summary", summaryTask));
    expect(summary.rows[0]).toMatchObject({
      target: "riverbend.example",
      rank: 46,
      backlinks: 1864,
      referringDomains: 248,
      referringMainDomains: 211,
      brokenBacklinks: 17,
      backlinksSpamScore: 9,
      targetSpamScore: 4,
    });
    const referring = normalizeReferringDomains(buildMockBacklinks("backlinks.referring_domains", { ...summaryTask, limit: 25, order_by: ["rank,desc"] }));
    expect(referring.rows[0]).toMatchObject({ domain: "foodandwine.example", rank: 71, backlinks: 42 });
    expect(referring.meta.totalCount).toBe(248);
    const links = normalizeBacklinks(buildMockBacklinks("backlinks.backlinks", backlinkListTask({ target: "riverbend.example", kind: "domain", limit: 25 })));
    expect(links.rows).toHaveLength(5);
    expect(links.rows.find((row) => row.domainFrom === "travelmidwest.example")).toMatchObject({ dofollow: false, anchor: "riverbend.example" });
    expect(backlinkListTask({ target: "https://riverbend.example/order", kind: "page", limit: 25 })).toMatchObject({
      include_subdomains: false,
      mode: "one_per_domain",
      rank_scale: "one_hundred",
      limit: 25,
    });
  });

  it("does not invent a cost for a vendor error", () => {
    expect(() => normalizeBacklinkSummary({ status_code: 40000, status_message: "Payment required." })).toThrow(VendorError);
  });
});

describe("backlink client", () => {
  it("does not call the network in mock mode", async () => {
    const fetchImpl = vi.fn();
    const client = new DataForSeoClient({ config: { mode: "mock", reason: "explicit" }, fetchImpl });
    const raw = await client.backlinks("backlinks.summary", backlinkSummaryTask({ target: "riverbend.example", kind: "domain" }));
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(normalizeBacklinkSummary(raw).rows[0]?.rank).toBe(46);
  });

  it("posts one live summary task and keeps the password out of the URL", async () => {
    const fetchImpl = vi.fn(async () =>
      new Response(
        JSON.stringify({
          status_code: 20000,
          status_message: "Ok.",
          cost: 0.024,
          tasks: [{ status_code: 20000, status_message: "Ok.", cost: 0.024, result: [{ target: "riverbend.example", rank: 46, backlinks: 10 }] }],
        }),
        { status: 200 },
      ),
    );
    const client = new DataForSeoClient({
      config: { mode: "live" },
      login: "agency-login",
      password: "super-secret-password",
      fetchImpl,
    });
    await client.backlinks("backlinks.referring_domains", { target: "riverbend.example", limit: 25 });
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.dataforseo.com/v3/backlinks/referring_domains/live");
    expect(url).not.toContain("super-secret-password");
    expect(JSON.parse(String(init.body))).toEqual([{ target: "riverbend.example", limit: 25 }]);
  });
});

describe("backlink and traffic runs", () => {
  it("caches a Riverbend check and blocks the next check when the budget is too small", async () => {
    const stores = createMemoryStores();
    const project = await stores.projects.create({
      name: "Riverbend (demo)",
      primaryDomain: "riverbend.example",
      competitorDomains: ["homeschoolhive.example"],
      monthlyApiBudgetUsd: 5,
    });
    const client = new DataForSeoClient({ config: { mode: "mock", reason: "explicit" } });
    const now = new Date("2026-11-04T00:00:00.000Z");
    const first = await runBacklinkCheck(
      { stores, client, budgetSource: "mock", now },
      { projectId: project.id, target: "riverbend.example", kind: "domain", limit: 25, refresh: false },
    );
    expect(first.summary.cacheHit).toBe(false);
    expect(first.summary.dataSource).toBe("mock");
    expect(first.referring.rows[0]?.domain).toBe("foodandwine.example");
    const second = await runBacklinkCheck(
      { stores, client, budgetSource: "mock", now: new Date(now.getTime() + 1000) },
      { projectId: project.id, target: "riverbend.example", kind: "domain", limit: 25, refresh: false },
    );
    expect(second.summary.cacheHit).toBe(true);
    expect(second.links.costUsd).toBe(0);

    const tight = await stores.projects.create({
      name: "Tight",
      primaryDomain: "tight.example",
      competitorDomains: [],
      monthlyApiBudgetUsd: 0.01,
    });
    const fetchImpl = vi.fn();
    const live = new DataForSeoClient({ config: { mode: "live" }, login: "a", password: "b", fetchImpl });
    const blocked = await runBacklinkCheck(
      { stores, client: live, budgetSource: "live", now },
      { projectId: tight.id, target: "tight.example", kind: "domain", limit: 25, refresh: false },
    );
    expect(blocked.summary.budgetBlocked).toBe(true);
    expect(blocked.referring.budgetBlocked).toBe(true);
    expect(blocked.links.budgetBlocked).toBe(true);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("estimates a typed prospect domain and a project set without the placeholder host", async () => {
    expect(
      resolveTrafficTargets({
        mode: "prospect",
        primaryDomain: "prospects.example",
        competitorDomains: [],
        includeCompetitors: false,
        extraDomains: ["www.Example.com"],
      }),
    ).toEqual(["example.com"]);
    expect(() =>
      resolveTrafficTargets({
        mode: "prospect",
        primaryDomain: "prospects.example",
        competitorDomains: [],
        includeCompetitors: false,
        extraDomains: [],
      }),
    ).toThrow(/domain/);
    expect(() =>
      resolveTrafficTargets({
        mode: "project",
        primaryDomain: "riverbend.example",
        competitorDomains: [],
        includeCompetitors: false,
        extraDomains: ["prospects.example"],
      }),
    ).toThrow(/Prospects/);

    const stores = createMemoryStores();
    const prospects = await ensureProspectsProject(stores);
    const client = new DataForSeoClient({ config: { mode: "mock", reason: "explicit" } });
    const targets = resolveTrafficTargets({
      mode: "prospect",
      primaryDomain: prospects.primaryDomain,
      competitorDomains: prospects.competitorDomains,
      includeCompetitors: false,
      extraDomains: ["typed.example", "rival.example"],
    });
    const outcome = await runBulkTraffic(
      { stores, client, budgetSource: "mock", now: new Date("2026-11-04T00:00:00.000Z") },
      { projectId: prospects.id, targets, market: DEFAULT_MARKET, refresh: false },
    );
    expect(outcome.rows.map((row) => row.target).sort()).toEqual(["rival.example", "typed.example"]);
    expect(outcome.rows.every((row) => row.target !== "prospects.example")).toBe(true);
    expect(clientProjects(await stores.projects.list()).some((project) => project.systemKey !== null)).toBe(false);
  });
});

describe("research navigation", () => {
  it("points Research at Traffic and Backlinks and the workspace at Prospects", () => {
    const shell = readFileSync("src/components/shell.tsx", "utf8");
    const sidebar = readFileSync("src/lib/nav/sidebar.ts", "utf8");
    const redirect = readFileSync("next.config.ts", "utf8");
    expect(sidebar).toContain('label: "Traffic"');
    expect(sidebar).toContain('projectSuffix: "/traffic"');
    expect(sidebar).toContain('label: "Backlinks"');
    expect(sidebar).toContain('projectSuffix: "/backlinks"');
    expect(sidebar).not.toContain("Search Console");
    expect(shell).toContain("visibleSidebarSections");
    expect(shell).not.toContain('label: "Domain overview"');
    expect(sidebar).toContain('label: "Prospects"');
    expect(sidebar).toContain('href: "/prospects"');
    expect(sidebar).not.toContain('label: "Domain overview"');
    expect(redirect).toContain('source: "/domain-overview"');
    expect(redirect).toContain('destination: "/prospects"');
    expect(endpointLabel("backlinks.summary")).toBe("Backlink summary");
    expect(endpointLabel("backlinks.referring_domains")).toBe("Referring domains");
    expect(endpointLabel("backlinks.backlinks")).toBe("Linking pages");
  });
});
