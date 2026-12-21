import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { POST as signOut } from "@/app/auth/sign-out/route";
import { AuthScreen } from "@/components/auth-screen";
import { SignInForm } from "@/components/sign-in-form";
import { SignUpForm } from "@/components/sign-up-form";
import { rateLimitMailbox } from "@/lib/auth/allowlist";
import { RATE_WINDOW_MS, SESSION_COOKIE } from "@/lib/auth/constants";
import { clientIp, sessionCookie } from "@/lib/auth/cookie";
import { hashToken } from "@/lib/auth/crypto";
import { requireApiUser } from "@/lib/auth/guard";
import { FORGOT_PASSWORD_NOTE, PASSWORD_DOMAIN_ERROR, PASSWORD_GENERIC_ERROR, readSessionUser, signInWithPassword } from "@/lib/auth/service";
import { createMemoryAuthStore, setAuthStore, type MemoryAuthStore } from "@/lib/auth/store";
import { applyTestAuthEnv, clearTestAuth, TEST_AUTH_SECRET } from "./support/auth";
import { hashPassword } from "@/lib/auth/password";

const PASSWORD = "correct-horse-battery";

describe("agency sessions", () => {
  let store: MemoryAuthStore;

  beforeEach(() => {
    applyTestAuthEnv();
    store = createMemoryAuthStore();
    setAuthStore(store);
  });

  afterEach(() => {
    clearTestAuth();
  });

  it("refuses an unverified session", async () => {
    const unverified = await store.insertUnverifiedUser("ada@bakemorepies.com", 5);
    await store.insertSession({
      userId: unverified.id,
      tokenHash: hashToken("raw-session", TEST_AUTH_SECRET),
      expiresAt: 50_000,
      now: 5,
    });
    expect(await readSessionUser("raw-session", 10)).toBeNull();
    const denied = await requireApiUser(new Request("http://localhost/api/helper/chat", { headers: { cookie: `${SESSION_COOKIE}=raw-session` } }));
    expect(denied.ok).toBe(false);
    if (!denied.ok) expect(denied.response.status).toBe(401);
  });

  it("fails closed when AUTH_SECRET is missing and does not create a session", async () => {
    delete process.env.AUTH_SECRET;
    const result = await signInWithPassword({ email: "ada@bakemorepies.com", password: PASSWORD, ip: "203.0.113.11", now: 0 });
    expect(result.ok).toBe(false);
    if (!result.ok && "error" in result) expect(result.error).toContain("AUTH_SECRET");
    expect(store.sessionCount()).toBe(0);

    await store.upsertVerifiedUser("ada@bakemorepies.com", 1);
    const denied = await requireApiUser(new Request("http://localhost/", { headers: { cookie: `${SESSION_COOKIE}=anything` } }));
    expect(denied.ok).toBe(false);
  });

  it("rejects a disallowed address without creating a session", async () => {
    const result = await signInWithPassword({ email: "ada@sub.bakemorepies.com", password: PASSWORD, ip: "203.0.113.12", now: 0 });
    expect(result).toEqual({ ok: false, error: PASSWORD_DOMAIN_ERROR });
    expect(store.userCount()).toBe(0);
    expect(store.sessionCount()).toBe(0);
  });

  it("keeps the session cookie httpOnly for 14 days and clears it on sign-out", async () => {
    const issued = sessionCookie("token-value", true);
    expect(issued.options.httpOnly).toBe(true);
    expect(issued.options.sameSite).toBe("lax");
    expect(issued.options.secure).toBe(true);
    expect(issued.options.path).toBe("/");
    expect(issued.options.maxAge).toBe(14 * 24 * 60 * 60);
    expect(sessionCookie("token-value", false).options.secure).toBe(false);

    const out = await signOut(new Request("https://seo.example.com/auth/sign-out", { method: "POST", headers: { cookie: `${SESSION_COOKIE}=anything` } }));
    expect(out.status).toBe(303);
    expect(out.headers.get("location")).toBe("https://seo.example.com/sign-in");
    expect(out.headers.get("set-cookie") ?? "").toContain("Max-Age=0");
  });

  it("counts plus-addressed mail as one mailbox", () => {
    expect(rateLimitMailbox("ada+one@bakemorepies.com")).toBe("ada@bakemorepies.com");
  });

  it("refuses a session whose stored email is no longer on the allowlist", async () => {
    const outsider = await store.upsertVerifiedUser("ada@evil.com", 10);
    await store.insertSession({
      userId: outsider.id,
      tokenHash: hashToken("raw-session", TEST_AUTH_SECRET),
      expiresAt: 50_000,
      now: 10,
    });
    expect(await readSessionUser("raw-session", 20)).toBeNull();
  });

  it("drops stale lockouts, expired sessions, and rate-limit rows while handling a password attempt", async () => {
    await store.claimLoginAttempt("password-ip:203.0.113.50", 0, 20, RATE_WINDOW_MS);
    await store.insertSession({ userId: "gone", tokenHash: "expired-session", expiresAt: 1, now: 0 });
    await store.hitRateLimit("magic-ip:203.0.113.50", 0, RATE_WINDOW_MS);
    expect(store.lockoutCount()).toBe(1);
    expect(store.sessionCount()).toBe(1);
    const result = await signInWithPassword({
      email: "ada@bakemorepies.com",
      password: "not-the-password",
      ip: "203.0.113.50",
      now: RATE_WINDOW_MS + 5,
    });
    expect(result).toEqual({ ok: false, error: PASSWORD_GENERIC_ERROR });
    const lock = await store.readLoginLock("password-ip:203.0.113.50", RATE_WINDOW_MS + 5);
    expect(lock.failures).toBe(1);
    expect(lock.updatedAt).toBe(RATE_WINDOW_MS + 5);
    expect(store.sessionCount()).toBe(0);
    const purges = { n: 0 };
    const purge = store.purgeExpired.bind(store);
    store.purgeExpired = async (now, windowMs) => {
      purges.n += 1;
      return purge(now, windowMs);
    };
    const skipped = await signInWithPassword({
      email: "ada@partneragency.com",
      password: "not-the-password",
      ip: "203.0.113.51",
      now: RATE_WINDOW_MS + 6,
    });
    expect(skipped.ok).toBe(false);
    expect(purges.n).toBe(0);
  });

  it("creates a session from a password and reads it back", async () => {
    const user = await store.upsertVerifiedUser("ada@bakemorepies.com", 1_000);
    await store.setPasswordHash(user.id, await hashPassword(PASSWORD), 1_000);
    const signedIn = await signInWithPassword({ email: "Ada@BakeMorePies.com", password: PASSWORD, ip: "203.0.113.8", now: 2_000 });
    expect(signedIn.ok).toBe(true);
    if (!signedIn.ok) return;
    const sessionUser = await readSessionUser(signedIn.sessionToken, 2_000);
    expect(sessionUser?.email).toBe("ada@bakemorepies.com");
    expect(store.sessionCount()).toBe(1);
  });

  it("prefers the Vercel client IP over x-real-ip and the first forwarded hop", () => {
    const headers = new Headers({
      "x-vercel-forwarded-for": "203.0.113.9, 10.0.0.1",
      "x-real-ip": "198.51.100.4",
      "x-forwarded-for": "192.0.2.1",
    });
    expect(clientIp(headers)).toBe("203.0.113.9");
    headers.delete("x-vercel-forwarded-for");
    expect(clientIp(headers)).toBe("198.51.100.4");
    headers.delete("x-real-ip");
    expect(clientIp(headers)).toBe("192.0.2.1");
  });
});

