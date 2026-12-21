import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("migration journal order", () => {
  it("keeps when timestamps strictly increasing, with 0026 after 0025", () => {
    const journal = JSON.parse(readFileSync("drizzle/meta/_journal.json", "utf8")) as {
      entries: Array<{ idx: number; when: number; tag: string }>;
    };
    const entries = journal.entries;
    for (let index = 1; index < entries.length; index += 1) {
      expect(entries[index]!.when).toBeGreaterThan(entries[index - 1]!.when);
    }
    const claims = entries.find((entry) => entry.tag === "0025_aeo_engine_claims");
    const ledger = entries.find((entry) => entry.tag === "0026_spend_ledger");
    expect(claims).toMatchObject({ idx: 25, when: 1795800000000 });
    expect(ledger).toMatchObject({ idx: 26, when: 1795900000000 });
  });
});
