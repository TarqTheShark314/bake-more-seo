import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { bootstrapPassword } from "@/lib/auth/bootstrap";
import { PASSWORD_EMAIL_LIMIT, PASSWORD_IP_LIMIT, PASSWORD_LOCKOUT_BASE_MS, PASSWORD_LOCKOUT_MAX_MS, RATE_WINDOW_MS } from "@/lib/auth/constants";
import { hashToken } from "@/lib/auth/crypto";
import { isLockActive, lockoutDelayMs } from "@/lib/auth/lockout";
import { hashPassword, passwordPolicy, verifyPassword } from "@/lib/auth/password";
import {
  CURRENT_PASSWORD_ERROR,
  EMAIL_SIGN_IN_DISABLED,
  NO_PASSWORD_ERROR,
  PASSWORD_DOMAIN_ERROR,
  PASSWORD_GENERIC_ERROR,
  PASSWORD_MIGRATION_ERROR,
  changePassword,
  consumeMagicLink,
  readSessionUser,
  requestMagicLink,
  signInWithPassword,
} from "@/lib/auth/service";
import { createMemoryAuthStore, setAuthStore, type MemoryAuthStore } from "@/lib/auth/store";
import { applyTestAuthEnv, clearTestAuth, TEST_AUTH_SECRET } from "./support/auth";

const PASSWORD = "correct-horse-battery";

describe("password hashing", () => {
  it("stores an argon2id hash and rejects a different password", async () => {
    const encoded = await hashPassword(PASSWORD);
    expect(encoded.startsWith("$argon2id$")).toBe(true);
    expect(encoded).not.toContain(PASSWORD);
    expect(await verifyPassword(PASSWORD, encoded)).toBe(true);
    expect(await verifyPassword("another-horse-battery", encoded)).toBe(false);
    expect(await verifyPassword(PASSWORD, "not-a-hash")).toBe(false);
  });

  it("requires 12 characters and rejects a common password", () => {
    const list = readFileSync("src/lib/auth/common-passwords.ts", "utf8");
    expect(list.split("\n").length).toBeGreaterThan(1000);
    expect(passwordPolicy("short-pass")).toEqual({ ok: false, error: "Use at least 12 characters." });
    expect(passwordPolicy("password1234")).toEqual({ ok: false, error: "That password is too common." });
    expect(passwordPolicy("Password1234").ok).toBe(false);
    expect(passwordPolicy(PASSWORD).ok).toBe(true);
  });
});

