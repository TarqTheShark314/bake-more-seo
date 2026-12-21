import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { QueryStatusLine } from "@/components/result-frame";
import { estimateKeywordOverview, estimateLiveOrganic, estimateStandardOrganic } from "@/lib/cost/estimates";
import { RANK_SERP_EXTRAS } from "@/lib/ranks/serp-flags";
import { domainOverviewGuardUsd } from "@/lib/cost/button-quote";
import { emptyOutcome } from "@/lib/research/outcome";

describe("documented pre-run prices", () => {
  it("matches the published cost of a depth-100 live SERP and a five-keyword overview", () => {
    expect(estimateLiveOrganic(3, 100)).toBeCloseTo(0.06, 6);
    expect(estimateLiveOrganic(1, 100, RANK_SERP_EXTRAS)).toBeCloseTo(0.022, 6);
    expect(estimateLiveOrganic(3, 100, RANK_SERP_EXTRAS)).toBeCloseTo(0.066, 6);
    expect(estimateStandardOrganic(1, 100, RANK_SERP_EXTRAS)).toBeCloseTo(0.0066, 6);
    expect(RANK_SERP_EXTRAS.loadAsyncAiOverview).toBe(false);
    expect(RANK_SERP_EXTRAS.resolvePoisonedResults).toBe(true);
    expect(estimateKeywordOverview(5)).toBeCloseTo(0.0126, 6);
    expect(domainOverviewGuardUsd()).toBeCloseTo(0.17652, 6);
  });

  it("shows the estimate next to the stored actual", () => {
    const html = renderToStaticMarkup(
      createElement(QueryStatusLine, {
        outcome: emptyOutcome("labs.keyword_overview", null, {
          rows: [{ keyword: "grass fed beef" }],
          estimatedCostUsd: 0.0126,
          fetchedCostUsd: 0.0126,
          costUsd: 0.0126,
          fetchedAt: "2026-11-09T00:00:00.000Z",
          expiresAt: "2026-12-09T00:00:00.000Z",
          dataSource: "live",
          servedFrom: "vendor",
          recorded: true,
        }),
      }),
    );
    expect(html).toContain("Estimate");
    expect(html).toContain("Actual");
    expect(html).toContain("$0.0126");
  });
});
