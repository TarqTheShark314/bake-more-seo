import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PASSWORD_EMAIL_LIMIT } from "@/lib/auth/constants";
import { hashPassword, passwordVerifications, resetPasswordVerifications } from "@/lib/auth/password";
import { PASSWORD_GENERIC_ERROR, signInWithPassword } from "@/lib/auth/service";
import { createPostgresAuthStore } from "@/db/auth-store";
import { resetAuthStore, setAuthStore } from "@/lib/auth/store";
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

describe.skipIf(!ready)("postgres password lockout", () => {
  const email = `lock-test-${Date.now()}@bakemorepies.com`;
  const ip = "203.0.113.88";
  const now = 1_700_000_000_000;
  let sql: ReturnType<typeof postgres>;

  beforeAll(async () => {
    applyTestAuthEnv();
    const { drizzle } = await import("drizzle-orm/postgres-js");
    const { migrate } = await import("drizzle-orm/postgres-js/migrator");
    const migrator = postgres(url, { max: 1, prepare: false });
    await migrate(drizzle(migrator), { migrationsFolder: "./drizzle" });
    await migrator.end();
    sql = postgres(url, { max: 24, prepare: false });
    const db = drizzle(sql, { schema: await import("@/db/schema") });
    setAuthStore(createPostgresAuthStore(db));
    const hash = await hashPassword("correct-horse-battery");
    await sql`
      insert into auth_users (email, email_verified_at, password_hash)
      values (${email}, ${new Date(now).toISOString()}::timestamptz, ${hash})
    `;
  });

  afterAll(async () => {
    if (sql) {
      await sql`delete from auth_sessions where user_id in (select id from auth_users where email = ${email})`;
      await sql`delete from auth_users where email = ${email}`;
      await sql`delete from auth_login_lockouts where bucket = ${`password-ip:${ip}`} or bucket = ${`password-email:${email}`}`;
      await sql.end({ timeout: 2 }).catch(() => undefined);
    }
    resetAuthStore();
    clearTestAuth();
  });

  it("verifies at most the mailbox limit when many wrong passwords arrive together", async () => {
    resetPasswordVerifications();
    const attempts = Array.from({ length: 20 }, () =>
      signInWithPassword({
        email,
        password: "incorrect-horse",
        ip,
        now,
      }),
    );
    const results = await Promise.all(attempts);
    const verified = passwordVerifications();
    expect(verified).toBeGreaterThan(0);
    expect(verified).toBeLessThanOrEqual(PASSWORD_EMAIL_LIMIT);
    expect(results.every((result) => !result.ok)).toBe(true);
    expect(results.some((result) => !result.ok && "error" in result && result.error.startsWith("Too many attempts. Try again in "))).toBe(true);
    expect(results.filter((result) => !result.ok && "error" in result && result.error === PASSWORD_GENERIC_ERROR).length).toBeLessThanOrEqual(PASSWORD_EMAIL_LIMIT);
    const sessions = await sql<{ count: string }[]>`
      select count(*)::text as count from auth_sessions
      where user_id in (select id from auth_users where email = ${email})
    `;
    expect(sessions[0]?.count).toBe("0");
  });
});
