import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createPostgresAuthStore } from "@/db/auth-store";
import { CLAIM_IP_LIMIT, CLAIM_IP_WINDOW_MS, RATE_WINDOW_MS } from "@/lib/auth/constants";
import { hashPassword, verifyPassword } from "@/lib/auth/password";
import { ACCOUNT_EXISTS_ERROR, claimPassword } from "@/lib/auth/service";
import { resetAuthStore, setAuthStore, type AuthStore } from "@/lib/auth/store";
import { applyTestAuthEnv, clearTestAuth } from "./support/auth";

const configured = process.env.DATABASE_URL;
const url = configured && /localhost|127\.0\.0\.1/.test(configured) ? configured : "postgres://seo:seo@localhost:5432/seo_test";

async function canConnect(): Promise<boolean> {
  const sql = postgres(url, { max: 1, connect_timeout: 3 });
  try {
    await sql`select 1`;
    return true;
  } catch {
    return false;
  } finally {
    await sql.end({ timeout: 1 }).catch(() => undefined);
  }
}

const ready = await canConnect();
if (!ready && process.env.CI) {
  throw new Error(`CI could not connect to Postgres at ${url.replace(/:[^:@/]+@/, ":***@")}`);
}

const PASSWORD = "correct-horse-battery";
const OTHER = "another-horse-battery";

