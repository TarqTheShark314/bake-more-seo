import { describe, expect, it, vi } from "vitest";
import { etMonthStart } from "@/lib/cache/ttl";
import { estimateKeywordIdeas, estimateRankedKeywords } from "@/lib/cost/estimates";
import { chargeForCaught, PAID_INFLIGHT_MS, rowWasteUsd, spendForVendorFailure, unsavedLedgerSettlement } from "@/lib/cost/ledger";
import { budgetedSpendUsd, isStaleRunHold, spendActualKind, summarizeSpend } from "@/lib/cost/money";
import { VendorError } from "@/lib/dataforseo/types";
import { runParallelCached } from "@/lib/research/parallel";
import { runCachedQuery } from "@/lib/research/run-query";
import { refreshProjectResearch } from "@/lib/schedule/refresh";
import { PRICING_NOTE } from "@/lib/schedule/profile";
import { DataForSeoClient } from "@/lib/dataforseo/client";
import { createMemoryStores } from "@/lib/store/memory";
import type { SpendEntry } from "@/lib/store/types";

const now = new Date();

function row(patch: Partial<SpendEntry> & Pick<SpendEntry, "costState" | "status" | "error" | "estimatedCostUsd">): SpendEntry {
  return {
    id: "row",
    projectId: "project",
    endpoint: "serp.google_organic",
    cacheHit: false,
    stale: false,
    budgetBlocked: false,
    costUsd: null,
    source: "live",
    provider: "dataforseo",
    paramsHash: "fp",
    runId: null,
    flag: null,
    createdAt: now,
    ...patch,
  };
}

