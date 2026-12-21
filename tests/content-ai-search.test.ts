import { describe, expect, it } from "vitest";
import { scoreAiSearch } from "@/lib/content/ai-search";

describe("AI-search draft score", () => {
  it("leaves an empty draft unknown", () => {
    const score = scoreAiSearch({ title: "", body: "  ", keyword: "soil test" });
    expect(score.state).toBe("unknown");
    expect(score).not.toHaveProperty("score", 0);
  });

  it("scores a direct answer with a question, a list, and the keyword", () => {
    const score = scoreAiSearch({
      title: "Soil test timing",
      keyword: "soil test",
      body: [
        "A soil test shows what the bed needs before anything else is added to the garden this season and the next one after that.",
        "",
        "How often should I run a soil test?",
        "",
        "- Take a sample from several spots in the bed",
        "- Send it to the lab and wait for the sheet",
        "",
        "The rest of the note stays on the sample depth, the lab form, the season, and the way the result is read in the garden.",
      ].join("\n"),
    });
    expect(score.state).toBe("known");
    if (score.state !== "unknown") {
      expect(score.checks.find((check) => check.id === "stuffing")?.state).toBe("fail");
      expect(score.score).toBe(80);
    }
  });

  it("does not score the keyword check when no keyword is saved", () => {
    const score = scoreAiSearch({
      title: "Notes",
      keyword: null,
      body: "The opening sentence explains the work.\n\nHow does this work?\n\n- One step",
    });
    expect(score.state).toBe("partial");
    if (score.state !== "unknown") {
      expect(score.checks.find((check) => check.id === "keyword")?.state).toBe("unknown");
      expect(score.score).toBeGreaterThan(0);
    }
  });
});
