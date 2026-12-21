import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { readBootstrapPassword } from "@/lib/auth/bootstrap";

describe("set-password script", () => {
  it("reads the password from NEW_PASSWORD or stdin and never from argv", () => {
    expect(readBootstrapPassword({ envPassword: "correct-horse-battery", stdin: "other-password-value", stdinIsTTY: false })).toEqual({
      ok: true,
      password: "correct-horse-battery",
    });
    expect(readBootstrapPassword({ envPassword: "", stdin: "piped-horse-battery\n", stdinIsTTY: false })).toEqual({
      ok: true,
      password: "piped-horse-battery",
    });
    expect(readBootstrapPassword({ envPassword: undefined, stdin: null, stdinIsTTY: true })).toEqual({
      ok: false,
      error: "Set NEW_PASSWORD with read -rs, or pipe the password on stdin.",
    });
    const source = readFileSync("scripts/set-password.ts", "utf8");
    expect(source).toContain("NEW_PASSWORD");
    expect(source).toContain("process.argv[2]");
    expect(source).not.toContain("process.argv[3]");
    expect(source).not.toContain("console.log(password");
    expect(source).not.toContain("console.log(process.env.NEW_PASSWORD");
    expect(source).not.toContain("console.error(password");
  });
});
