import { describe, expect, it } from "vitest";
import { canonicalizeUrl, isSkippedStorePath, repairDoubleQuery } from "@/lib/audits/url";
import { siteHealthScore } from "@/lib/audits/health";
import { averageSiteHealth } from "@/lib/portfolio/metrics";

describe("audit crawl URL scope", () => {
  it("strips tracking parameters and repairs a second question mark before queueing", () => {
    const raw = "https://shop.example/products/brisket?region_country=US?return_url=/cart&_pos=1&_psq=beef&utm_source=google&srsltid=abc";
    expect(repairDoubleQuery(raw)).toBe(
      "https://shop.example/products/brisket?region_country=US&return_url=/cart&_pos=1&_psq=beef&utm_source=google&srsltid=abc",
    );
    expect(canonicalizeUrl(raw)).toBe("https://shop.example/products/brisket?region_country=US&return_url=%2Fcart");
  });

  it("skips Shopify cart, account, authentication, and policy URLs", () => {
    expect(isSkippedStorePath("https://shop.example/cart")).toBe(true);
    expect(isSkippedStorePath("https://shop.example/account/login")).toBe(true);
    expect(isSkippedStorePath("https://shop.example/customer_authentication/login")).toBe(true);
    expect(isSkippedStorePath("https://shop.example/policies/privacy-policy")).toBe(true);
    expect(isSkippedStorePath("https://shop.example/products/brisket")).toBe(false);
  });
});

describe("site health curve", () => {
  it("stays above zero for a large issue list and leaves unaudited projects out of the average", () => {
    const riverbend = siteHealthScore(
      Array.from({ length: 930 }, () => ({ code: "missing_h1", severity: "medium" as const, status: "open" })),
      421,
    );
    expect(riverbend).toBeGreaterThan(1);
    expect(riverbend).toBeLessThan(100);
    const average = averageSiteHealth([riverbend, null, siteHealthScore([], 20)]);
    expect(average).not.toBeNull();
    expect(average).toBeGreaterThan(riverbend);
  });
});
