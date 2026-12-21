import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearPassword } from "@/lib/auth/bootstrap";
import { CLAIM_IP_LIMIT, CLAIM_IP_WINDOW_MS, PASSWORD_EMAIL_LIMIT, RATE_WINDOW_MS } from "@/lib/auth/constants";
import { hashToken } from "@/lib/auth/crypto";
import { ACCOUNT_EXISTS_ERROR, changePassword, claimPassword, PASSWORD_DOMAIN_ERROR, PASSWORD_GENERIC_ERROR, signInWithPassword } from "@/lib/auth/service";
import { createMemoryAuthStore, setAuthStore, type MemoryAuthStore } from "@/lib/auth/store";
import { applyTestAuthEnv, clearTestAuth, TEST_AUTH_SECRET } from "./support/auth";

const PASSWORD = "correct-horse-battery";
const NEXT = "another-horse-battery";

describe("first password claim", () => {
  let store: MemoryAuthStore;

  beforeEach(() => {
    applyTestAuthEnv();
    store = createMemoryAuthStore();
    setAuthStore(store);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    clearTestAuth();
  });

  it("sets the hash, opens a session, and logs the claim without the password", async () => {
    const logs: string[] = [];
    vi.spyOn(console, "info").mockImplementation((message?: unknown) => {
      logs.push(String(message));
    });
    const now = 1_000;
    const claimed = await claimPassword({
      email: "Ada@BakeMorePies.com",
      password: PASSWORD,
      confirm: PASSWORD,
      ip: "203.0.113.10",
      now,
    });
    expect(claimed.ok).toBe(true);
    if (!claimed.ok) return;
    expect(claimed.user.email).toBe("ada@bakemorepies.com");
    expect(store.sessionCount()).toBe(1);
    const line = logs.find((entry) => entry.startsWith("auth claim ")) ?? "";
    expect(line).toContain("email=ada@bakemorepies.com");
    expect(line).toContain("ip=203.0.113.10");
    expect(line).toContain(`at=${new Date(now).toISOString()}`);
    expect(line).toContain("outcome=claimed");
    expect(line).not.toContain(PASSWORD);
    expect((await store.readLoginLock("password-ip:203.0.113.10", now)).failures).toBe(1);
    expect((await store.readLoginLock("claim:203.0.113.10", now)).failures).toBe(1);
  });

  it("rejects a second claim with the generic error and keeps the first password", async () => {
    const first = await claimPassword({
      email: "ada@bakemorepies.com",
      password: PASSWORD,
      confirm: PASSWORD,
      ip: "203.0.113.11",
      now: 2_000,
    });
    expect(first.ok).toBe(true);
    const second = await claimPassword({
      email: "ada@bakemorepies.com",
      password: NEXT,
      confirm: NEXT,
      ip: "203.0.113.12",
      now: 3_000,
    });
    expect(second).toEqual({ ok: false, error: ACCOUNT_EXISTS_ERROR });
    const signedIn = await signInWithPassword({
      email: "ada@bakemorepies.com",
      password: PASSWORD,
      ip: "203.0.113.13",
      now: 4_000,
    });
    expect(signedIn.ok).toBe(true);
    const other = await signInWithPassword({
      email: "ada@bakemorepies.com",
      password: NEXT,
      ip: "203.0.113.14",
      now: 5_000,
    });
    expect(other).toEqual({ ok: false, error: PASSWORD_GENERIC_ERROR });
    expect((await store.readLoginLock("claim:203.0.113.12", 3_000)).failures).toBe(0);
    expect((await store.readLoginLock("claim:203.0.113.11", 3_000)).failures).toBe(1);
  });

  it("uses the generic error for a disallowed domain and does not create a user", async () => {
    const logs: string[] = [];
    vi.spyOn(console, "info").mockImplementation((message?: unknown) => {
      logs.push(String(message));
    });
    const result = await claimPassword({
      email: "ada@gmail.com",
      password: PASSWORD,
      confirm: PASSWORD,
      ip: "203.0.113.15",
      now: 6_000,
    });
    expect(result).toEqual({ ok: false, error: PASSWORD_DOMAIN_ERROR });
    expect(store.userCount()).toBe(0);
    expect(store.sessionCount()).toBe(0);
    expect((await store.readLoginLock("claim:203.0.113.15", 6_000)).failures).toBe(0);
    const line = logs.find((entry) => entry.includes("reason=disallowed-domain")) ?? "";
    expect(line).toContain("email=ada@gmail.com");
    expect(line).toContain("outcome=rejected");
    expect(line).not.toContain(PASSWORD);
  });

  it("logs a mismatched confirmation and does not count it as a claim", async () => {
    const logs: string[] = [];
    vi.spyOn(console, "info").mockImplementation((message?: unknown) => {
      logs.push(String(message));
    });
    const result = await claimPassword({
      email: "ada@bakemorepies.com",
      password: PASSWORD,
      confirm: "not-the-same-phrase",
      ip: "203.0.113.16",
      now: 6_500,
    });
    expect(result).toEqual({ ok: false, error: "Those passwords do not match." });
    expect((await store.readLoginLock("claim:203.0.113.16", 6_500)).failures).toBe(0);
    const line = logs.find((entry) => entry.includes("reason=mismatch")) ?? "";
    expect(line).toContain("email=ada@bakemorepies.com");
    expect(line).toContain("outcome=rejected");
    expect(line).not.toContain(PASSWORD);
    expect(line).not.toContain("not-the-same-phrase");
  });

  it("rate limits claim attempts on the mailbox", async () => {
    for (let n = 0; n < PASSWORD_EMAIL_LIMIT; n += 1) {
      const result = await claimPassword({
        email: "ada@bakemorepies.com",
        password: PASSWORD,
        confirm: "not-the-same-phrase",
        ip: `203.0.113.${20 + n}`,
        now: 7_000 + n,
      });
      expect(result).toEqual({ ok: false, error: "Those passwords do not match." });
    }
    const blocked = await claimPassword({
      email: "ada@bakemorepies.com",
      password: PASSWORD,
      confirm: PASSWORD,
      ip: "203.0.113.30",
      now: 8_000,
    });
    expect(blocked).toEqual({ ok: false, error: "Too many attempts. Try again in 15 minutes." });
    expect(store.sessionCount()).toBe(0);
    expect(store.userCount()).toBe(0);
  });

  it("lets a signed-in user change the password and revokes the other session", async () => {
    const claimed = await claimPassword({
      email: "ada@partneragency.com",
      password: PASSWORD,
      confirm: PASSWORD,
      ip: "203.0.113.40",
      now: 9_000,
    });
    expect(claimed.ok).toBe(true);
    if (!claimed.ok) return;
    await store.insertSession({
      userId: claimed.user.id,
      tokenHash: hashToken("other-session", TEST_AUTH_SECRET),
      expiresAt: 20_000,
      now: 9_000,
    });
    const changed = await changePassword({
      sessionToken: claimed.sessionToken,
      currentPassword: PASSWORD,
      nextPassword: NEXT,
      now: 10_000,
    });
    expect(changed).toEqual({ ok: true });
    expect(await store.readSession(hashToken("other-session", TEST_AUTH_SECRET), 10_000)).toBeNull();
    expect(await store.readSession(hashToken(claimed.sessionToken, TEST_AUTH_SECRET), 10_000)).not.toBeNull();
  });

  it("logs a rejected claim and stops a sixth claim from the same IP", async () => {
    const logs: string[] = [];
    vi.spyOn(console, "info").mockImplementation((message?: unknown) => {
      logs.push(String(message));
    });
    const ip = "198.51.100.77";
    const now = 20_000;
    for (let n = 0; n < CLAIM_IP_LIMIT; n += 1) {
      const result = await claimPassword({
        email: `cap${n}@bakemorepies.com`,
        password: PASSWORD,
        confirm: PASSWORD,
        ip,
        now: now + n,
      });
      expect(result.ok).toBe(true);
    }
    expect((await store.readLoginLock(`password-ip:${ip}`, now)).failures).toBe(CLAIM_IP_LIMIT);
    const blocked = await claimPassword({
      email: "capped@bakemorepies.com",
      password: PASSWORD,
      confirm: PASSWORD,
      ip,
      now: now + CLAIM_IP_LIMIT,
    });
    expect(blocked).toEqual({ ok: false, error: "Too many attempts. Try again in 24 hours." });
    expect(store.userCount()).toBe(CLAIM_IP_LIMIT);
    expect((await store.readLoginLock(`claim:${ip}`, now)).failures).toBe(CLAIM_IP_LIMIT);
    const line = logs.find((entry) => entry.includes("email=capped@bakemorepies.com")) ?? "";
    expect(line).toContain("outcome=rejected");
    expect(line).toContain("reason=rate-limited");
    expect(line).not.toContain(PASSWORD);

    const taken = await claimPassword({
      email: "cap0@bakemorepies.com",
      password: NEXT,
      confirm: NEXT,
      ip: "198.51.100.78",
      now: now + 100,
    });
    expect(taken).toEqual({ ok: false, error: ACCOUNT_EXISTS_ERROR });
    const rejected = logs.find((entry) => entry.includes("reason=already-claimed")) ?? "";
    expect(rejected).toContain("email=cap0@bakemorepies.com");
    expect(rejected).not.toContain(NEXT);
    expect((await store.readLoginLock("claim:198.51.100.78", now)).failures).toBe(0);
  });

  it("keeps the claim cap after the 15 minute purge and drops a claim row after 24 hours", async () => {
    const ip = "198.51.100.90";
    const now = 30_000;
    for (let n = 0; n < CLAIM_IP_LIMIT; n += 1) {
      const result = await claimPassword({
        email: `purge${n}@bakemorepies.com`,
        password: PASSWORD,
        confirm: PASSWORD,
        ip,
        now: now + n,
      });
      expect(result.ok).toBe(true);
    }
    const later = now + 16 * 60 * 1000;
    await store.purgeExpired(later, RATE_WINDOW_MS);
    expect((await store.readLoginLock(`password-ip:${ip}`, later)).failures).toBe(0);
    expect((await store.readLoginLock(`claim:${ip}`, later)).failures).toBe(CLAIM_IP_LIMIT);
    const blocked = await claimPassword({
      email: "purge-blocked@bakemorepies.com",
      password: PASSWORD,
      confirm: PASSWORD,
      ip,
      now: later,
    });
    expect(blocked).toEqual({ ok: false, error: "Too many attempts. Try again in 24 hours." });
    expect(store.userCount()).toBe(CLAIM_IP_LIMIT);
    expect((await store.readLoginLock(`claim:${ip}`, later)).failures).toBe(CLAIM_IP_LIMIT);

    const aged = now + CLAIM_IP_WINDOW_MS + 60_000;
    await store.purgeExpired(aged, RATE_WINDOW_MS);
    expect((await store.readLoginLock(`claim:${ip}`, aged)).failures).toBe(0);
  });

  it("clears a claimed password and its lockout so the address can be claimed again", async () => {
    const email = "ada@bakemorepies.com";
    const claimed = await claimPassword({
      email,
      password: PASSWORD,
      confirm: PASSWORD,
      ip: "203.0.113.41",
      now: 11_000,
    });
    expect(claimed.ok).toBe(true);
    if (!claimed.ok) return;
    for (let n = 0; n < 3; n += 1) {
      await store.claimLoginAttempt(`password-email:${email}`, 12_000, PASSWORD_EMAIL_LIMIT, RATE_WINDOW_MS);
    }
    const cleared = await clearPassword({ email, now: 13_000 });
    expect(cleared).toEqual({ ok: true, email });
    expect(await store.readSession(hashToken(claimed.sessionToken, TEST_AUTH_SECRET), 13_000)).toBeNull();
    expect((await store.readLoginLock(`password-email:${email}`, 13_000)).failures).toBe(0);
    const again = await claimPassword({
      email,
      password: NEXT,
      confirm: NEXT,
      ip: "203.0.113.42",
      now: 14_000,
    });
    expect(again.ok).toBe(true);
  });
});
