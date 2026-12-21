import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { AlertsPanel } from "@/components/alerts-panel";
import { DELIVERY_DISABLED, deliveryRequests, dispatchDelivery } from "@/lib/alerts/delivery";
import { evaluateClientAlerts } from "@/lib/alerts/evaluate";
import { cacheKey } from "@/lib/cache/key";
import { runAlertSchedule } from "@/lib/schedule/alerts";
import { createMemoryStores } from "@/lib/store/memory";
import type { Notification, Stores } from "@/lib/store/types";

vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: () => undefined, refresh: () => undefined }) }));

const FEATURES = { aio: false, snippet: false, localPack: false, paa: false, aioCitedUrl: null };

async function client(stores: Stores, domain: string) {
  return stores.projects.create({
    name: domain,
    primaryDomain: domain,
    competitorDomains: ["rivalranch.com"],
    monthlyApiBudgetUsd: 6,
    seedKeywords: ["ford dealer"],
    businessSummary: "Sells new and used vehicles to local households.",
  });
}

async function ranks(stores: Stores, projectId: string, domain: string, from: number, to: number) {
  const earlier = await stores.ranks.createCheck({ projectId, mode: "mock", startedAt: new Date("2026-10-01T00:00:00.000Z") });
  const later = await stores.ranks.createCheck({ projectId, mode: "mock", startedAt: new Date("2026-11-01T00:00:00.000Z") });
  for (const check of [earlier, later]) {
    await stores.ranks.finishCheck(projectId, check.id, { status: "completed", keywordCount: 1, costUsd: 0, error: null, finishedAt: check.startedAt });
  }
  for (const [check, position] of [
    [earlier, from],
    [later, to],
  ] as const) {
    await stores.ranks.insertResults(projectId, [
      {
        projectId,
        checkId: check.id,
        trackedKeywordId: null,
        keyword: "ford dealer",
        locationCode: 2840,
        device: "desktop",
        domain,
        role: "primary",
        rank: position,
        url: `https://${domain}/`,
        organicCount: 8,
        features: FEATURES,
      },
    ]);
  }
}

async function health(stores: Stores, projectId: string, openIssue: boolean) {
  const earlier = await stores.audits.createRun({ projectId, mode: "mock", pageCap: 10, startedAt: new Date("2026-10-02T00:00:00.000Z") });
  const later = await stores.audits.createRun({ projectId, mode: "mock", pageCap: 10, startedAt: new Date("2026-11-02T00:00:00.000Z") });
  await stores.audits.finishRun(projectId, earlier.id, { status: "completed", pagesCrawled: 2, issueCount: 0, error: null, finishedAt: earlier.startedAt, coverage: "complete" });
  await stores.audits.finishRun(projectId, later.id, {
    status: "completed",
    pagesCrawled: 2,
    issueCount: openIssue ? 1 : 0,
    error: null,
    finishedAt: later.startedAt,
    coverage: "complete",
  });
  if (openIssue) {
    await stores.audits.insertIssues(projectId, [
      {
        projectId,
        runId: later.id,
        url: "https://dealer.example/",
        category: "technical",
        severity: "high",
        code: "missing_title",
        message: "Missing title",
        evidence: "",
        priority: 80,
        status: "open",
      },
    ]);
  }
}

async function traffic(stores: Stores, projectId: string, domain: string, rows: Array<{ year: number; month: number; organicEtv: number | null; organicCount: number }>) {
  const params = { target: domain, location_code: 2840, language_code: "en" };
  const { hash, canonical } = cacheKey("labs.historical_rank_overview", params);
  await stores.cache.upsert({
    projectId,
    endpoint: "labs.historical_rank_overview",
    paramsHash: hash,
    params: canonical,
    rawPayload: {},
    rows,
    meta: { totalCount: rows.length, itemsCount: rows.length },
    costUsd: 0,
    source: "mock",
    fetchedAt: new Date("2026-11-04T00:00:00.000Z"),
    expiresAt: new Date("2026-11-18T00:00:00.000Z"),
  });
}

