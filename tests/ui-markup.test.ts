import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { BacklinkResearch } from "@/components/backlink-research";
import { CompetitorResearch } from "@/components/competitor-research";
import { DomainOverview } from "@/components/domain-overview";
import { KeywordResearch } from "@/components/keyword-research";
import { ProjectForm } from "@/components/project-form";
import { ResultFrame } from "@/components/result-frame";
import { BacklinksTable, ReferringDomainsTable } from "@/components/tables";
import { TrafficResearch } from "@/components/traffic-research";
import { emptyOutcome, type QueryOutcome } from "@/lib/research/outcome";

function markup(node: ReactNode) {
  return renderToStaticMarkup(node);
}

function text(html: string) {
  return html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
}

describe("research panel markup", () => {
  it("labels a failure, a budget stop, an empty success, and a mock result differently", () => {
    const row = createElement("p", null, "rows");
    const failed = markup(
      createElement(ResultFrame, {
        outcome: emptyOutcome("labs.ranked_keywords", "socket hang up"),
        pending: false,
        emptyTitle: "No ranked keywords yet",
        emptyBody: "Run the query.",
        children: row,
      }),
    );
    const empty = markup(
      createElement(ResultFrame, {
        outcome: {
          ...emptyOutcome("labs.ranked_keywords", null),
          fetchedAt: "2026-10-02T00:00:00.000Z",
          expiresAt: "2026-10-16T00:00:00.000Z",
          servedFrom: "vendor",
          recorded: true,
          dataSource: "live",
        } satisfies QueryOutcome<unknown>,
        pending: false,
        emptyTitle: "No ranked keywords yet",
        emptyBody: "Run the query.",
        children: row,
      }),
    );
    const budget = markup(
      createElement(ResultFrame, {
        outcome: emptyOutcome("labs.ranked_keywords", "Monthly API budget reached.", { budgetBlocked: true, dataSource: "live" }),
        pending: false,
        emptyTitle: "No ranked keywords yet",
        emptyBody: "Run the query.",
        children: row,
      }),
    );
    const mock = markup(
      createElement(ResultFrame, {
        outcome: {
          ...emptyOutcome("labs.keyword_ideas", null),
          rows: [{ keyword: "seo agency" }],
          fetchedAt: "2026-10-02T00:00:00.000Z",
          expiresAt: "2026-11-01T00:00:00.000Z",
          servedFrom: "vendor",
          recorded: true,
          dataSource: "mock",
        },
        pending: false,
        emptyTitle: "No ideas yet",
        emptyBody: "Add a seed.",
        children: createElement("p", null, "seo agency"),
      }),
    );

    expect(text(failed)).toContain("Failed");
    expect(text(failed)).toContain("Request failed");
    expect(text(failed)).not.toContain("No ranked keywords yet");
    expect(text(empty)).toContain("Empty");
    expect(text(empty)).toContain("Empty result");
    expect(text(empty)).toContain("2026-10-02 00:00 UTC");
    expect(text(budget)).toContain("Budget stop");
    expect(text(budget)).toContain("Stopped by the monthly budget");
    expect(text(mock)).toContain("Simulated");
    expect(text(mock)).toContain("seo agency");
  });

  it("asks to connect Search Console instead of showing an empty Labs quick-wins list", () => {
    const html = markup(
      createElement(KeywordResearch, {
        projectId: "00000000-0000-4000-8000-000000000001",
        domain: "bakemorepies.com",
        competitors: [],
        ranked: null,
        overview: null,
        ideas: null,
        gscProperty: null,
        gscPeriod: null,
        gscRows: [],
        seedKeywords: ["seo agency"],
        businessSummary: "Marketing agency selling local SEO and content for client websites.",
        keywordPlanNote: null,
      }),
    );
    const body = text(html);
    expect(body).toContain("Connect Search Console");
    expect(body).toContain("GOOGLE_CLIENT_ID");
    expect(body).toContain("GOOGLE_CLIENT_SECRET");
    expect(html).toContain("/projects/00000000-0000-4000-8000-000000000001/edit");
    expect(html).not.toContain("/api/gsc/connect");
    expect(body).not.toContain("Run quick wins");
    expect(body).not.toContain("No quick wins yet");
  });

  it("defaults a new project budget to $6 and offers an explicit no cap", () => {
    const html = markup(
      createElement(ProjectForm, {
        action: async () => ({ error: null }),
        submitLabel: "Create project",
      }),
    );
    expect(html).toContain('value="6"');
    expect(text(html)).toContain("Blank saves $6");
    expect(text(html)).toContain("No cap");
  });
});

const PROJECT = "00000000-0000-4000-8000-000000000001";

