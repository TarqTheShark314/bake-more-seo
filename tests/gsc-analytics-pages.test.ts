import { describe, expect, it, vi } from "vitest";
import {
  SEARCH_ANALYTICS_MAX_PAGES,
  SEARCH_ANALYTICS_MAX_ROWS,
  SEARCH_ANALYTICS_ROW_LIMIT,
  fetchSearchAnalytics,
  type GscWindow,
} from "@/lib/gsc/analytics";

const window: GscWindow = {
  period: "2026-10",
  startDate: "2026-10-01",
  endDate: "2026-10-31",
  dataState: "final",
};

function row(index: number) {
  return { keys: [`query ${index}`, `https://example.com/${index}`], clicks: 1, impressions: 10, ctr: 0.1, position: 4 };
}

describe("Search Analytics paging", () => {
  it("asks for 25,000 rows per page and stops at 25,000", () => {
    expect(SEARCH_ANALYTICS_ROW_LIMIT).toBe(25_000);
    expect(SEARCH_ANALYTICS_MAX_ROWS).toBe(25_000);
  });

  it("pages with startRow until a short page and caps the total", async () => {
    const starts: number[] = [];
    const result = await fetchSearchAnalytics({
      accessToken: "token",
      siteUrl: "sc-domain:example.com",
      window,
      rowLimit: 2,
      maxRows: 5,
      fetchImpl: vi.fn(async (_url: string, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body)) as { startRow: number; rowLimit: number; dimensions: string[] };
        expect(body.dimensions).toEqual(["query", "page"]);
        expect(body.rowLimit).toBe(2);
        starts.push(body.startRow);
        const count = body.startRow >= 4 ? 1 : 2;
        return new Response(JSON.stringify({ rows: Array.from({ length: count }, (_, index) => row(body.startRow + index)) }), { status: 200 });
      }),
    });
    expect(starts).toEqual([0, 2, 4]);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.rows).toHaveLength(5);
  });

  it("does not request a page past the cap when the first page is full", async () => {
    const starts: number[] = [];
    const result = await fetchSearchAnalytics({
      accessToken: "token",
      siteUrl: "sc-domain:example.com",
      window,
      rowLimit: 3,
      maxRows: 3,
      fetchImpl: async (_url: string, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body)) as { startRow: number };
        starts.push(body.startRow);
        return new Response(JSON.stringify({ rows: [row(0), row(1), row(2)] }), { status: 200 });
      },
    });
    expect(starts).toEqual([0]);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.rows).toHaveLength(3);
  });

  it("clamps the page size and stops after the page cap when every page is full", async () => {
    expect(SEARCH_ANALYTICS_MAX_PAGES).toBe(25);
    const starts: number[] = [];
    const result = await fetchSearchAnalytics({
      accessToken: "token",
      siteUrl: "sc-domain:example.com",
      window,
      rowLimit: 100_000,
      maxRows: 1_000_000,
      fetchImpl: async (_url: string, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body)) as { startRow: number; rowLimit: number };
        expect(body.rowLimit).toBe(SEARCH_ANALYTICS_ROW_LIMIT);
        starts.push(body.startRow);
        return new Response(
          JSON.stringify({ rows: Array.from({ length: body.rowLimit }, (_, index) => row(body.startRow + index)) }),
          { status: 200 },
        );
      },
    });
    expect(starts).toEqual([0]);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.rows).toHaveLength(SEARCH_ANALYTICS_MAX_ROWS);
  });

  it("stops paging when a small page stays full past the page cap", async () => {
    let calls = 0;
    const result = await fetchSearchAnalytics({
      accessToken: "token",
      siteUrl: "sc-domain:example.com",
      window,
      rowLimit: 2,
      maxRows: SEARCH_ANALYTICS_MAX_ROWS,
      fetchImpl: async (_url: string, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body)) as { startRow: number; rowLimit: number };
        calls += 1;
        return new Response(
          JSON.stringify({ rows: Array.from({ length: body.rowLimit }, (_, index) => row(body.startRow + index)) }),
          { status: 200 },
        );
      },
    });
    expect(calls).toBe(SEARCH_ANALYTICS_MAX_PAGES);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.rows).toHaveLength(SEARCH_ANALYTICS_MAX_PAGES * 2);
  });
});