describe("drop alerts", () => {
  it("notifies on a rank drop past the threshold, a health drop, and a traffic drop, once", async () => {
    const stores = createMemoryStores();
    const dealer = await client(stores, "dealer.example");
    await ranks(stores, dealer.id, dealer.primaryDomain, 4, 10);
    await health(stores, dealer.id, true);
    await traffic(stores, dealer.id, dealer.primaryDomain, [
      { year: 2026, month: 9, organicEtv: 100, organicCount: 20 },
      { year: 2026, month: 10, organicEtv: 70, organicCount: 20 },
    ]);
    const quiet = await client(stores, "quiet.example");
    await ranks(stores, quiet.id, quiet.primaryDomain, 4, 9);
    await stores.projects.insertSystemProject({
      systemKey: "prospects",
      name: "Prospects",
      primaryDomain: "prospects.example",
      competitorDomains: [],
      monthlyApiBudgetUsd: 20,
      crawlPageCap: 1,
      gscProperty: null,
    });

    const first = await evaluateClientAlerts(stores, new Date("2026-11-23T00:00:00.000Z"));
    expect(first.map((notice) => notice.kind).sort()).toEqual(["health_drop", "rank_drop", "traffic_drop"]);
    expect(first.find((notice) => notice.kind === "rank_drop")?.body).toMatch(/fell 6 positions/);
    expect(first.some((notice) => notice.projectId === quiet.id)).toBe(false);
    const second = await evaluateClientAlerts(stores);
    expect(second).toEqual([]);
    expect(await stores.alerts.listNotifications([dealer.id, quiet.id], 20)).toHaveLength(3);
  });

  it("does not alert when traffic was not stored", async () => {
    const stores = createMemoryStores();
    const dealer = await client(stores, "dealer.example");
    await traffic(stores, dealer.id, dealer.primaryDomain, [{ year: 2026, month: 10, organicEtv: null, organicCount: 4 }]);
    expect(await evaluateClientAlerts(stores)).toEqual([]);
  });

  it("builds email and Slack requests and does not send while delivery is off", async () => {
    const stores = createMemoryStores();
    const dealer = await client(stores, "dealer.example");
    const notice = await stores.alerts.insertNotification({
      projectId: dealer.id,
      kind: "rank_drop",
      fingerprint: "rank:test",
      title: "Rankings dropped",
      body: "ford dealer fell 6 positions.",
      createdAt: new Date("2026-11-23T00:00:00.000Z"),
    });
    const fetchImpl = vi.fn(async () => new Response("ok"));
    const held = await dispatchDelivery({ ALERT_EMAIL_ENABLED: "1", ALERT_SLACK_ENABLED: "1", ALERT_EMAIL_TO: "ops@example.com", ALERT_EMAIL_URL: "https://mail.example/send", ALERT_SLACK_WEBHOOK_URL: "https://hooks.example/slack" }, [notice as Notification], fetchImpl);
    expect(held).toEqual({ sent: false, reason: DELIVERY_DISABLED });
    expect(fetchImpl).not.toHaveBeenCalled();

    const sent = await dispatchDelivery(
      {
        ALERT_DELIVERY_SEND: "1",
        ALERT_EMAIL_ENABLED: "1",
        ALERT_EMAIL_TO: "ops@example.com",
        ALERT_EMAIL_URL: "https://mail.example/send",
        ALERT_SLACK_ENABLED: "1",
        ALERT_SLACK_WEBHOOK_URL: "https://hooks.example/slack",
      },
      [notice as Notification],
      fetchImpl,
    );
    expect(sent).toEqual({ sent: true, channels: ["email", "slack"] });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    const bodies = fetchImpl.mock.calls.map((call) => JSON.stringify(call));
    expect(bodies.join("\n")).toContain("ford dealer fell 6 positions.");
    expect(bodies.join("\n")).toContain("ops@example.com");

    const scheduled = await runAlertSchedule({ stores, env: {}, fetchImpl });
    expect(scheduled.created).toBe(0);
    expect(scheduled.delivery).toMatchObject({ sent: false });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it("renders in-app notices and says delivery is off", () => {
    const html = renderToStaticMarkup(
      createElement(AlertsPanel, {
        projects: [{ id: "00000000-0000-4000-8000-000000000001", name: "Dealer" }],
        settings: [],
        notices: [
          {
            id: "00000000-0000-4000-8000-000000000002",
            projectId: "00000000-0000-4000-8000-000000000001",
            projectName: "Dealer",
            kind: "rank_drop",
            fingerprint: "rank:1",
            title: "Dealer: rankings dropped",
            body: "ford dealer (desktop) fell 6 positions.",
            createdAt: new Date("2026-11-23T00:00:00.000Z"),
            readAt: null,
          },
        ],
      }),
    );
    expect(html).toContain("Notifications");
    expect(html).toContain("fell 6 positions");
    expect(html).toContain("nothing is sent");
    expect(html).toContain("Mark read");
  });

  it("lists failed rank, audit, AEO, and Search Console jobs once and does not deliver them", async () => {
    const stores = createMemoryStores();
    const project = await client(stores, "riverbend.example");
    const now = new Date("2026-12-01T00:00:00.000Z");
    const rank = await stores.ranks.createCheck({ projectId: project.id, mode: "live", startedAt: now });
    await stores.ranks.finishCheck(project.id, rank.id, { status: "failed", keywordCount: 0, costUsd: 0, error: "Rank vendor failed.", finishedAt: now });
    const audit = await stores.audits.createRun({ projectId: project.id, mode: "live", pageCap: 10, startedAt: now });
    await stores.audits.finishRun(project.id, audit.id, { status: "failed", pagesCrawled: 0, issueCount: 0, error: "Crawl failed.", finishedAt: now });
    const aeo = await stores.aeo.createCheck({ projectId: project.id, mode: "live", startedAt: now });
    await stores.aeo.finishCheck(project.id, aeo.id, { status: "failed", promptCount: 0, costUsd: 0, error: "AEO vendor failed.", finishedAt: now });
    await stores.gsc.saveConnection(project.id, "cipher", now);
    await stores.gsc.saveSync(project.id, "error", "Search Console token expired.", now);

    const first = await evaluateClientAlerts(stores, now);
    expect(first.map((notice) => notice.title).sort()).toEqual([
      "riverbend.example: AEO check failed",
      "riverbend.example: Search Console sync failed",
      "riverbend.example: rank check failed",
      "riverbend.example: site audit failed",
    ]);
    expect(first.find((notice) => notice.title.includes("Search Console"))?.kind).toBe("gsc_sync");
    expect(first.find((notice) => notice.title.includes("Search Console"))?.body).toContain("reconnect Search Console");
    expect(first.filter((notice) => notice.kind !== "gsc_sync").every((notice) => notice.kind === "job_failed")).toBe(true);
    const second = await evaluateClientAlerts(stores, now);
    expect(second.filter((notice) => notice.kind === "job_failed" || notice.kind === "gsc_sync")).toEqual([]);
    expect((await stores.alerts.listNotifications([project.id], 20)).filter((notice) => notice.kind === "gsc_sync")).toHaveLength(1);

    const requests = deliveryRequests(
      { ALERT_EMAIL_ENABLED: "1", ALERT_EMAIL_TO: "ops@example.com", ALERT_EMAIL_URL: "https://mail.example/send", ALERT_SLACK_ENABLED: "1", ALERT_SLACK_WEBHOOK_URL: "https://hooks.example/slack" },
      first,
    );
    expect(requests).toEqual([]);
  });
});
