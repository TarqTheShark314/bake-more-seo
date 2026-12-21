import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("content security policy", () => {
  it("keeps form posts on this site because Google and Asana are not form targets", () => {
    const config = readFileSync("next.config.ts", "utf8");
    expect(config).toContain("form-action 'self'");
    const connect = readFileSync("src/components/gsc-connect.tsx", "utf8");
    expect(connect).toContain("href={`/api/gsc/connect?projectId=${projectId}`}");
    const gscActions = readFileSync("src/app/actions/gsc.ts", "utf8");
    expect(gscActions).not.toMatch(/redirect\(\s*[`'"]https?:/);
    const asana = readFileSync("src/lib/audits/asana.ts", "utf8");
    expect(asana).toContain('fetchImpl("https://app.asana.com/api/1.0/tasks"');
    expect(asana).not.toContain("redirect(");
  });
});
