import { describe, expect, it } from "vitest";
import { toxicReview } from "@/lib/backlinks/disavow";

describe("backlink labels", () => {
  it("builds the toxic review from referring-domain spam scores when the spam cache is empty", () => {
    const review = toxicReview({
      spamRows: [],
      referring: [
        { domain: "clean.example", spamScore: 10 },
        { domain: "risky.example", spamScore: 70 },
        { domain: "unknown.example", spamScore: null },
      ],
      decisions: [],
    });
    expect(review.scoresStored).toBe(true);
    expect(review.rows.map((row) => row.domain)).toEqual(["risky.example"]);
    expect(review.rows[0]?.toxic).toBe(true);
  });

  it("says no scores are stored when neither source has a score", () => {
    const review = toxicReview({ spamRows: [], referring: [{ domain: "plain.example", spamScore: null }], decisions: [] });
    expect(review.scoresStored).toBe(false);
    expect(review.rows).toEqual([]);
  });
});
