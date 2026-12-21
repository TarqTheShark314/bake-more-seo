import { describe, expect, it } from "vitest";
import { answerCitations } from "@/lib/aeo/citations";
import { citedDomains, clientCitedPages } from "@/lib/aeo/insights";
import { normalizeLlmResponse } from "@/lib/aeo/normalize";

const base = { prompt: "q", engine: "perplexity" as const, origin: "live" as const, mentioned: true, rankInAnswer: 1, competitorsNamed: [], excerpt: "A long enough answer about local agencies." };

describe("every cited source is counted", () => {
  it("keeps all annotations from an answer", () => {
    const answer = normalizeLlmResponse(
      { status_code: 20000, cost: 0, tasks: [{ status_code: 20000, cost: 0, result: [{ items: [{ type: "message", sections: [{ text: "x", annotations: [{ url: "https://clutch.co/a" }, { url: "https://bakemorepies.com/seo" }, { url: "https://clutch.co/a" }] }] }] }] }] },
      { domain: "bakemorepies.com", competitors: [] },
    );
    expect(answer.citedUrl).toBe("https://bakemorepies.com/seo");
    expect(answer.citedUrls).toEqual(["https://clutch.co/a", "https://bakemorepies.com/seo"]);
  });

  it("counts each source domain once per answer and falls back for old rows", () => {
    const rows = [
      { ...base, citedUrl: "https://bakemorepies.com/seo", citedUrls: ["https://clutch.co/a", "https://bakemorepies.com/seo", "https://clutch.co/b"] },
      { ...base, engine: "claude" as const, citedUrl: "https://clutch.co/c" },
    ];
    const domains = citedDomains(rows, "bakemorepies.com");
    expect(domains.state).toBe("known");
    if (domains.state !== "known") return;
    expect(domains.value).toEqual([
      { domain: "clutch.co", citations: 2, client: false },
      { domain: "bakemorepies.com", citations: 1, client: true },
    ]);
    const pages = clientCitedPages(rows, "bakemorepies.com");
    expect(pages.state === "known" && pages.value).toEqual([{ url: "https://bakemorepies.com/seo", citations: 1 }]);
    expect(answerCitations({ citedUrl: "https://a.example/", citedUrls: [] })).toEqual(["https://a.example/"]);
    expect(answerCitations({ citedUrl: null })).toEqual([]);
  });
});
