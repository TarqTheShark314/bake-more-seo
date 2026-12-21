import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { DomainOverview } from "@/components/domain-overview";
import { STORED_HISTORY_MONTHS, historicalRankOverviewTask, historyDateWindow } from "@/lib/dataforseo/tasks";
import { normalizeDomainHistory } from "@/lib/dataforseo/normalize";
import { DEFAULT_MARKET } from "@/lib/markets";
import { yearOverYear, yearOverYearLabel } from "@/lib/research/domain-display";
import { emptyOutcome } from "@/lib/research/outcome";
import type { DomainHistoryRow } from "@/lib/dataforseo/types";

vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: () => undefined, refresh: () => undefined }) }));

function envelope(items: Array<Record<string, unknown>>) {
  return {
    status_code: 20000,
    status_message: "Ok.",
    cost: 0.02,
    tasks: [{ status_code: 20000, status_message: "Ok.", cost: 0.02, result: [{ items }] }],
  };
}

function month(index: number, etv: number | null, count: number | null): DomainHistoryRow {
  const absolute = 2024 * 12 + 10 + index;
  return { year: Math.floor(absolute / 12), month: (absolute % 12) + 1, organicEtv: etv, organicCount: count };
}

describe("domain history window", () => {
  it("asks DataForSEO for the same month last year through the current month", () => {
    const now = new Date("2026-11-23T18:00:00.000Z");
    expect(historyDateWindow(now)).toEqual({ date_from: "2025-11-01", date_to: "2026-11-01" });
    expect(historicalRankOverviewTask({ target: "dealer.example", market: DEFAULT_MARKET, now })).toMatchObject({
      target: "dealer.example",
      location_code: 2840,
      language_code: "en",
      date_from: "2025-11-01",
      date_to: "2026-11-01",
    });
    expect(STORED_HISTORY_MONTHS).toBe(13);
  });

  it("keeps thirteen months so the oldest of fourteen is dropped", () => {
    const items = Array.from({ length: 14 }, (_, index) => {
      const row = month(index, 100 + index, 10 + index);
      return { year: row.year, month: row.month, metrics: { organic: { etv: row.organicEtv, count: row.organicCount } } };
    });
    const normalized = normalizeDomainHistory(envelope(items));
    expect(normalized.rows).toHaveLength(13);
    expect(normalized.rows[0]).toMatchObject(month(1, 101, 11));
    expect(normalized.rows[12]).toMatchObject(month(13, 113, 23));
    expect(normalized.rows.some((row) => row.year === month(0, 0, 0).year && row.month === month(0, 0, 0).month)).toBe(false);
  });

  it("compares the latest month with the same month last year and leaves unknown traffic as a dash", () => {
    const rows = [month(0, 80, 10), month(12, null, 14)];
    expect(yearOverYear(rows)).toEqual({
      latestLabel: `${month(12, 0, 0).year}-${String(month(12, 0, 0).month).padStart(2, "0")}`,
      priorLabel: `${month(0, 0, 0).year}-${String(month(0, 0, 0).month).padStart(2, "0")}`,
      etvDelta: null,
      keywordDelta: 4,
    });
    expect(yearOverYearLabel(rows)).toContain("traffic —");
    expect(yearOverYearLabel(rows)).toContain("keywords +4");
    expect(yearOverYearLabel(rows)).not.toContain("traffic 0");

    const short = [month(12, 0, 0)];
    expect(yearOverYear(short).priorLabel).toBeNull();
    expect(yearOverYear(short).etvDelta).toBeNull();
    expect(yearOverYearLabel(short)).toMatch(/same month last year/);
  });

  it("renders the year-over-year line and a dash when traffic was not stored", () => {
    const rows = [month(0, 80, 10), month(12, null, 14)];
    const html = renderToStaticMarkup(
      createElement(DomainOverview, {
        projectId: "00000000-0000-4000-8000-000000000001",
        initialTarget: "dealer.example",
        marketKey: "2840:en",
        overview: null,
        history: emptyOutcome("labs.historical_rank_overview", null, { rows }),
        pages: null,
        keywords: null,
      }),
    );
    expect(html).toContain("Year over year");
    expect(html).toContain("traffic —");
    expect(html).toContain("keywords +4");
    expect(html).not.toContain("traffic 0");
  });
});
