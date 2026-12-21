import { and, eq, isNotNull, isNull, like, lte, ne, not, or, sql } from "drizzle-orm";
import { getDb } from "@/db/client";
import { authEmailTokens, authLoginLockouts, authRateLimits, authSessions, authUsers } from "@/db/schema";
import { CLAIM_IP_WINDOW_MS, PASSWORD_LOCKOUT_BASE_MS, PASSWORD_LOCKOUT_MAX_MS } from "@/lib/auth/constants";
import { rethrowSchemaGap } from "@/lib/auth/schema-error";
import type { AuthStore, AuthUser, LoginLock, PasswordUser, SessionRow } from "@/lib/auth/store";

type Database = ReturnType<typeof getDb>;

function millis(value: Date | string | null | undefined): number | null {
  if (value == null) return null;
  const ms = value instanceof Date ? value.getTime() : Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

function toUser(row: { id: string; email: string; emailVerifiedAt: Date | null }): AuthUser {
  return {
    id: row.id,
    email: row.email,
    emailVerifiedAt: row.emailVerifiedAt ? row.emailVerifiedAt.getTime() : null,
  };
}

export function createPostgresAuthStore(db?: Database): AuthStore {
  const database = () => db ?? getDb();
  return {
    async upsertVerifiedUser(email, now) {
      const [row] = await database()
        .insert(authUsers)
        .values({ email, emailVerifiedAt: new Date(now) })
        .onConflictDoUpdate({
          target: authUsers.email,
          set: { emailVerifiedAt: new Date(now) },
        })
        .returning({ id: authUsers.id, email: authUsers.email, emailVerifiedAt: authUsers.emailVerifiedAt });
      if (!row) throw new Error("Could not save the agency user.");
      return toUser(row);
    },
    async insertUnverifiedUser(email, now) {
      const [row] = await database()
        .insert(authUsers)
        .values({ email, emailVerifiedAt: null, createdAt: new Date(now) })
        .onConflictDoNothing({ target: authUsers.email })
        .returning({ id: authUsers.id, email: authUsers.email, emailVerifiedAt: authUsers.emailVerifiedAt });
      if (row) return toUser(row);
      const [existing] = await database()
        .select({ id: authUsers.id, email: authUsers.email, emailVerifiedAt: authUsers.emailVerifiedAt })
        .from(authUsers)
        .where(eq(authUsers.email, email))
        .limit(1);
      if (!existing) throw new Error("Could not save the agency user.");
      return toUser(existing);
    },
    async insertSession(row: SessionRow) {
      await database().insert(authSessions).values({
        userId: row.userId,
        tokenHash: row.tokenHash,
        expiresAt: new Date(row.expiresAt),
        createdAt: new Date(row.now),
      });
    },
    async readSession(tokenHash, now) {
      const [row] = await database()
        .select({
          id: authUsers.id,
          email: authUsers.email,
          emailVerifiedAt: authUsers.emailVerifiedAt,
          expiresAt: authSessions.expiresAt,
        })
        .from(authSessions)
        .innerJoin(authUsers, eq(authSessions.userId, authUsers.id))
        .where(eq(authSessions.tokenHash, tokenHash))
        .limit(1);
      if (!row || row.expiresAt.getTime() <= now || !row.emailVerifiedAt) return null;
      return toUser(row);
    },
    async deleteSession(tokenHash) {
      await database().delete(authSessions).where(eq(authSessions.tokenHash, tokenHash));
    },
    async hitRateLimit(bucket, now, windowMs) {
      // ISO strings only. A Date in a raw sql param is inferred as timestamptz, then
      // drizzle's postgres-js identity serializer hands that Date to Buffer.byteLength.
      const started = new Date(now).toISOString();
      const cutoff = new Date(now - windowMs).toISOString();
      const [row] = await database()
        .insert(authRateLimits)
        .values({ bucket, windowStart: new Date(started), attempts: 1 })
        .onConflictDoUpdate({
          target: authRateLimits.bucket,
          set: {
            attempts: sql`case when ${authRateLimits.windowStart} < ${cutoff}::timestamptz then 1 else ${authRateLimits.attempts} + 1 end`,
            windowStart: sql`case when ${authRateLimits.windowStart} < ${cutoff}::timestamptz then ${started}::timestamptz else ${authRateLimits.windowStart} end`,
          },
        })
        .returning({ attempts: authRateLimits.attempts });
      const attempts = Number(row?.attempts);
      return Number.isFinite(attempts) ? attempts : 1;
    },
    async purgeExpired(now, rateWindowMs) {
      const cutoff = new Date(now);
      const rateCutoff = new Date(now - rateWindowMs);
      const db = database();
      await db.delete(authEmailTokens).where(or(lte(authEmailTokens.expiresAt, cutoff), isNotNull(authEmailTokens.consumedAt)));
      await db.delete(authSessions).where(lte(authSessions.expiresAt, cutoff));
      await db.delete(authRateLimits).where(lte(authRateLimits.windowStart, rateCutoff));
      const claimCutoff = new Date(now - CLAIM_IP_WINDOW_MS);
      const lockExpired = () => or(isNull(authLoginLockouts.lockedUntil), lte(authLoginLockouts.lockedUntil, cutoff));
      await db.delete(authLoginLockouts).where(
        and(not(like(authLoginLockouts.bucket, "claim:%")), lte(authLoginLockouts.updatedAt, rateCutoff), lockExpired()),
      );
      await db.delete(authLoginLockouts).where(
        and(like(authLoginLockouts.bucket, "claim:%"), lte(authLoginLockouts.updatedAt, claimCutoff), lockExpired()),
      );
    },
    async readUserForPassword(email): Promise<PasswordUser | null> {
      try {
        const [row] = await database()
          .select({
            id: authUsers.id,
            email: authUsers.email,
            emailVerifiedAt: authUsers.emailVerifiedAt,
            passwordHash: authUsers.passwordHash,
          })
          .from(authUsers)
          .where(eq(authUsers.email, email))
          .limit(1);
        if (!row) return null;
        return { ...toUser(row), passwordHash: row.passwordHash };
      } catch (error) {
        rethrowSchemaGap(error);
      }
    },
    async setPasswordHash(userId, passwordHash) {
      try {
        const [row] = await database()
          .update(authUsers)
          .set({ passwordHash })
          .where(eq(authUsers.id, userId))
          .returning({ id: authUsers.id });
        if (!row) throw new Error("Could not save the password.");
      } catch (error) {
        rethrowSchemaGap(error);
      }
    },
    async claimUnclaimedPassword({ email, passwordHash, now }) {
      const started = new Date(now).toISOString();
      try {
        const [row] = await database()
          .insert(authUsers)
          .values({
            email,
            emailVerifiedAt: new Date(started),
            passwordHash,
            createdAt: new Date(started),
          })
          .onConflictDoUpdate({
            target: authUsers.email,
            set: {
              passwordHash,
              emailVerifiedAt: sql`coalesce(${authUsers.emailVerifiedAt}, ${started}::timestamptz)`,
            },
            setWhere: isNull(authUsers.passwordHash),
          })
          .returning({
            id: authUsers.id,
            email: authUsers.email,
            emailVerifiedAt: authUsers.emailVerifiedAt,
            passwordHash: authUsers.passwordHash,
          });
        if (!row?.passwordHash) return null;
        return { ...toUser(row), passwordHash: row.passwordHash };
      } catch (error) {
        rethrowSchemaGap(error);
      }
    },
    async clearPasswordHash(email) {
      try {
        const [row] = await database()
          .update(authUsers)
          .set({ passwordHash: null })
          .where(eq(authUsers.email, email))
          .returning({ id: authUsers.id });
        return row?.id ?? null;
      } catch (error) {
        rethrowSchemaGap(error);
      }
    },
    async revokeOtherSessions(userId, keepTokenHash) {
      const where = keepTokenHash
        ? and(eq(authSessions.userId, userId), ne(authSessions.tokenHash, keepTokenHash))
        : eq(authSessions.userId, userId);
      await database().delete(authSessions).where(where);
    },
    async readLoginLock(bucket): Promise<LoginLock> {
      try {
        const [row] = await database()
          .select({
            failures: authLoginLockouts.failures,
            lockedUntil: authLoginLockouts.lockedUntil,
            updatedAt: authLoginLockouts.updatedAt,
          })
          .from(authLoginLockouts)
          .where(eq(authLoginLockouts.bucket, bucket))
          .limit(1);
        if (!row) return { failures: 0, lockedUntil: null, updatedAt: 0 };
        return {
          failures: row.failures,
          lockedUntil: millis(row.lockedUntil),
          updatedAt: millis(row.updatedAt) ?? 0,
        };
      } catch (error) {
        rethrowSchemaGap(error);
      }
    },
    async claimLoginAttempt(bucket, now, limit, windowMs): Promise<LoginLock> {
      // ISO strings only. A Date in a raw sql param is inferred as timestamptz, then
      // drizzle's postgres-js identity serializer hands that Date to Buffer.byteLength.
      const started = new Date(now).toISOString();
      const cutoff = new Date(now - windowMs).toISOString();
      const freshWindow = () =>
        sql`${authLoginLockouts.updatedAt} < ${cutoff}::timestamptz and (${authLoginLockouts.lockedUntil} is null or ${authLoginLockouts.lockedUntil} <= ${started}::timestamptz)`;
      try {
        const [row] = await database()
          .insert(authLoginLockouts)
          .values({ bucket, failures: 1, lockedUntil: null, updatedAt: new Date(started) })
          .onConflictDoUpdate({
            target: authLoginLockouts.bucket,
            set: {
              failures: sql`case when ${freshWindow()} then 1 else ${authLoginLockouts.failures} + 1 end`,
              lockedUntil: sql`case
                when ${freshWindow()} then null
                when ${authLoginLockouts.failures} + 1 <= ${limit} then null
                else ${started}::timestamptz + make_interval(secs => (
                  least(
                    ${PASSWORD_LOCKOUT_BASE_MS}::float8 * power(2::float8, least((${authLoginLockouts.failures} + 1 - ${limit}::int - 1), 10)::float8),
                    ${PASSWORD_LOCKOUT_MAX_MS}::float8
                  ) / 1000.0
                )::float8)
              end`,
              updatedAt: sql`${started}::timestamptz`,
            },
          })
          .returning({
            failures: authLoginLockouts.failures,
            lockedUntil: authLoginLockouts.lockedUntil,
            updatedAt: authLoginLockouts.updatedAt,
          });
        return {
          failures: Number(row?.failures ?? 1),
          lockedUntil: millis(row?.lockedUntil ?? null),
          updatedAt: millis(row?.updatedAt ?? null) ?? now,
        };
      } catch (error) {
        rethrowSchemaGap(error);
      }
    },
    async reserveClaimSlot(bucket, now, limit, windowMs) {
      const started = new Date(now).toISOString();
      const cutoff = new Date(now - windowMs).toISOString();
      const freshWindow = () =>
        sql`${authLoginLockouts.updatedAt} < ${cutoff}::timestamptz and (${authLoginLockouts.lockedUntil} is null or ${authLoginLockouts.lockedUntil} <= ${started}::timestamptz)`;
      try {
        const [row] = await database()
          .insert(authLoginLockouts)
          .values({ bucket, failures: 1, lockedUntil: null, updatedAt: new Date(started) })
          .onConflictDoUpdate({
            target: authLoginLockouts.bucket,
            set: {
              failures: sql`case when ${freshWindow()} then 1 else ${authLoginLockouts.failures} + 1 end`,
              lockedUntil: null,
              updatedAt: sql`${started}::timestamptz`,
            },
            setWhere: sql`${freshWindow()} or ${authLoginLockouts.failures} < ${limit}`,
          })
          .returning({ failures: authLoginLockouts.failures, updatedAt: authLoginLockouts.updatedAt });
        if (!row) {
          const [current] = await database()
            .select({ failures: authLoginLockouts.failures, updatedAt: authLoginLockouts.updatedAt })
            .from(authLoginLockouts)
            .where(eq(authLoginLockouts.bucket, bucket))
            .limit(1);
          return {
            reserved: false,
            failures: Number(current?.failures ?? limit),
            updatedAt: millis(current?.updatedAt) ?? now,
          };
        }
        return { reserved: true, failures: Number(row.failures), updatedAt: millis(row.updatedAt) ?? now };
      } catch (error) {
        rethrowSchemaGap(error);
      }
    },
    async releaseClaimSlot(bucket) {
      try {
        await database().transaction(async (tx) => {
          const [row] = await tx
            .select({ failures: authLoginLockouts.failures })
            .from(authLoginLockouts)
            .where(eq(authLoginLockouts.bucket, bucket))
            .for("update");
          if (!row) return;
          if (row.failures <= 1) {
            await tx.delete(authLoginLockouts).where(eq(authLoginLockouts.bucket, bucket));
            return;
          }
          await tx
            .update(authLoginLockouts)
            .set({ failures: row.failures - 1 })
            .where(eq(authLoginLockouts.bucket, bucket));
        });
      } catch (error) {
        rethrowSchemaGap(error);
      }
    },
    async clearLoginFailures(bucket) {
      try {
        await database().delete(authLoginLockouts).where(eq(authLoginLockouts.bucket, bucket));
      } catch (error) {
        rethrowSchemaGap(error);
      }
    },
  };
}