describe("sign-in screen", () => {
  it("stays outside the workspace shell and does not list clients or spend", () => {
    const html = renderToStaticMarkup(
      createElement(AuthScreen, {
        title: "Sign in",
        children: createElement("p", null, "Sign-in is off until the server has AUTH_SECRET and AUTH_URL. Nobody can enter the workspace until those are set."),
      }),
    );
    expect(html).toContain("Sign in");
    expect(html).toContain("Nobody can enter the workspace");
    expect(html).not.toContain("app-shell");
    expect(html).not.toContain("Riverbend");
    expect(html).not.toContain("monthly");
    expect(html).not.toContain("type=\"email\"");
    expect(html).not.toContain("Email me a sign-in link");
    expect(html).not.toContain("operator");
    expect(html).not.toContain("admin");
  });

  it("shows email, password, and a create-account link", () => {
    const html = renderToStaticMarkup(
      createElement(AuthScreen, {
        title: "Sign in",
        children: createElement(SignInForm),
        footer: createElement("a", { href: "/sign-up" }, "Don't have an account? Create one"),
      }),
    );
    expect(html).toContain("type=\"email\"");
    expect(html).toMatch(/auto[Cc]omplete="username"/);
    expect(html).toMatch(/auto[Cc]omplete="current-password"/);
    expect(html).toContain("Forgot password?");
    expect(html).toContain("href=\"/forgot-password\"");
    expect(html).toContain(">Sign in</button>");
    expect(html).toContain("have an account? Create one");
    expect(html).toContain(">Show</button>");
    expect(html).not.toContain("aria-pressed");
    expect(html).not.toContain("aria-label");
    expect(html.indexOf("type=\"email\"")).toBeLessThan(html.toLowerCase().indexOf("current-password"));
    expect(html.toLowerCase().indexOf("current-password")).toBeLessThan(html.indexOf("Forgot password?"));
    expect(html.indexOf("Forgot password?")).toBeLessThan(html.indexOf(">Sign in</button>"));
    expect(html).not.toContain("Email me a sign-in link");
    expect(html).not.toContain("operator");
    expect(html).not.toContain("admin");
    expect(html).not.toContain("app-shell");
  });

  it("shows the create-account fields, rules, and a sign-in link", () => {
    const html = renderToStaticMarkup(
      createElement(AuthScreen, {
        title: "Create account",
        children: createElement(SignUpForm),
        footer: createElement("a", { href: "/sign-in" }, "Already have an account? Sign in"),
      }),
    );
    expect(html).toMatch(/auto[Cc]omplete="username"/);
    expect(html).toMatch(/auto[Cc]omplete="new-password"/);
    expect(html).toContain("minLength=\"12\"");
    expect(html).toContain("maxLength=\"128\"");
    expect(html).toContain("@partneragency.com");
    expect(html).toContain("@bakemorepies.com");
    expect(html).toContain("Confirm password");
    expect(html).toContain("Use 12 to 128 characters");
    expect(html).not.toContain("aria-pressed");
    expect(html).toContain(">Create account</button>");
    expect(html).toContain("Already have an account? Sign in");
    expect(html).not.toContain("operator");
    expect(html).not.toContain("admin");
    expect(html.indexOf("id=\"email\"")).toBeLessThan(html.indexOf("id=\"password\""));
    expect(html.indexOf("id=\"password\"")).toBeLessThan(html.indexOf("id=\"confirm\""));
    expect(html.indexOf("id=\"confirm\"")).toBeLessThan(html.indexOf(">Create account</button>"));
  });

  it("shows the team-lead note instead of an email reset", () => {
    const html = renderToStaticMarkup(
      createElement(AuthScreen, {
        title: "Forgot password?",
        children: createElement("p", null, FORGOT_PASSWORD_NOTE),
        footer: createElement("a", { href: "/sign-in" }, "Back to sign in"),
      }),
    );
    expect(html).toContain(FORGOT_PASSWORD_NOTE);
    expect(html).toContain("Back to sign in");
    expect(html).not.toContain("type=\"email\"");
    expect(html).not.toContain("magic");
  });
});
