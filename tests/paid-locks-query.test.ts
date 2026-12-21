import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { PAID_CALL_LOCK_ROWS_SQL, PAID_CALL_LOCKS_BY_PROJECT_SQL } from "@/lib/cost/paid-locks";

describe("paid_call_locks inventory", () => {
  it("is a pair of read-only selects grouped and listed per project", () => {
    for (const statement of [PAID_CALL_LOCKS_BY_PROJECT_SQL, PAID_CALL_LOCK_ROWS_SQL]) {
      expect(statement.trim().toLowerCase().startsWith("select")).toBe(true);
      expect(statement).toContain("paid_call_locks");
      expect(statement).toContain("project_id");
      expect(statement.toLowerCase()).not.toMatch(/\b(insert|update|delete|drop|alter|truncate)\b/);
    }
    expect(PAID_CALL_LOCKS_BY_PROJECT_SQL).toContain("group by project_id");
    const script = readFileSync(path.resolve(__dirname, "../scripts/list-paid-locks.ts"), "utf8");
    expect(script).toContain("Pass --execute");
    expect(script).toContain("PAID_CALL_LOCKS_BY_PROJECT_SQL");
    expect(script).toContain('begin("read only"');
  });
});