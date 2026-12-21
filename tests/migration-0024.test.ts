import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("migration 0024", () => {
  const sql = readFileSync("drizzle/0024_project_brand_terms.sql", "utf8");
  const journal = readFileSync("drizzle/meta/_journal.json", "utf8");

  it("adds brand columns with defaults after 0022 and leaves 0023 for the share-link migration", () => {
    expect(sql).toContain("brand_terms");
    expect(sql).toContain("competitor_brand_terms");
    expect(sql).toContain("DEFAULT '{}'::text[]");
    expect(sql).not.toContain("DROP ");
    expect(journal).toContain("0022_rank_serp_top");
    expect(journal).toContain("0024_project_brand_terms");
    expect(journal).not.toContain("0022_project_brand_terms");
  });
});