describe("Pass C research copy", () => {
  it("keeps competitor traffic as a compare view with one Open Traffic button", () => {
    const html = markup(
      createElement(CompetitorResearch, {
        projectId: PROJECT,
        primary: "riverbend.example",
        competitors: ["rival.example"],
        overlap: null,
        traffic: null,
        gap: { error: null, missing: null, weak: null, runId: null },
      }),
    );
    const compare = html.split(">Compare traffic<")[1]?.split(">Keyword overlap<")[0] ?? "";
    expect(compare).not.toContain("<form");
    expect(compare).toContain("btn btn-secondary");
    expect(compare).toContain(`/projects/${PROJECT}/traffic`);
    expect(compare).not.toContain('class="link"');
    const body = text(html);
    expect(body).toContain("No traffic compare yet. Open Traffic to estimate this domain and saved competitors.");
    expect(body).toContain("Save gap");
    expect(body).not.toContain("Estimate traffic");
    expect(body).not.toContain("Traffic, side by side");
    expect(body).not.toContain("Dofollow");
  });

  it("leaves an empty traffic result as one empty state, and names the card Results once rows exist", () => {
    const shared = {
      projectId: PROJECT,
      mode: "prospect" as const,
      primary: "",
      competitors: [],
      marketKey: "2840:en",
      includeCompetitors: false,
      extraDomain: "",
      prospectDomain: "",
      compareDomain: "",
    };
    const emptyHtml = markup(createElement(TrafficResearch, { ...shared, outcome: null }));
    const emptyBody = text(emptyHtml);
    expect(emptyBody).toContain("Traffic");
    expect(emptyBody).not.toContain("Results");
    expect(emptyBody).not.toContain("Domains");
    const formEnd = emptyHtml.indexOf("</section>");
    expect(emptyHtml.indexOf("empty-state")).toBeGreaterThan(formEnd);

    const filled = emptyOutcome("labs.bulk_traffic_estimation", null, {
      rows: [{ target: "bakery.example", organicEtv: 10, organicCount: 2, paidEtv: 0, paidCount: 0 }],
      fetchedAt: "2026-10-02T00:00:00.000Z",
      expiresAt: "2026-10-16T00:00:00.000Z",
      servedFrom: "vendor",
      recorded: true,
      dataSource: "mock",
    });
    const filledHtml = markup(createElement(TrafficResearch, { ...shared, outcome: filled }));
    expect(filledHtml).toContain(">Results<");
    expect(filledHtml).not.toContain(">Domains<");
    expect(text(filledHtml)).toContain("Simulated");
  });

  it("uses Prospects budget copy and does not nest an empty backlink card", () => {
    const html = markup(
      createElement(BacklinkResearch, {
        projectId: PROJECT,
        scope: "prospect",
        initialTarget: "",
        summary: null,
        referring: null,
        links: null,
      }),
    );
    const body = text(html);
    expect(body).toContain("Results stay on the Prospects budget.");
    expect(body).toContain("Link rank is 0–100 (DataForSEO). Not the same as Semrush Authority Score. Cached 14 days.");
    expect(body).not.toContain("this project");
    expect(body).not.toContain("Dofollow");
    const formEnd = html.indexOf("</section>");
    expect(html.indexOf("empty-state")).toBeGreaterThan(formEnd);
  });

  it("labels link rank, spam, and follow without the old jargon", () => {
    const referring = markup(
      createElement(ReferringDomainsTable, {
        rows: [
          {
            domain: "foodandwine.example",
            rank: 71,
            backlinks: 4,
            referringPages: 2,
            backlinksSpamScore: 8,
            brokenBacklinks: 0,
            firstSeen: "2021-03-14T00:00:00.000Z",
          },
        ],
      }),
    );
    expect(referring).toContain(">Link rank<");
    expect(referring).toContain("DataForSEO 0–100 — not Semrush Authority Score");
    expect(referring).toContain(">Spam<");
    expect(referring).toContain('title="Backlink spam score"');
    expect(referring).not.toContain("Spam score");
    expect(referring).not.toContain(">Rank<");

    const links = markup(
      createElement(BacklinksTable, {
        rows: [
          {
            domainFrom: "foodandwine.example",
            urlFrom: "https://foodandwine.example/guides/a-very-long-linking-page",
            urlTo: "https://riverbend.example/order",
            anchor: "weekend pies",
            dofollow: false,
            domainFromRank: 12,
            pageFromRank: 4,
            itemType: "anchor",
            firstSeen: "2021-03-14T00:00:00.000Z",
          },
        ],
      }),
    );
    const linkText = text(links);
    expect(linkText).toContain("No follow");
    expect(linkText).not.toContain("Nofollow");
    expect(linkText).not.toContain("Dofollow");
    expect(links).toContain("truncate-url");
    expect(links).toContain(">Link rank<");
  });

  it("starts Prospects domain on one empty state and labels a leftover example domain", () => {
    const empty = markup(
      createElement(DomainOverview, {
        projectId: PROJECT,
        scope: "prospect",
        initialTarget: "",
        marketKey: "2840:en",
        overview: null,
        history: null,
        pages: null,
        keywords: null,
      }),
    );
    const body = text(empty);
    expect(body).toContain("Results stay on the Prospects budget.");
    expect(body).not.toContain("this project");
    expect(body).not.toContain("12-month history");
    expect(body).not.toContain("Top pages");
    expect((empty.match(/empty-state/g) ?? []).length).toBe(1);

    const example = markup(
      createElement(DomainOverview, {
        projectId: PROJECT,
        scope: "prospect",
        initialTarget: "rival.example",
        marketKey: "2840:en",
        overview: null,
        history: null,
        pages: null,
        keywords: null,
      }),
    );
    expect(text(example)).toContain("Example (simulated)");
  });

  it("keeps the Keywords top-pages empty state outside the form card", () => {
    const html = markup(
      createElement(KeywordResearch, {
        projectId: PROJECT,
        domain: "bakemorepies.com",
        competitors: [],
        ranked: null,
        overview: null,
        ideas: null,
        gscProperty: null,
        gscPeriod: null,
        gscRows: [],
        seedKeywords: ["seo agency"],
        businessSummary: "Marketing agency selling local SEO and content for client websites.",
        keywordPlanNote: null,
      }),
    );
    const top = html.split(">Top pages<")[1]?.split(">Quick wins<")[0] ?? "";
    const sectionEnd = top.indexOf("</section>");
    const emptyAt = top.indexOf("empty-state");
    expect(sectionEnd).toBeGreaterThan(-1);
    expect(emptyAt).toBeGreaterThan(sectionEnd);
  });
});