describe("password sign-in", () => {
  let store: MemoryAuthStore;

  beforeEach(() => {
    applyTestAuthEnv();
    store = createMemoryAuthStore();
    setAuthStore(store);
  });

  afterEach(() => {
    clearTestAuth();
  });

  async function setPassword(email: string, password = PASSWORD, now = 1_000) {
    const user = await store.upsertVerifiedUser(email, now);
    await store.setPasswordHash(user.id, await hashPassword(password), now);
    return user;
  }

  it("uses one error for a wrong password and for an address with no account", async () => {
    await setPassword("ada@bakemorepies.com");
    const wrong = await signInWithPassword({
      email: "ada@bakemorepies.com",
      password: "incorrect-horse",
      ip: "203.0.113.1",
      now: 2_000,
    });
    const missing = await signInWithPassword({
      email: "bea@bakemorepies.com",
      password: "incorrect-horse",
      ip: "203.0.113.2",
      now: 2_000,
    });
    await store.upsertVerifiedUser("cy@bakemorepies.com", 2_000);
    const noPassword = await signInWithPassword({
      email: "cy@bakemorepies.com",
      password: "incorrect-horse",
      ip: "203.0.113.3",
      now: 2_000,
    });
    expect(wrong).toEqual({ ok: false, error: PASSWORD_GENERIC_ERROR });
    expect(missing).toEqual(wrong);
    expect(noPassword).toEqual(wrong);
    expect(PASSWORD_GENERIC_ERROR).not.toContain("incorrect-horse");
    expect(store.sessionCount()).toBe(0);
  });

  it("locks the mailbox after repeated failures and backs off", async () => {
    await setPassword("ada@bakemorepies.com");
    for (let n = 0; n < PASSWORD_EMAIL_LIMIT; n += 1) {
      const result = await signInWithPassword({
        email: `ada+box${n}@bakemorepies.com`,
        password: "incorrect-horse",
        ip: `203.0.113.${10 + n}`,
        now: 3_000 + n,
      });
      expect(result).toEqual({ ok: false, error: PASSWORD_GENERIC_ERROR });
    }
    const locked = await signInWithPassword({
      email: "ada+other@bakemorepies.com",
      password: "incorrect-horse",
      ip: "203.0.113.19",
      now: 3_100,
    });
    expect(locked).toEqual({ ok: false, error: "Too many attempts. Try again in 15 minutes." });
    const during = await signInWithPassword({
      email: "ada@bakemorepies.com",
      password: PASSWORD,
      ip: "203.0.113.20",
      now: 3_200,
    });
    expect(during).toEqual({ ok: false, error: "Too many attempts. Try again in 30 minutes." });
    expect(store.sessionCount()).toBe(0);

    const after = await signInWithPassword({
      email: "ada@bakemorepies.com",
      password: PASSWORD,
      ip: "203.0.113.21",
      now: 3_200 + PASSWORD_LOCKOUT_BASE_MS * 2 + 1,
    });
    expect(after.ok).toBe(true);
  });

  it("locks an IP and does not reveal whether the email exists", async () => {
    await setPassword("ada@bakemorepies.com");
    const now = 4_000;
    for (let n = 0; n < PASSWORD_IP_LIMIT; n += 1) {
      await store.claimLoginAttempt("password-ip:198.51.100.8", now, PASSWORD_IP_LIMIT, RATE_WINDOW_MS);
    }
    const blocked = await signInWithPassword({
      email: "ada@bakemorepies.com",
      password: PASSWORD,
      ip: "198.51.100.8",
      now,
    });
    const unknown = await signInWithPassword({
      email: "nobody@bakemorepies.com",
      password: PASSWORD,
      ip: "198.51.100.8",
      now,
    });
    expect(blocked).toEqual({ ok: false, error: "Too many attempts. Try again in 15 minutes." });
    expect(unknown).toEqual({ ok: false, error: "Too many attempts. Try again in 30 minutes." });
    if (!blocked.ok && !unknown.ok) {
      expect(blocked.error).not.toContain("ada@");
      expect(unknown.error).not.toContain("nobody");
    }
    expect(store.sessionCount()).toBe(0);
  });

  it("doubles the lockout and caps it", () => {
    expect(lockoutDelayMs(PASSWORD_EMAIL_LIMIT, PASSWORD_EMAIL_LIMIT)).toBeNull();
    expect(lockoutDelayMs(PASSWORD_EMAIL_LIMIT + 1, PASSWORD_EMAIL_LIMIT)).toBe(PASSWORD_LOCKOUT_BASE_MS);
    expect(lockoutDelayMs(PASSWORD_EMAIL_LIMIT + 2, PASSWORD_EMAIL_LIMIT)).toBe(PASSWORD_LOCKOUT_BASE_MS * 2);
    expect(lockoutDelayMs(PASSWORD_EMAIL_LIMIT + 30, PASSWORD_EMAIL_LIMIT)).toBe(PASSWORD_LOCKOUT_MAX_MS);
    expect(isLockActive(5_000, 4_000)).toBe(true);
    expect(isLockActive(5_000, 5_000)).toBe(false);
  });

  it("keeps an active lock across the rate window, then starts the count over", async () => {
    const bucket = "password-email:ada@bakemorepies.com";
    const now = 8_000;
    for (let n = 0; n < PASSWORD_EMAIL_LIMIT + 2; n += 1) {
      await store.claimLoginAttempt(bucket, now, PASSWORD_EMAIL_LIMIT, RATE_WINDOW_MS);
    }
    await store.purgeExpired(now + RATE_WINDOW_MS, RATE_WINDOW_MS);
    const held = await store.readLoginLock(bucket, now + RATE_WINDOW_MS);
    expect(held.failures).toBe(PASSWORD_EMAIL_LIMIT + 2);
    expect(held.lockedUntil).toBe(now + PASSWORD_LOCKOUT_BASE_MS * 2);

    const resetAt = now + PASSWORD_LOCKOUT_BASE_MS * 2;
    const reset = await store.claimLoginAttempt(bucket, resetAt, PASSWORD_EMAIL_LIMIT, RATE_WINDOW_MS);
    expect(reset.failures).toBe(1);
    expect(reset.lockedUntil).toBeNull();
  });

  it("clears the IP bucket when sign-in succeeds and uses one error for a disallowed domain", async () => {
    await setPassword("ada@bakemorepies.com");
    const ip = "198.51.100.50";
    const now = 50_000;
    for (let n = 0; n < PASSWORD_IP_LIMIT - 1; n += 1) {
      const result = await signInWithPassword({ email: `nope${n}@gmail.com`, password: "incorrect-horse", ip, now });
      expect(result).toEqual({ ok: false, error: PASSWORD_DOMAIN_ERROR });
    }
    const signedIn = await signInWithPassword({ email: "ada@bakemorepies.com", password: PASSWORD, ip, now: now + 1 });
    expect(signedIn.ok).toBe(true);
    for (let n = 0; n < PASSWORD_IP_LIMIT - 1; n += 1) {
      const result = await signInWithPassword({ email: `later${n}@gmail.com`, password: "incorrect-horse", ip, now: now + 2 });
      expect(result).toEqual({ ok: false, error: PASSWORD_DOMAIN_ERROR });
    }
  });

  it("drops a stale lockout row and keeps one whose lock is still active", async () => {
    await store.claimLoginAttempt("password-ip:203.0.113.60", 0, PASSWORD_IP_LIMIT, RATE_WINDOW_MS);
    await store.purgeExpired(RATE_WINDOW_MS, RATE_WINDOW_MS);
    expect(store.lockoutCount()).toBe(0);
  });

  it("changes a password only with the current one and revokes other sessions", async () => {
    const user = await setPassword("ada@bakemorepies.com");
    const now = 9_000;
    const currentHash = hashToken("current-session", TEST_AUTH_SECRET);
    const otherHash = hashToken("other-session", TEST_AUTH_SECRET);
    await store.insertSession({ userId: user.id, tokenHash: currentHash, expiresAt: now + 50_000, now });
    await store.insertSession({ userId: user.id, tokenHash: otherHash, expiresAt: now + 50_000, now });

    const wrong = await changePassword({
      sessionToken: "current-session",
      currentPassword: "incorrect-horse",
      nextPassword: "a-brand-new-secret",
      now,
    });
    expect(wrong).toEqual({ ok: false, error: CURRENT_PASSWORD_ERROR });
    expect(await readSessionUser("other-session", now)).not.toBeNull();

    const changed = await changePassword({
      sessionToken: "current-session",
      currentPassword: PASSWORD,
      nextPassword: "a-brand-new-secret",
      now: now + 1,
    });
    expect(changed).toEqual({ ok: true });
    expect(await readSessionUser("current-session", now + 1)).not.toBeNull();
    expect(await readSessionUser("other-session", now + 1)).toBeNull();
    expect(store.sessionCount()).toBe(1);

    const signedIn = await signInWithPassword({
      email: "ada@bakemorepies.com",
      password: "a-brand-new-secret",
      ip: "203.0.113.30",
      now: now + 2,
    });
    expect(signedIn.ok).toBe(true);
  });

  it("does not let a signed-in user set the first password", async () => {
    const user = await store.upsertVerifiedUser("ada@bakemorepies.com", 1_000);
    const now = 10_000;
    await store.insertSession({
      userId: user.id,
      tokenHash: hashToken("current-session", TEST_AUTH_SECRET),
      expiresAt: now + 50_000,
      now,
    });
    const result = await changePassword({
      sessionToken: "current-session",
      currentPassword: "",
      nextPassword: "a-brand-new-secret",
      now,
    });
    expect(result).toEqual({ ok: false, error: NO_PASSWORD_ERROR });
  });

  it("reports a missing migration without creating a session", async () => {
    store.readUserForPassword = async () => {
      const error = new Error('column "password_hash" of relation "auth_users" does not exist');
      (error as { code?: string }).code = "42703";
      throw error;
    };
    const result = await signInWithPassword({
      email: "ada@bakemorepies.com",
      password: PASSWORD,
      ip: "203.0.113.40",
      now: 11_000,
    });
    expect(result).toEqual({ ok: false, error: PASSWORD_MIGRATION_ERROR });
    expect(store.sessionCount()).toBe(0);
  });

  it("does not let magic-link entry points mint sessions", async () => {
    expect(await requestMagicLink({ email: "ada@bakemorepies.com", ip: "203.0.113.41", now: 1 })).toEqual({
      ok: false,
      error: EMAIL_SIGN_IN_DISABLED,
    });
    expect(await consumeMagicLink({ token: "token", ip: "203.0.113.41", now: 1 })).toEqual({
      ok: false,
      error: EMAIL_SIGN_IN_DISABLED,
    });
    expect(store.sessionCount()).toBe(0);
  });
});

