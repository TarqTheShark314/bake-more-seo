import { describe, expect, it } from "vitest";
import { normalizeLlmResponse, sourceUrl } from "@/lib/aeo/normalize";

const redirect = "https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQabc";

function geminiAnswer(annotations: Array<{ url: string; title?: string }>) {
  return {
    status_code: 20000,
    cost: 0.01,
    tasks: [{ status_code: 20000, cost: 0.01, result: [{ items: [{ type: "message", sections: [{ text: "Agencies to consider.", annotations }] }] }] }],
  };
}

describe("Gemini grounding citations", () => {
  it("cites the source domain named in the title, not Google's redirect", () => {
    expect(sourceUrl(redirect, "clutch.co")).toBe("https://clutch.co/");
    expect(sourceUrl(redirect, "www.BakeMorePies.com")).toBe("https://bakemorepies.com/");
    expect(sourceUrl(redirect, "Best agencies in Tampa")).toBe(redirect);
    expect(sourceUrl(redirect, undefined)).toBe(redirect);
    expect(sourceUrl("https://clutch.co/agencies", "something.else")).toBe("https://clutch.co/agencies");
  });

  it("counts the client as cited when Gemini's redirect points at its domain", () => {
    const answer = normalizeLlmResponse(
      geminiAnswer([{ url: redirect, title: "clutch.co" }, { url: `${redirect}2`, title: "bakemorepies.com" }]),
      { domain: "bakemorepies.com", competitors: ["clutch.co"] },
    );
    expect(answer.citedUrl).toBe("https://bakemorepies.com/");
    expect(answer.rankInAnswer).toBe(2);
    expect(answer.mentioned).toBe(true);
    expect(answer.competitorsNamed).toEqual(["clutch.co"]);
  });
});
