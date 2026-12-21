import { describe, expect, it } from "vitest";
import { cacheKey, stableStringify } from "@/lib/cache/key";
import { normalizeDomain, parseKeywordList } from "@/lib/domains";
import { keywordOverviewTask } from "@/lib/dataforseo/tasks";
import { DEFAULT_MARKET } from "@/lib/markets";

describe("cache keys", () => {
  it("ignores object key order", () => {
    const left = cacheKey("labs.keyword_overview", { b: 1, a: { d: 2, c: 3 } });
    const right = cacheKey("labs.keyword_overview", { a: { c: 3, d: 2 }, b: 1 });
    expect(left.hash).toBe(right.hash);
    expect(stableStringify(left.canonical)).toBe(stableStringify(right.canonical));
  });

  it("treats keyword and target lists as sets", () => {
    const left = cacheKey("labs.keyword_overview", { keywords: ["beta", "alpha", "alpha"], location_code: 2840 });
    const right = cacheKey("labs.keyword_overview", { location_code: 2840, keywords: ["alpha", "beta"] });
    expect(left.hash).toBe(right.hash);
    expect(left.canonical).toEqual({ keywords: ["alpha", "beta"], location_code: 2840 });
  });

  it("keeps domain intersection target order", () => {
    const left = cacheKey("labs.domain_intersection", { target1: "a.example", target2: "b.example", intersections: false });
    const right = cacheKey("labs.domain_intersection", { target1: "b.example", target2: "a.example", intersections: false });
    expect(left.hash).not.toBe(right.hash);
  });

  it("builds the same overview task for reordered keywords and www hosts are unrelated", () => {
    const keywords = parseKeywordList("Cabin Rentals,\ncabin rentals\n  river maps", 20);
    const task = keywordOverviewTask({ keywords, market: DEFAULT_MARKET });
    expect(task.keywords).toEqual(["cabin rentals", "river maps"]);
    expect(task.include_clickstream_data).toBe(false);
    expect(normalizeDomain("https://www.Riverbend.example/path")).toBe("riverbend.example");
  });
});
