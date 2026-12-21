import { readFileSync } from "node:fs";
import path from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { MonthlyReportView } from "@/components/monthly-report";
import { hashParams } from "@/lib/cache/key";
import { MONTHLY_MISSING, highlightSection, loadMonthlyReport, monthPeriod, renderMonthlyPdf } from "@/lib/reports/monthly";
import { renderTextPdf } from "@/lib/reports/pdf";
import { MONTHLY_REPORT_SCHEDULE_ENABLED, generateMonthlyReportArtifacts, handleMonthlyReportSchedule, saveMonthlyReport } from "@/lib/reports/schedule";
import { SIDEBAR_SECTIONS } from "@/lib/nav/sidebar";
import { createMemoryStores } from "@/lib/store/memory";
import type { Project, Stores } from "@/lib/store/types";

const now = new Date("2026-11-15T12:00:00.000Z");
const features = { aio: false, snippet: false, localPack: false, paa: false, aioCitedUrl: null };

function textOf(snapshot: Awaited<ReturnType<typeof loadMonthlyReport>>): string {
  return snapshot.sections.map((section) => `${section.title}\n${section.lines.join("\n")}`).join("\n");
}

async function project(stores: Stores, name = "Shop", domain = "shop.example"): Promise<Project> {
  return stores.projects.create({
    name,
    primaryDomain: domain,
    competitorDomains: [],
    monthlyApiBudgetUsd: 10,
    seedKeywords: ["pie"],
    businessSummary: "A shop that sells pies.",
  });
}

