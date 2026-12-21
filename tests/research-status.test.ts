import { describe, expect, it } from "vitest";
import { emptyOutcome, type QueryOutcome } from "@/lib/research/outcome";
import { describeQueryStatus, outcomeEmptyCopy, outcomeShowsRows } from "@/lib/research/status";

function outcome(patch: Partial<QueryOutcome<unknown>>): QueryOutcome<unknown> {
  return { ...emptyOutcome("labs.ranked_keywords", null), ...patch };
}

describe("research result status", () => {
  it("separates failed, budget stop, mock, cached, and empty success", () => {
    expect(describeQueryStatus(null)).toMatchObject({ kind: "not-run", label: "Not run" });
    expect(describeQueryStatus(emptyOutcome("labs.ranked_keywords", "socket hang up"))).toMatchObject({ kind: "failed", label: "Failed" });
    expect(
      describeQueryStatus(emptyOutcome("labs.ranked_keywords", "Monthly API budget reached.", { budgetBlocked: true, dataSource: "live" })),
    ).toMatchObject({ kind: "budget-stopped", label: "Budget stop" });
    expect(
      describeQueryStatus(
        outcome({
          rows: [{ keyword: "seo" }],
          fetchedAt: "2026-10-02T00:00:00.000Z",
          dataSource: "mock",
          servedFrom: "vendor",
          recorded: true,
        }),
      ),
    ).toMatchObject({ kind: "mock", label: "Simulated" });
    expect(
      describeQueryStatus(
        outcome({
          rows: [{ keyword: "seo" }],
          fetchedAt: "2026-10-02T00:00:00.000Z",
          cacheHit: true,
          servedFrom: "cache",
          dataSource: "mock",
          recorded: false,
        }),
      ),
    ).toMatchObject({ kind: "mock", label: "Simulated" });
    expect(outcomeShowsRows(outcome({ rows: [{ keyword: "seo" }], fetchedAt: null }))).toBe(false);
    expect(
      describeQueryStatus(
        outcome({
          rows: [{ keyword: "seo" }],
          fetchedAt: "2026-10-02T00:00:00.000Z",
          cacheHit: true,
          servedFrom: "cache",
          dataSource: "live",
          recorded: true,
        }),
      ),
    ).toMatchObject({ kind: "cached", label: "Cached" });
    expect(
      describeQueryStatus(
        outcome({
          rows: [],
          fetchedAt: "2026-10-02T00:00:00.000Z",
          dataSource: "live",
          servedFrom: "vendor",
          recorded: true,
          error: null,
        }),
      ),
    ).toMatchObject({ kind: "empty", label: "Empty" });

    expect(outcomeEmptyCopy(emptyOutcome("labs.ranked_keywords", "socket hang up"), { title: "No rows", body: "Run it." })?.title).toBe(
      "Request failed",
    );
    expect(
      outcomeEmptyCopy(
        outcome({ rows: [], fetchedAt: "2026-10-02T00:00:00.000Z", servedFrom: "vendor", recorded: true, dataSource: "live" }),
        { title: "No quick wins yet", body: "Run quick wins." },
      )?.title,
    ).toBe("Empty result");
    expect(outcomeEmptyCopy(null, { title: "No quick wins yet", body: "Run quick wins." })?.title).toBe("No quick wins yet");
  });
});
