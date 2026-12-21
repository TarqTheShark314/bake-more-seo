import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { consumeMagicLink, EMAIL_SIGN_IN_DISABLED, requestMagicLink } from "@/lib/auth/service";
import { createMemoryAuthStore, setAuthStore, type MemoryAuthStore } from "@/lib/auth/store";
import { applyTestAuthEnv, clearTestAuth } from "./support/auth";

describe("email sign-in disabled", () => {
  let store: MemoryAuthStore;

  beforeEach(() => {
    applyTestAuthEnv();
    store = createMemoryAuthStore();
    setAuthStore(store);
  });

  afterEach(() => {
    clearTestAuth();
    vi.unstubAllGlobals();
  });

  it("does not mint a session from a magic-link request or a verify token", async () => {
    const fetchImpl = vi.fn();
    vi.stubGlobal("fetch", fetchImpl);
    const requested = await requestMagicLink({ email: "ada@bakemorepies.com", ip: "203.0.113.20", now: 1_000 });
    const consumed = await consumeMagicLink({ token: "raw-token", ip: "203.0.113.20", now: 1_000 });
    expect(requested).toEqual({ ok: false, error: EMAIL_SIGN_IN_DISABLED });
    expect(consumed).toEqual({ ok: false, error: EMAIL_SIGN_IN_DISABLED });
    expect(store.sessionCount()).toBe(0);
    expect(store.userCount()).toBe(0);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("renders a disabled verify page and does not post a token", () => {
    const pageSource = readFileSync("src/app/(auth)/auth/verify/page.tsx", "utf8");
    expect(pageSource).toContain("EMAIL_SIGN_IN_DISABLED");
    expect(pageSource).toContain("Email sign-in is disabled");
    expect(pageSource).toContain('referrer: "no-referrer"');
    expect(pageSource).not.toContain("consumeMagicLink");
    expect(pageSource).not.toContain("finishSignIn");
    expect(pageSource).not.toContain("insertSession");
    expect(pageSource).not.toContain("type=\"submit\"");
    const actions = readFileSync("src/app/actions/auth.ts", "utf8");
    expect(actions).not.toContain("consumeMagicLink");
    expect(actions).not.toContain("requestMagicLink");
  });
});