describe.skipIf(!ready)("postgres password claim", () => {
  const email = `claim-test-${Date.now()}@bakemorepies.com`;
  let sql: ReturnType<typeof postgres>;
  let store: AuthStore;

  beforeAll(async () => {
    applyTestAuthEnv();
    const { drizzle } = await import("drizzle-orm/postgres-js");
    const { migrate } = await import("drizzle-orm/postgres-js/migrator");
    const migrator = postgres(url, { max: 1, prepare: false });
    await migrate(drizzle(migrator), { migrationsFolder: "./drizzle" });
    await migrator.end();
    sql = postgres(url, { max: 8, prepare: false });
    store = createPostgresAuthStore(drizzle(sql, { schema: await import("@/db/schema") }));
    setAuthStore(store);
  });

  afterAll(async () => {
    if (sql) {
      await sql`delete from auth_sessions where user_id in (select id from auth_users where email = ${email} or email like ${"claim-cap-%@bakemorepies.com"} or email like ${"claim-purge-%@bakemorepies.com"} or email like ${"claim-aged-%@bakemorepies.com"} or email = ${"claim-taken@bakemorepies.com"})`;
      await sql`delete from auth_login_lockouts where bucket like ${"password-ip:203.0.113.%"} or bucket like ${"claim:203.0.113.%"} or bucket like ${"password-email:claim-%"}`;
      await sql`delete from auth_users where email = ${email} or email like ${"claim-cap-%@bakemorepies.com"} or email like ${"claim-purge-%@bakemorepies.com"} or email like ${"claim-aged-%@bakemorepies.com"} or email = ${"claim-taken@bakemorepies.com"}`;
      await sql.end({ timeout: 2 }).catch(() => undefined);
    }
    resetAuthStore();
    clearTestAuth();
  });

  it("lets exactly one of two simultaneous claims set the password", async () => {
    const now = 1_700_000_000_000;
    const [left, right] = await Promise.all([
      claimPassword({ email, password: PASSWORD, confirm: PASSWORD, ip: "203.0.113.71", now }),
      claimPassword({ email, password: OTHER, confirm: OTHER, ip: "203.0.113.72", now: now + 1 }),
    ]);
    const winners = [left, right].filter((result) => result.ok);
    const losers = [left, right].filter((result) => !result.ok);
    expect(winners).toHaveLength(1);
    expect(losers).toEqual([{ ok: false, error: ACCOUNT_EXISTS_ERROR }]);
    const rows = await sql<{ count: string }[]>`
      select count(*)::text as count from auth_users where email = ${email} and password_hash is not null
    `;
    expect(rows[0]?.count).toBe("1");
    const sessions = await sql<{ count: string }[]>`
      select count(*)::text as count from auth_sessions
      where user_id in (select id from auth_users where email = ${email})
    `;
    expect(sessions[0]?.count).toBe("1");
  });

  it("leaves an existing password hash unchanged when a claim loses", async () => {
    const hash = await hashPassword(PASSWORD);
    await sql`
      insert into auth_users (email, email_verified_at, password_hash)
      values (${"claim-taken@bakemorepies.com"}, ${new Date(1_700_000_100_000).toISOString()}::timestamptz, ${hash})
    `;
    const result = await claimPassword({
      email: "claim-taken@bakemorepies.com",
      password: OTHER,
      confirm: OTHER,
      ip: "203.0.113.80",
      now: 1_700_000_100_000,
    });
    expect(result).toEqual({ ok: false, error: ACCOUNT_EXISTS_ERROR });
    const rows = await sql<{ password_hash: string }[]>`
      select password_hash from auth_users where email = ${"claim-taken@bakemorepies.com"}
    `;
    expect(rows).toHaveLength(1);
    expect(rows[0]?.password_hash).toBe(hash);
    expect(await verifyPassword(PASSWORD, rows[0]?.password_hash ?? "")).toBe(true);
    expect(await verifyPassword(OTHER, rows[0]?.password_hash ?? "")).toBe(false);
    const slots = await sql<{ count: string }[]>`
      select count(*)::text as count from auth_login_lockouts where bucket = ${"claim:203.0.113.80"}
    `;
    expect(slots[0]?.count).toBe("0");
  });

  it("allows five claims from one IP in a day and refuses the sixth", async () => {
    const ip = "203.0.113.90";
    const now = 1_700_000_200_000;
    const stamp = Date.now();
    for (let n = 0; n < CLAIM_IP_LIMIT; n += 1) {
      const result = await claimPassword({
        email: `claim-cap-${stamp}-${n}@bakemorepies.com`,
        password: PASSWORD,
        confirm: PASSWORD,
        ip,
        now: now + n,
      });
      expect(result.ok).toBe(true);
    }
    const blocked = await claimPassword({
      email: `claim-cap-${stamp}-blocked@bakemorepies.com`,
      password: PASSWORD,
      confirm: PASSWORD,
      ip,
      now: now + CLAIM_IP_LIMIT,
    });
    expect(blocked).toEqual({ ok: false, error: "Too many attempts. Try again in 24 hours." });
    const created = await sql<{ count: string }[]>`
      select count(*)::text as count from auth_users where email = ${`claim-cap-${stamp}-blocked@bakemorepies.com`}
    `;
    expect(created[0]?.count).toBe("0");
    const bucket = await sql<{ failures: number }[]>`
      select failures from auth_login_lockouts where bucket = ${`claim:${ip}`}
    `;
    expect(Number(bucket[0]?.failures)).toBe(CLAIM_IP_LIMIT);
    const signInIp = await sql<{ failures: number }[]>`
      select failures from auth_login_lockouts where bucket = ${`password-ip:${ip}`}
    `;
    expect(Number(signInIp[0]?.failures)).toBeGreaterThan(0);
  });

  it("still refuses the sixth claim after the 15 minute purge", async () => {
    const ip = "203.0.113.91";
    const now = 1_700_000_400_000;
    const stamp = Date.now();
    for (let n = 0; n < CLAIM_IP_LIMIT; n += 1) {
      const result = await claimPassword({
        email: `claim-purge-${stamp}-${n}@bakemorepies.com`,
        password: PASSWORD,
        confirm: PASSWORD,
        ip,
        now: now + n,
      });
      expect(result.ok).toBe(true);
    }
    const later = now + 16 * 60 * 1000;
    await store.purgeExpired(later, RATE_WINDOW_MS);
    const signInIp = await sql<{ count: string }[]>`
      select count(*)::text as count from auth_login_lockouts where bucket = ${`password-ip:${ip}`}
    `;
    expect(signInIp[0]?.count).toBe("0");
    const kept = await sql<{ failures: number }[]>`
      select failures from auth_login_lockouts where bucket = ${`claim:${ip}`}
    `;
    expect(Number(kept[0]?.failures)).toBe(CLAIM_IP_LIMIT);
    const blocked = await claimPassword({
      email: `claim-purge-${stamp}-blocked@bakemorepies.com`,
      password: PASSWORD,
      confirm: PASSWORD,
      ip,
      now: later,
    });
    expect(blocked).toEqual({ ok: false, error: "Too many attempts. Try again in 24 hours." });
    const created = await sql<{ count: string }[]>`
      select count(*)::text as count from auth_users where email = ${`claim-purge-${stamp}-blocked@bakemorepies.com`}
    `;
    expect(created[0]?.count).toBe("0");
    const still = await sql<{ failures: number }[]>`
      select failures from auth_login_lockouts where bucket = ${`claim:${ip}`}
    `;
    expect(Number(still[0]?.failures)).toBe(CLAIM_IP_LIMIT);
  });

  it("purges a claim row older than 24 hours", async () => {
    const ip = "203.0.113.92";
    const now = 1_700_000_500_000;
    const stamp = Date.now();
    const result = await claimPassword({
      email: `claim-aged-${stamp}@bakemorepies.com`,
      password: PASSWORD,
      confirm: PASSWORD,
      ip,
      now,
    });
    expect(result.ok).toBe(true);
    await store.purgeExpired(now + 16 * 60 * 1000, RATE_WINDOW_MS);
    const kept = await sql<{ count: string }[]>`
      select count(*)::text as count from auth_login_lockouts where bucket = ${`claim:${ip}`}
    `;
    expect(kept[0]?.count).toBe("1");
    await store.purgeExpired(now + CLAIM_IP_WINDOW_MS + 60_000, RATE_WINDOW_MS);
    const gone = await sql<{ count: string }[]>`
      select count(*)::text as count from auth_login_lockouts where bucket = ${`claim:${ip}`}
    `;
    expect(gone[0]?.count).toBe("0");
  });
});