describe("operator bootstrap", () => {
  let store: MemoryAuthStore;

  beforeEach(() => {
    applyTestAuthEnv();
    store = createMemoryAuthStore();
    setAuthStore(store);
  });

  afterEach(() => {
    clearTestAuth();
  });

  it("sets a password for an allowlisted email, revokes sessions, and rejects the rest", async () => {
    const user = await store.upsertVerifiedUser("ada@bakemorepies.com", 1);
    await store.insertSession({
      userId: user.id,
      tokenHash: hashToken("old-session", TEST_AUTH_SECRET),
      expiresAt: 50_000,
      now: 1,
    });
    const denied = await bootstrapPassword({ email: "ada@gmail.com", password: PASSWORD, now: 2 });
    expect(denied).toEqual({ ok: false, error: "That email is not on the agency allowlist." });
    expect(denied.ok === false && denied.error.includes(PASSWORD)).toBe(false);

    const short = await bootstrapPassword({ email: "ada@bakemorepies.com", password: "short-pass", now: 2 });
    expect(short).toEqual({ ok: false, error: "Use at least 12 characters." });
    expect(store.sessionCount()).toBe(1);

    const common = await bootstrapPassword({ email: "ada@partneragency.com", password: "password1234", now: 2 });
    expect(common).toEqual({ ok: false, error: "That password is too common." });

    for (let n = 0; n < PASSWORD_EMAIL_LIMIT + 1; n += 1) {
      await store.claimLoginAttempt("password-email:ada@bakemorepies.com", 2, PASSWORD_EMAIL_LIMIT, RATE_WINDOW_MS);
    }
    const locked = await signInWithPassword({ email: "ada@bakemorepies.com", password: PASSWORD, ip: "203.0.113.70", now: 3 });
    expect(locked).toEqual({ ok: false, error: "Too many attempts. Try again in 30 minutes." });

    const set = await bootstrapPassword({ email: "Ada@BakeMorePies.com", password: PASSWORD, now: 4 });
    expect(set).toEqual({ ok: true, email: "ada@bakemorepies.com" });
    expect(await readSessionUser("old-session", 4)).toBeNull();
    const signedIn = await signInWithPassword({
      email: "ada@bakemorepies.com",
      password: PASSWORD,
      ip: "203.0.113.50",
      now: 5,
    });
    expect(signedIn.ok).toBe(true);
  });

  it("keeps migration 0027 additive and ordered after the reserved migrations", () => {
    const sql = readFileSync("drizzle/0027_auth_passwords.sql", "utf8").toLowerCase();
    expect(sql).toContain("password_hash");
    expect(sql).toContain("auth_login_lockouts");
    expect(sql).not.toContain("drop ");
    expect(sql).not.toContain("delete ");
    expect(sql).not.toContain("auth_email_events");
    const journal = JSON.parse(readFileSync("drizzle/meta/_journal.json", "utf8")) as {
      entries: Array<{ idx: number; when: number; tag: string }>;
    };
    const entry = journal.entries.find((item) => item.tag === "0027_auth_passwords");
    const render = journal.entries.find((item) => item.tag === "0028_render_retrieval");
    expect(entry).toMatchObject({ idx: 27, when: 1796000000000 });
    expect(render).toMatchObject({ idx: 28, when: 1796100000000 });
    const earlier = journal.entries.filter((item) => item.idx < 27);
    expect(entry?.when ?? 0).toBeGreaterThan(Math.max(...earlier.map((item) => item.when)));
    expect(entry?.when ?? 0).toBeGreaterThan(1795800000000);
    expect(render?.when ?? 0).toBeGreaterThan(entry?.when ?? 0);
    const later = journal.entries.filter((item) => item.idx > 28);
    for (const item of later) expect(item.when).toBeGreaterThan(render?.when ?? 0);
  });
});
