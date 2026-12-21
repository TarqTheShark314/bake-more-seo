import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("migration 0023", () => {
  const sql = readFileSync("drizzle/0023_report_share_versions.sql", "utf8");
  const journal = readFileSync("drizzle/meta/_journal.json", "utf8");

  it("allows reserved spend, keeps the monthly report unique index, and adds a physical location", () => {
    expect(sql).toContain("cost_state" + " = 'reserved'");
    expect(sql).toContain("api_spend_cost_state_check");
    expect(sql).not.toContain("DROP INDEX \"monthly_reports_project_period\"");
    expect(sql).toContain("CREATE TABLE \"monthly_report_shares\"");
    expect(sql).toContain("has_physical_location");
    expect(sql).toContain("physical_city");
    expect(journal).toContain("0022_rank_serp_top");
    expect(journal).toContain("0023_report_share_versions");
    expect(journal).not.toContain("0022_report_share_versions");
  });
});