describe("monthly report", () => {
  it("says when rank, AEO, audit, Search Console, and highlights are missing", async () => {
    const stores = createMemoryStores();
    const client = await project(stores);
    const snapshot = await loadMonthlyReport(stores, client, now);
    const text = textOf(snapshot);
    expect(snapshot.period).toBe("2026-11");
    expect(snapshot.sections.map((section) => section.id)).toEqual(["rank", "aeo", "audit", "gsc", "highlights"]);
    expect(text).toContain(MONTHLY_MISSING.rank);
    expect(text).toContain(MONTHLY_MISSING.aeo);
    expect(text).toContain(MONTHLY_MISSING.audit);
    expect(text).toContain(MONTHLY_MISSING.gsc);
    expect(text).toContain(MONTHLY_MISSING.highlights);
    expect(snapshot.sections.find((section) => section.id === "aeo")?.status).toBe("missing");
    expect(snapshot.sections.find((section) => section.id === "aeo")?.lines[0]).toBe(MONTHLY_MISSING.aeo);
    expect(text).not.toContain("Visibility 0");
    expect(text).not.toContain("Mention rate 0");
    const complete = await stores.audits.createRun({ projectId: client.id, mode: "mock", pageCap: 2, startedAt: new Date("2026-11-02T00:00:00.000Z") });
    await stores.audits.finishRun(client.id, complete.id, {
      status: "completed",
      pagesCrawled: 1,
      issueCount: 0,
      error: null,
      finishedAt: new Date("2026-11-02T00:10:00.000Z"),
      coverage: "complete",
    });
    await stores.audits.saveSiteRetrievals(client.id, complete.id, {
      label: "On-site retrievability",
      note: "It is not an engine citation.",
      methodId: "token_overlap_v1",
      answered: 1,
      measured: 1,
      unknown: 0,
      error: 0,
      prompts: [{ prompt: "best pie", state: "answered", methodId: "token_overlap_v1", steps: [] }],
    });
    const partial = await stores.audits.createRun({ projectId: client.id, mode: "mock", pageCap: 2, startedAt: new Date("2026-11-10T00:00:00.000Z") });
    await stores.audits.finishRun(client.id, partial.id, {
      status: "completed",
      pagesCrawled: 1,
      issueCount: 0,
      error: null,
      finishedAt: new Date("2026-11-10T00:10:00.000Z"),
      coverage: "partial",
    });
    const withRetrieval = await loadMonthlyReport(stores, client, now);
    const aeo = withRetrieval.sections.find((section) => section.id === "aeo");
    expect(aeo?.status).toBe("missing");
    expect(aeo?.lines[0]).toBe(MONTHLY_MISSING.aeo);
    expect(aeo?.lines.join("\n")).toContain("On-site retrievability: 1 of 1 measured prompts. Unknown 0. Errors 0. Audit 2026-11-02 (complete).");
    expect(aeo?.lines.join("\n")).not.toContain("2026-11-10");
    const pdf = Buffer.from(renderMonthlyPdf(snapshot)).toString("latin1");
    expect(pdf.startsWith("%PDF-1.4")).toBe(true);
    expect(pdf).toContain(MONTHLY_MISSING.rank);
    expect(pdf).toContain(MONTHLY_MISSING.gsc);
    expect(pdf).not.toContain("Visibility 0");
  });

  it("reports saved rank, AEO, a partial audit gap, Search Console, and a keyword highlight", async () => {
    const stores = createMemoryStores();
    const client = await project(stores);
    const rank = await stores.ranks.createCheck({ projectId: client.id, mode: "mock", startedAt: new Date("2026-11-10T00:00:00.000Z") });
    await stores.ranks.finishCheck(client.id, rank.id, {
      status: "completed",
      keywordCount: 1,
      costUsd: 0,
      error: null,
      finishedAt: new Date("2026-11-10T00:05:00.000Z"),
    });
    await stores.ranks.insertResults(client.id, [
      {
        projectId: client.id,
        checkId: rank.id,
        trackedKeywordId: null,
        keyword: "apple pie",
        locationCode: 2840,
        device: "desktop",
        domain: "shop.example",
        role: "primary",
        rank: null,
        url: null,
        organicCount: null,
        features,
      },
    ]);
    const aeo = await stores.aeo.createCheck({ projectId: client.id, mode: "mock", startedAt: new Date("2026-11-11T00:00:00.000Z") });
    await stores.aeo.finishCheck(client.id, aeo.id, {
      status: "completed",
      promptCount: 1,
      costUsd: 0,
      error: null,
      finishedAt: new Date("2026-11-11T00:05:00.000Z"),
    });
    await stores.aeo.insertResults(client.id, [
      {
        projectId: client.id,
        checkId: aeo.id,
        promptId: null,
        prompt: "best pie",
        engine: "chatgpt",
        origin: "error",
        mentioned: false,
        citedUrl: null,
        rankInAnswer: null,
        competitorsNamed: [],
        excerpt: "The check failed.",
      },
    ]);
    const earlier = await stores.audits.createRun({ projectId: client.id, mode: "mock", pageCap: 10, startedAt: new Date("2026-10-01T00:00:00.000Z") });
    const later = await stores.audits.createRun({ projectId: client.id, mode: "mock", pageCap: 10, startedAt: new Date("2026-11-01T00:00:00.000Z") });
    await stores.audits.finishRun(client.id, earlier.id, {
      status: "completed",
      pagesCrawled: 2,
      issueCount: 1,
      error: null,
      finishedAt: new Date("2026-10-01T00:10:00.000Z"),
      coverage: "complete",
    });
    await stores.audits.finishRun(client.id, later.id, {
      status: "completed",
      pagesCrawled: 1,
      issueCount: 0,
      error: null,
      finishedAt: new Date("2026-11-01T00:10:00.000Z"),
      coverage: "partial",
    });
    await stores.audits.insertIssues(client.id, [
      {
        projectId: client.id,
        runId: earlier.id,
        url: "https://shop.example/a",
        category: "on_page",
        severity: "medium",
        code: "missing_title",
        message: "Page has no title.",
        evidence: "",
        priority: 50,
        status: "open",
      },
    ]);
    await stores.gsc.upsertRows(client.id, "2026-10", [
      { query: "apple pie", page: "https://shop.example/pie", clicks: 4, impressions: 40, ctr: 0.1, position: 6 },
    ]);
    const params = { target: "shop.example", limit: 10 };
    await stores.cache.upsert({
      projectId: client.id,
      endpoint: "labs.ranked_keywords",
      paramsHash: hashParams(params),
      params,
      rawPayload: {},
      rows: [
        {
          keyword: "apple pie",
          searchVolume: 100,
          keywordDifficulty: null,
          cpc: null,
          competitionLevel: null,
          intent: null,
          position: 4,
          url: "https://shop.example/pie",
          etv: 10,
          resultType: "organic",
        },
      ],
      meta: { totalCount: 1, itemsCount: 1 },
      costUsd: 0,
      source: "mock",
      fetchedAt: now,
      expiresAt: new Date("2026-12-15T00:00:00.000Z"),
    });

    const snapshot = await loadMonthlyReport(stores, client, now);
    const text = textOf(snapshot);
    expect(text).toContain("Visibility is not a measured number.");
    expect(text).not.toContain("Visibility 0");
    expect(text).toContain(MONTHLY_MISSING.aeoUnmeasured);
    expect(text).not.toContain("Mention rate 0");
    expect(text).toContain(MONTHLY_MISSING.audit);
    expect(text).not.toContain("1 gaps.");
    expect(text).toContain("Clicks 4. Impressions 40.");
    expect(text).toContain("apple pie — position 4");
    expect(text).not.toContain(MONTHLY_MISSING.gsc);
    expect(text).not.toContain(MONTHLY_MISSING.highlights);
    const pdf = Buffer.from(renderMonthlyPdf(snapshot)).toString("latin1");
    expect(pdf).toContain(MONTHLY_MISSING.audit);
    expect(pdf).toContain("apple pie");
  });

  it("keeps the client link stable and leaves scheduled generation disabled", async () => {
    expect(MONTHLY_REPORT_SCHEDULE_ENABLED).toBe(false);
    const stores = createMemoryStores();
    const client = await project(stores);
    await stores.projects.insertSystemProject({
      systemKey: "prospects",
      name: "Prospects",
      primaryDomain: "prospects.example",
      competitorDomains: [],
      monthlyApiBudgetUsd: 20,
      crawlPageCap: 1,
      gscProperty: null,
    });
    const first = await saveMonthlyReport(stores, client, now);
    const second = await saveMonthlyReport(stores, client, new Date("2026-11-20T00:00:00.000Z"));
    expect(second.token).not.toBe(first.token);
    expect(second.period).toBe(monthPeriod(now));
    expect((await stores.monthlyReports.getByToken(first.token))?.snapshot.generatedAt).toBe(first.snapshot.generatedAt);
    expect((await stores.monthlyReports.getByProjectPeriod(client.id, second.period))?.token).toBe(second.token);
    expect(await stores.monthlyReports.getByToken(first.token, now)).not.toBeNull();
    expect(await stores.monthlyReports.getByToken(second.token, now)).not.toBeNull();

    const before = await stores.monthlyReports.getByProjectPeriod(client.id, "2026-11");
    const secret = "schedule-test-secret";
    const disabled = await handleMonthlyReportSchedule({
      stores,
      env: { SCHEDULE_SECRET: secret },
      authorization: `Bearer ${secret}`,
      now: new Date("2026-12-01T00:00:00.000Z"),
    });
    expect(disabled.status).toBe(503);
    expect(disabled.body.generated).toBe(0);
    expect(disabled.body.delivered).toBe(false);
    expect(disabled.body.error).toContain("does not email");
    const missingSecret = await handleMonthlyReportSchedule({
      stores,
      env: {},
      authorization: `Bearer ${secret}`,
      now: new Date("2026-12-01T00:00:00.000Z"),
    });
    expect(missingSecret.status).toBe(503);
    expect(missingSecret.body.error).toContain("SCHEDULE_SECRET");
    const unauthorized = await handleMonthlyReportSchedule({
      stores,
      env: { SCHEDULE_SECRET: secret },
      authorization: "Bearer wrong",
      now: new Date("2026-12-01T00:00:00.000Z"),
    });
    expect(unauthorized.status).toBe(401);
    expect(unauthorized.body.generated).toBe(0);
    expect(await stores.monthlyReports.getByProjectPeriod(client.id, "2026-12")).toBeNull();
    expect(await stores.monthlyReports.getByProjectPeriod(client.id, "2026-11")).toEqual(before);

    const generated = await generateMonthlyReportArtifacts(stores, new Date("2026-12-02T00:00:00.000Z"));
    expect(generated.generated).toBe(1);
    const december = await stores.monthlyReports.getByProjectPeriod(client.id, "2026-12");
    expect(december?.snapshot.sections.find((section) => section.id === "rank")?.lines[0]).toBe(MONTHLY_MISSING.rank);
    const prospects = await stores.projects.getBySystemKey("prospects");
    expect(await stores.monthlyReports.getByProjectPeriod(prospects!.id, "2026-12")).toBeNull();

    const schedule = readFileSync(path.resolve(__dirname, "../src/lib/reports/schedule.ts"), "utf8");
    expect(schedule).not.toContain("hooks.slack.com");
    expect(schedule).not.toContain("api.slack.com");
    expect(schedule).not.toContain("nodemailer");
    expect(schedule).not.toContain("mailto:");
    const workflow = readFileSync(path.resolve(__dirname, "../n8n/monthly-refresh.workflow.json"), "utf8");
    expect(workflow).not.toContain("/api/schedule/reports");
    const reports = SIDEBAR_SECTIONS.find((section) => section.id === "client-reports");
    expect(reports?.links.map((link) => link.label)).toContain("Monthly report");
  });

  it("does not copy a highlight error into the public snapshot", () => {
    const leaked = "provider said sk-live-secret and the upstream body";
    const section = highlightSection({ rows: [], error: leaked });
    expect(section.status).toBe("missing");
    expect(section.lines).toEqual([MONTHLY_MISSING.highlightsUnavailable]);
    expect(section.lines.join(" ")).not.toContain(leaked);
    expect(section.lines.join(" ")).not.toContain("sk-live-secret");
  });

  it("renders the missing copy and a saved client link without a send button", () => {
    const html = renderToStaticMarkup(
      createElement(MonthlyReportView, {
        snapshot: {
          projectName: "Shop",
          domain: "shop.example",
          period: "2026-11",
          generatedAt: now.toISOString(),
          sections: [
            { id: "rank", title: "Rank", status: "missing", lines: [MONTHLY_MISSING.rank] },
            { id: "aeo", title: "AEO", status: "missing", lines: [MONTHLY_MISSING.aeo] },
            { id: "audit", title: "Audit diff", status: "missing", lines: [MONTHLY_MISSING.audit] },
            { id: "gsc", title: "Search Console", status: "missing", lines: [MONTHLY_MISSING.gsc] },
            { id: "highlights", title: "Highlights", status: "missing", lines: [MONTHLY_MISSING.highlights] },
          ],
        },
        projectId: "00000000-0000-4000-8000-000000000001",
        sharePath: "/share/reports/abc",
        pdfHref: "/api/share/reports/abc",
        showSave: false,
      }),
    );
    expect(html).toContain(MONTHLY_MISSING.rank);
    expect(html).toContain(MONTHLY_MISSING.audit);
    expect(html).toContain("/share/reports/abc");
    expect(html).toContain("not emailed");
    expect(html).not.toContain("Save client link");
    expect(html).not.toContain("Revoke client link");
    expect(html).not.toContain("Send");
  });

  it("names Grok, Google AIO, AI Mode, and on-site retrieval without inventing revenue", async () => {
    const stores = createMemoryStores();
    const client = await project(stores);
    const aeo = await stores.aeo.createCheck({ projectId: client.id, mode: "mock", startedAt: new Date("2026-11-11T00:00:00.000Z") });
    await stores.aeo.finishCheck(client.id, aeo.id, {
      status: "completed",
      promptCount: 2,
      costUsd: 0,
      error: null,
      finishedAt: new Date("2026-11-11T00:05:00.000Z"),
    });
    await stores.aeo.insertResults(client.id, [
      {
        projectId: client.id,
        checkId: aeo.id,
        promptId: null,
        prompt: "best pie",
        engine: "grok",
        origin: "live",
        mentioned: true,
        citedUrl: "https://shop.example/pie",
        rankInAnswer: 1,
        competitorsNamed: [],
        excerpt: null,
      },
      {
        projectId: client.id,
        checkId: aeo.id,
        promptId: null,
        prompt: "sample pie",
        engine: "grok",
        origin: "mock",
        mentioned: true,
        citedUrl: null,
        rankInAnswer: null,
        competitorsNamed: [],
        excerpt: null,
      },
      {
        projectId: client.id,
        checkId: aeo.id,
        promptId: null,
        prompt: "best pie",
        engine: "google_aio",
        origin: "error",
        mentioned: false,
        citedUrl: null,
        rankInAnswer: null,
        competitorsNamed: [],
        excerpt: "failed",
      },
    ]);
    await stores.aeo.insertSurfaceRuns(client.id, [
      {
        projectId: client.id,
        kind: "ai_mode",
        status: "partial",
        mode: "mock",
        target: "shop.example",
        costUsd: 0,
        costState: "none",
        summary: {
          engine: "google_ai_mode",
          separateFrom: "google_aio",
          prompts: [
            { prompt: "best pie", answer: "present" },
            { prompt: "other pie", answer: "not_checked" },
          ],
        },
        error: null,
        createdAt: now,
      },
    ]);
    const audit = await stores.audits.createRun({ projectId: client.id, mode: "mock", pageCap: 2, startedAt: new Date("2026-11-02T00:00:00.000Z") });
    await stores.audits.finishRun(client.id, audit.id, {
      status: "completed",
      pagesCrawled: 1,
      issueCount: 0,
      error: null,
      finishedAt: new Date("2026-11-02T00:10:00.000Z"),
      coverage: "complete",
    });
    const newerPartial = await stores.audits.createRun({ projectId: client.id, mode: "mock", pageCap: 2, startedAt: new Date("2026-11-12T00:00:00.000Z") });
    await stores.audits.finishRun(client.id, newerPartial.id, {
      status: "completed",
      pagesCrawled: 1,
      issueCount: 0,
      error: null,
      finishedAt: new Date("2026-11-12T00:10:00.000Z"),
      coverage: "partial",
    });
    await stores.audits.saveSiteRetrievals(client.id, audit.id, {
      label: "On-site retrievability",
      note: "It is not an engine citation.",
      methodId: "token_overlap_v1",
      answered: 1,
      measured: 2,
      unknown: 1,
      error: 0,
      prompts: [
        { prompt: "best pie", state: "answered", methodId: "token_overlap_v1", steps: [] },
        { prompt: "other", state: "not_observed", methodId: "token_overlap_v1", steps: [] },
        { prompt: "old", state: "unknown", methodId: "token_overlap_v1", steps: [] },
      ],
    });
    const text = textOf(await loadMonthlyReport(stores, client, now));
    expect(text).toContain("Grok: mentioned on 1 of 1 measured prompts. 1 sample prompts are not included.");
    expect(text).not.toContain("mentioned on 2 of 2");
    expect(text).toContain("Google AIO was checked, and no measured answer is saved. 1 unknown.");
    expect(text).toContain("AI Mode is sample data. It is separate from Google AIO and is not a live measurement.");
    expect(text).not.toContain("AI Mode: present on");
    expect(text).toContain("On-site retrievability: 1 of 2 measured prompts. Unknown 1. Errors 0. Audit 2026-11-02 (complete). It is not an engine citation.");
    expect(text).not.toContain("2026-11-12");
    expect(text).not.toMatch(/revenue|leads/i);
    const saved = await saveMonthlyReport(stores, client, now);
    const html = renderToStaticMarkup(
      createElement(MonthlyReportView, {
        snapshot: saved.snapshot,
        projectId: client.id,
        sharePath: `/share/reports/${saved.token}`,
        pdfHref: `/api/share/reports/${saved.token}`,
        showSave: true,
      }),
    );
    expect(html).toContain("Revoke client link");
    expect(html).toContain(saved.token);
    expect(html).not.toContain('name="token"');
  });

  it("revokes the live link and every archived link for that project and month", async () => {
    const stores = createMemoryStores();
    const client = await project(stores);
    const other = await project(stores, "Other", "other.example");
    const first = await saveMonthlyReport(stores, client, now);
    const second = await saveMonthlyReport(stores, client, new Date("2026-11-20T00:00:00.000Z"));
    const kept = await saveMonthlyReport(stores, other, now);
    expect(second.token).not.toBe(first.token);
    expect(await stores.monthlyReports.revoke(other.id, second.period, now)).toMatchObject({ projectId: other.id });
    expect(await stores.monthlyReports.getByToken(first.token, now)).not.toBeNull();
    expect(await stores.monthlyReports.getByToken(second.token, now)).not.toBeNull();
    expect(await stores.monthlyReports.getByToken(kept.token, now)).toBeNull();
    expect(await stores.monthlyReports.revoke(client.id, "2026-10", now)).toBeNull();
    expect(await stores.monthlyReports.getByToken(second.token, now)).not.toBeNull();
    expect(await stores.monthlyReports.revoke(client.id, second.period, now)).toMatchObject({ projectId: client.id, period: second.period });
    expect(await stores.monthlyReports.getByToken(first.token, now)).toBeNull();
    expect(await stores.monthlyReports.getByToken(second.token, now)).toBeNull();
    expect(await stores.monthlyReports.getByProjectPeriod(client.id, second.period)).toBeNull();
    expect(await stores.monthlyReports.getByToken(kept.token, now)).toBeNull();
  });

  it("wraps PDF text on word boundaries", () => {
    const word = "retrievability";
    const source = Array.from({ length: 10 }, () => word).join(" ");
    const shown = pdfLines(renderTextPdf([source]));
    expect(shown.length).toBeGreaterThan(1);
    for (const line of shown) {
      expect(line.length).toBeLessThanOrEqual(90);
      expect(line.split(" ").every((part) => part === "retrievability")).toBe(true);
    }
    const hard = pdfLines(renderTextPdf(["x".repeat(100)]));
    expect(hard[0]).toBe("x".repeat(90));
    expect(hard[1]).toBe("x".repeat(10));
  });
});

function pdfLines(bytes: Uint8Array): string[] {
  return [...Buffer.from(bytes).toString("latin1").matchAll(/\(([^)]*)\) Tj/g)].map((match) => match[1] ?? "");
}
