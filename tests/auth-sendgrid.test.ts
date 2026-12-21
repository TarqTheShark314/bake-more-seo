import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EMAIL_SIGN_IN_DISABLED, requestMagicLink } from "@/lib/auth/service";
import { createMemoryAuthStore, setAuthStore } from "@/lib/auth/store";
import { applyTestAuthEnv, clearTestAuth } from "./support/auth";

describe("password sign-in does not call SendGrid", () => {
  beforeEach(() => {
    applyTestAuthEnv();
    setAuthStore(createMemoryAuthStore());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    clearTestAuth();
  });

  it("returns the disabled message without a network call", async () => {
    const fetchImpl = vi.fn();
    vi.stubGlobal("fetch", fetchImpl);
    const result = await requestMagicLink({ email: "ada@bakemorepies.com", ip: "203.0.113.40", now: 5_000 });
    expect(result).toEqual({ ok: false, error: EMAIL_SIGN_IN_DISABLED });
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