describe("spend accounting", () => {
  it("counts an unsent failure at $0 and an aborted send at the estimate", () => {
    const failed = row({ costState: "unknown", status: "failed", error: "HTTP 402", estimatedCostUsd: 0.11, costUsd: null });
    const unsentLegacy = row({ costState: "unknown", status: null, error: "HTTP 401", estimatedCostUsd: 0.11, costUsd: null });
    const legacyNoError = row({ costState: "unknown", status: null, error: null, estimatedCostUsd: 0.11, costUsd: null });
    const aborted = row({
      costState: "unknown",
      status: "aborted-after-send",
      error: "aborted after send",
      estimatedCostUsd: 0.02,
      costUsd: null,
      flag: "aborted-after-send",
    });
    expect(budgetedSpendUsd(failed)).toBe(0);
    expect(budgetedSpendUsd(unsentLegacy)).toBe(0);
    expect(budgetedSpendUsd(legacyNoError)).toBe(0.11);
    expect(budgetedSpendUsd(aborted)).toBe(0.02);
    const legacyAbort = row({ costState: "unknown", status: null, error: "The call was aborted after send.", estimatedCostUsd: 0.11, costUsd: null });
    expect(budgetedSpendUsd(legacyAbort)).toBe(0.11);
    expect(spendActualKind(legacyAbort)).toBe("may-have-been-billed");
    expect(spendActualKind(failed)).toBe("zero");
    const summary = summarizeSpend([failed, unsentLegacy, legacyNoError, aborted], etMonthStart(now));
    expect(summary.liveSpendUsd).toBe(0.11);
    expect(summary.unconfirmedUsd).toBe(0.02);
    expect(rowWasteUsd(failed, etMonthStart(now), now)).toBe(0);
    expect(rowWasteUsd(aborted, etMonthStart(now), now)).toBe(0.02);
  });

  it("records an HTTP 402 as measured $0 and a timeout after send as one waste row", async () => {
    const stores = createMemoryStores();
    const project = await stores.projects.create({
      name: "Bake More Pies",
      primaryDomain: "bakemorepies.com",
      competitorDomains: [],
      monthlyApiBudgetUsd: 10,
      seedKeywords: ["pecan pie"],
      businessSummary: "Agency.",
    });
    const base = {
      stores,
      projectId: project.id,
      endpoint: "labs.keyword_overview" as const,
      params: { keywords: ["pecan pie"], location_code: 2840, language_code: "en" },
      ttlMs: 30 * 24 * 60 * 60 * 1000,
      estimateUsd: 0.11,
      budgetSource: "live" as const,
      refresh: false,
      now,
    };
    await runCachedQuery({
      ...base,
      fetchVendor: async () => {
        throw new VendorError("Payment required", 402, false);
      },
    });
    expect(await stores.spend.monthSpend(project.id, etMonthStart(now), "live")).toBe(0);
    const failed = stores.spendRecords.find((entry) => entry.status === "failed");
    expect(failed?.costState).toBe("measured");
    expect(failed?.costUsd).toBe(0);

    await runCachedQuery({
      ...base,
      params: { keywords: ["apple pie"], location_code: 2840, language_code: "en" },
      fetchVendor: async () => {
        throw new VendorError("timed out and was aborted after send", null, true);
      },
    });
    const abort = stores.spendRecords.filter((entry) => entry.status === "aborted-after-send");
    expect(abort).toHaveLength(1);
    expect(await stores.spend.monthSpend(project.id, etMonthStart(now), "live")).toBe(0.11);
    expect(await stores.spend.wasteForProject(project.id, etMonthStart(now))).toBe(0.11);
  });

  it("settles a killed send to one row when the lock expires", async () => {
    const stores = createMemoryStores();
    const project = await stores.projects.create({
      name: "Bake More Pies",
      primaryDomain: "bakemorepies.com",
      competitorDomains: [],
      monthlyApiBudgetUsd: 10,
      seedKeywords: ["pecan pie"],
      businessSummary: "Agency.",
    });
    const sentAt = new Date(now.getTime() - PAID_INFLIGHT_MS - 1000);
    const fingerprint = "killed-fingerprint";
    await stores.spend.reserve({
      monthlyBudgetUsd: 10,
      monthStart: etMonthStart(sentAt),
      entry: {
        projectId: project.id,
        endpoint: "serp.google_organic",
        cacheHit: false,
        stale: false,
        budgetBlocked: false,
        costUsd: 0.02,
        estimatedCostUsd: 0.02,
        costState: "reserved",
        source: "live",
        error: null,
        paramsHash: fingerprint,
        runId: "check-1",
        createdAt: sentAt,
      },
    });
    await stores.spend.claimLock({
      projectId: project.id,
      fingerprint,
      endpoint: "serp.google_organic",
      estimatedCostUsd: 0.02,
      runId: "check-1",
      now: sentAt,
    });
    await stores.spend.expireStaleLock({
      projectId: project.id,
      fingerprint,
      endpoint: "serp.google_organic",
      estimatedCostUsd: 0.02,
      runId: "check-1",
      now,
    });
    const rows = stores.spendRecords.filter((entry) => entry.projectId === project.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.status).toBe("aborted-after-send");
    expect(await stores.spend.monthSpend(project.id, etMonthStart(now), "live")).toBe(0.02);
    expect(await stores.spend.wasteForProject(project.id, etMonthStart(now))).toBe(0.02);
  });

  it("blocks a second reservation when the first hold fills the budget", async () => {
    const stores = createMemoryStores();
    const project = await stores.projects.create({
      name: "Riverbend",
      primaryDomain: "riverbend.example",
      competitorDomains: [],
      monthlyApiBudgetUsd: 0.03,
      seedKeywords: ["pie"],
      businessSummary: "Pies.",
    });
    const entry = {
      projectId: project.id,
      endpoint: "serp.google_organic" as const,
      cacheHit: false,
      stale: false,
      budgetBlocked: false,
      costUsd: 0.02,
      estimatedCostUsd: 0.02,
      costState: "reserved" as const,
      source: "live" as const,
      error: null,
      createdAt: now,
    };
    const first = await stores.spend.reserve({ monthlyBudgetUsd: 0.03, monthStart: etMonthStart(now), entry });
    const second = await stores.spend.reserve({ monthlyBudgetUsd: 0.03, monthStart: etMonthStart(now), entry: { ...entry, runId: "other" } });
    expect(first.ok).toBe(true);
    expect(second.ok).toBe(false);
  });

  it("keeps an unsaved AEO hold through the stale window and the next reserve", async () => {
    const stores = createMemoryStores();
    const project = await stores.projects.create({
      name: "Surfaces",
      primaryDomain: "surfaces.example",
      competitorDomains: [],
      monthlyApiBudgetUsd: 10,
      seedKeywords: ["pie"],
      businessSummary: "Pies.",
    });
    const at = new Date();
    const hold = await stores.spend.reserve({
      monthlyBudgetUsd: 10,
      monthStart: etMonthStart(at),
      entry: {
        projectId: project.id,
        endpoint: "aeo.ai_mode",
        cacheHit: false,
        stale: false,
        budgetBlocked: false,
        costUsd: 0.2,
        estimatedCostUsd: 0.2,
        costState: "reserved",
        source: "live",
        error: null,
        createdAt: at,
      },
    });
    expect(hold.ok).toBe(true);
    if (!hold.ok) return;
    await stores.spend.settle(hold.id, unsavedLedgerSettlement("surface-hold", null));
    const kept = stores.spendRecords.find((entry) => entry.id === hold.id);
    expect(kept).toBeTruthy();
    if (!kept) return;
    kept.createdAt = new Date(Date.now() - PAID_INFLIGHT_MS - 5_000);
    expect(await stores.spend.monthSpend(project.id, etMonthStart(at), "live")).toBe(0.2);
    const next = await stores.spend.reserve({
      monthlyBudgetUsd: 10,
      monthStart: etMonthStart(at),
      entry: {
        projectId: project.id,
        endpoint: "aeo.prompt_research",
        cacheHit: false,
        stale: false,
        budgetBlocked: false,
        costUsd: 0.01,
        estimatedCostUsd: 0.01,
        costState: "reserved",
        source: "live",
        error: null,
        createdAt: new Date(),
      },
    });
    expect(next.ok).toBe(true);
    const after = stores.spendRecords.find((entry) => entry.id === hold.id);
    expect(after?.costState).toBe("unknown");
    expect(after?.status).toBe("aborted-after-send");
    expect(after?.paramsHash).toBe("surface-hold");
    expect(after?.costUsd).toBeNull();
    expect(await stores.spend.monthSpend(project.id, etMonthStart(at), "live")).toBeCloseTo(0.21, 5);
  });

  it("keeps only the unsaved remainder of a batch when one ledger write fails", async () => {
    const stores = createMemoryStores();
    const project = await stores.projects.create({
      name: "Batch",
      primaryDomain: "batch.example",
      competitorDomains: [],
      monthlyApiBudgetUsd: 10,
      seedKeywords: ["pie"],
      businessSummary: "Pies.",
    });
    const original = stores.spend.record.bind(stores.spend);
    let failed = false;
    vi.spyOn(stores.spend, "record").mockImplementation(async (draft) => {
      if (draft.costState !== "reserved" && !failed) {
        failed = true;
        throw new Error("ledger down");
      }
      return original(draft);
    });
    const vendor = async (cost: number) => ({
      raw: {},
      rows: [],
      meta: { totalCount: 0, itemsCount: 0 },
      costUsd: cost,
      dataSource: "live" as const,
    });
    await runParallelCached({ stores, projectId: project.id, budgetSource: "live", now }, [
      {
        endpoint: "labs.keyword_overview",
        params: { keywords: ["one"], location_code: 2840, language_code: "en" },
        ttlMs: 1000,
        estimateUsd: 0.02,
        refresh: false,
        fetchVendor: () => vendor(0.02),
      },
      {
        endpoint: "labs.keyword_ideas",
        params: { keywords: ["two"], location_code: 2840, language_code: "en" },
        ttlMs: 1000,
        estimateUsd: 0.03,
        refresh: false,
        fetchVendor: () => vendor(0.03),
      },
    ]);
    const aborted = stores.spendRecords.filter((entry) => entry.status === "aborted-after-send");
    expect(aborted).toHaveLength(1);
    expect([0.02, 0.03]).toContain(aborted[0]?.estimatedCostUsd);
    expect(await stores.spend.monthSpend(project.id, etMonthStart(now), "live")).toBeCloseTo(0.05, 5);
  });

  it("keeps the batch reservation when the ledger write fails", async () => {
    const stores = createMemoryStores();
    const project = await stores.projects.create({
      name: "Riverbend",
      primaryDomain: "riverbend.example",
      competitorDomains: [],
      monthlyApiBudgetUsd: 10,
      seedKeywords: ["pie"],
      businessSummary: "Pies.",
    });
    const original = stores.spend.record.bind(stores.spend);
    vi.spyOn(stores.spend, "record").mockImplementation(async (draft) => {
      if (draft.costState !== "reserved") throw new Error("ledger down");
      return original(draft);
    });
    const outcomes = await runParallelCached(
      { stores, projectId: project.id, budgetSource: "live", now },
      [
        {
          endpoint: "labs.keyword_overview",
          params: { keywords: ["pie"], location_code: 2840, language_code: "en" },
          ttlMs: 1000,
          estimateUsd: 0.02,
          refresh: false,
          fetchVendor: async () => ({
            raw: {},
            rows: [],
            meta: { totalCount: 0, itemsCount: 0 },
            costUsd: 0.02,
            dataSource: "live",
          }),
        },
      ],
    );
    expect(outcomes[0]?.keepReservation).toBe(true);
    const kept = stores.spendRecords.find((entry) => entry.costState === "unknown" && entry.status === "aborted-after-send");
    expect(kept?.estimatedCostUsd).toBe(0.02);
    expect(kept?.paramsHash).toBeTruthy();
    expect(stores.spendRecords.some((entry) => entry.costState === "measured" && entry.costUsd === 0 && entry.status === "failed")).toBe(false);
    expect(await stores.spend.monthSpend(project.id, etMonthStart(now), "live")).toBe(0.02);
  });

  it("keeps a response cost and does not rewrite a stale hold on read", async () => {
    expect(spendForVendorFailure(new VendorError("DataForSEO returned a response that was not JSON.", null, false, true))).toMatchObject({
      costState: "unknown",
      costUsd: null,
      status: "ok",
    });
    expect(spendForVendorFailure(new VendorError("DataForSEO returned HTTP 402.", 402, false))).toMatchObject({
      costState: "measured",
      costUsd: 0,
      status: "failed",
    });
    expect(chargeForCaught(new Error("could not parse"), { cost: 0.02, tasks: [{ cost: 0.02, status_code: 20000 }] })).toMatchObject({
      costState: "measured",
      costUsd: 0.02,
      status: "ok",
    });
    const stores = createMemoryStores();
    const project = await stores.projects.create({
      name: "Held",
      primaryDomain: "held.example",
      competitorDomains: [],
      monthlyApiBudgetUsd: 10,
      seedKeywords: ["pie"],
      businessSummary: "Pies.",
    });
    const staleAt = new Date(Date.now() - 360_000 - 5_000);
    await stores.spend.reserve({
      monthlyBudgetUsd: 10,
      monthStart: etMonthStart(staleAt),
      entry: {
        projectId: project.id,
        endpoint: "serp.google_organic",
        cacheHit: false,
        stale: false,
        budgetBlocked: false,
        costUsd: 1,
        estimatedCostUsd: 1,
        costState: "reserved",
        source: "live",
        error: null,
        createdAt: staleAt,
      },
    });
    expect(await stores.spend.monthSpend(project.id, etMonthStart(new Date()), "live")).toBe(0);
    expect(stores.spendRecords[0]?.costState).toBe("reserved");
    expect(isStaleRunHold(stores.spendRecords[0]!)).toBe(true);
  });

  it("stops paging once the offset passes total_count and matches the published page price", async () => {
    expect(estimateRankedKeywords(1000)).toBe(0.132);
    expect(estimateKeywordIdeas(1000)).toBe(0.132);
    expect(PRICING_NOTE).toContain("$0.012");
    expect(PRICING_NOTE).toContain("$0.132");
    const stores = createMemoryStores();
    const project = await stores.projects.create({
      name: "Client",
      primaryDomain: "client.example",
      competitorDomains: ["rival.example"],
      monthlyApiBudgetUsd: 40,
      seedKeywords: ["local service"],
      businessSummary: "Local service.",
      locationCode: 2840,
      languageCode: "en",
    });
    let calls = 0;
    const client = new DataForSeoClient({
      config: { mode: "mock", reason: "explicit" },
      fetchImpl: async () => {
        throw new Error("mock must not fetch");
      },
    });
    const payload = {
      status_code: 20000,
      cost: 0.132,
      tasks: [{ status_code: 20000, cost: 0.132, result: [{ target: "client.example", total_count: 10, items_count: 1, items: [{ date: "2026-01-01" }] }] }],
    };
    vi.spyOn(client, "post").mockImplementation(async () => {
      calls += 1;
      return payload;
    });
    vi.spyOn(client, "backlinks").mockImplementation(async () => {
      calls += 1;
      return payload;
    });
    const result = await refreshProjectResearch({ stores, client, budgetSource: "mock", now }, project, { now });
    expect(calls).toBeGreaterThan(0);
    expect(calls).toBeLessThan(20);
    expect(result.vendorCalls).toBe(calls);
    expect(result.errors).toBe(0);
  });
});
