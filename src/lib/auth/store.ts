import { CLAIM_IP_WINDOW_MS } from "@/lib/auth/constants";
import { isLockActive, lockoutDelayMs } from "@/lib/auth/lockout";

export type AuthUser = {
  id: string;
  email: string;
  emailVerifiedAt: number | null;
};

export type PasswordUser = AuthUser & { passwordHash: string | null };

export type LoginLock = {
  failures: number;
  lockedUntil: number | null;
  updatedAt: number;
};

export type SessionRow = {
  userId: string;
  tokenHash: string;
  expiresAt: number;
  now: number;
};

export type AuthStore = {
  upsertVerifiedUser(email: string, now: number): Promise<AuthUser>;
  insertUnverifiedUser(email: string, now: number): Promise<AuthUser>;
  insertSession(row: SessionRow): Promise<void>;
  readSession(tokenHash: string, now: number): Promise<AuthUser | null>;
  deleteSession(tokenHash: string): Promise<void>;
  /** Returns the attempt count inside the current window, including this hit. */
  hitRateLimit(bucket: string, now: number, windowMs: number): Promise<number>;
  /** Drop expired or consumed credentials and rate-limit windows that have elapsed. */
  purgeExpired(now: number, rateWindowMs: number): Promise<void>;
  readUserForPassword(email: string): Promise<PasswordUser | null>;
  setPasswordHash(userId: string, passwordHash: string, now: number): Promise<void>;
  /** Drop every session for the user, or every session except the hashed token to keep. */
  revokeOtherSessions(userId: string, keepTokenHash: string | null): Promise<void>;
  readLoginLock(bucket: string, now: number): Promise<LoginLock>;
  /**
   * Count this attempt before the password is checked.
   * One statement so parallel guesses cannot share a count.
   * A row older than the window, whose lock has expired, starts again at 1.
   */
  claimLoginAttempt(bucket: string, now: number, limit: number, windowMs: number): Promise<LoginLock>;
  /**
   * Take one claim slot when the bucket is under the limit.
   * A bucket already at the limit is left unchanged.
   * A row older than the window, whose lock has expired, starts again at 1.
   */
  reserveClaimSlot(
    bucket: string,
    now: number,
    limit: number,
    windowMs: number,
  ): Promise<{ reserved: boolean; failures: number; updatedAt: number }>;
  /** Give a reserved slot back when the claim did not save a password. */
  releaseClaimSlot(bucket: string): Promise<void>;
  /**
   * Set a password only when the address has none. One statement, so two
   * concurrent claims have one winner. Returns null when the password was already set.
   */
  claimUnclaimedPassword(input: { email: string; passwordHash: string; now: number }): Promise<PasswordUser | null>;
  /** Set password_hash to null. Returns the user id when a row existed. */
  clearPasswordHash(email: string): Promise<string | null>;
  clearLoginFailures(bucket: string): Promise<void>;
};

type MemorySession = { userId: string; expiresAt: number };
type MemoryUser = AuthUser;
type MemoryLimit = { windowStart: number; attempts: number };

export type MemoryAuthStore = AuthStore & {
  sessionCount(): number;
  userCount(): number;
  lockoutCount(): number;
};

export function createMemoryAuthStore(): MemoryAuthStore {
  const sessions = new Map<string, MemorySession>();
  const users = new Map<string, MemoryUser>();
  const usersByEmail = new Map<string, string>();
  const limits = new Map<string, MemoryLimit>();
  const passwordHashes = new Map<string, string>();
  const lockouts = new Map<string, LoginLock>();
  let userSeq = 0;

  return {
    async upsertVerifiedUser(email, now) {
      const existingId = usersByEmail.get(email);
      if (existingId) {
        const existing = users.get(existingId);
        if (!existing) throw new Error("User row missing.");
        const next = { ...existing, emailVerifiedAt: now };
        users.set(existingId, next);
        return next;
      }
      userSeq += 1;
      const created: AuthUser = { id: `user-${userSeq}`, email, emailVerifiedAt: now };
      users.set(created.id, created);
      usersByEmail.set(email, created.id);
      return created;
    },
    async insertUnverifiedUser(email, now) {
      void now;
      const existingId = usersByEmail.get(email);
      if (existingId) {
        const existing = users.get(existingId);
        if (!existing) throw new Error("User row missing.");
        return existing;
      }
      userSeq += 1;
      const created: AuthUser = { id: `user-${userSeq}`, email, emailVerifiedAt: null };
      users.set(created.id, created);
      usersByEmail.set(email, created.id);
      return created;
    },
    async insertSession(row) {
      sessions.set(row.tokenHash, { userId: row.userId, expiresAt: row.expiresAt });
    },
    async readSession(tokenHash, now) {
      const session = sessions.get(tokenHash);
      if (!session || session.expiresAt <= now) return null;
      const user = users.get(session.userId);
      if (!user?.emailVerifiedAt) return null;
      return user;
    },
    async deleteSession(tokenHash) {
      sessions.delete(tokenHash);
    },
    async hitRateLimit(bucket, now, windowMs) {
      const current = limits.get(bucket);
      if (!current || now - current.windowStart >= windowMs) {
        limits.set(bucket, { windowStart: now, attempts: 1 });
        return 1;
      }
      current.attempts += 1;
      return current.attempts;
    },
    async purgeExpired(now, rateWindowMs) {
      for (const [hash, row] of sessions) {
        if (row.expiresAt <= now) sessions.delete(hash);
      }
      for (const [bucket, row] of limits) {
        if (now - row.windowStart >= rateWindowMs) limits.delete(bucket);
      }
      for (const [bucket, row] of lockouts) {
        const windowMs = bucket.startsWith("claim:") ? CLAIM_IP_WINDOW_MS : rateWindowMs;
        if (now - row.updatedAt >= windowMs && !isLockActive(row.lockedUntil, now)) lockouts.delete(bucket);
      }
    },
    async readUserForPassword(email): Promise<PasswordUser | null> {
      const id = usersByEmail.get(email);
      if (!id) return null;
      const user = users.get(id);
      if (!user) return null;
      return { ...user, passwordHash: passwordHashes.get(id) ?? null };
    },
    async setPasswordHash(userId, passwordHash) {
      if (!users.has(userId)) throw new Error("User row missing.");
      passwordHashes.set(userId, passwordHash);
    },
    async revokeOtherSessions(userId, keepTokenHash) {
      for (const [hash, row] of sessions) {
        if (row.userId !== userId) continue;
        if (keepTokenHash && hash === keepTokenHash) continue;
        sessions.delete(hash);
      }
    },
    async readLoginLock(bucket) {
      return lockouts.get(bucket) ?? { failures: 0, lockedUntil: null, updatedAt: 0 };
    },
    async claimLoginAttempt(bucket, now, limit, windowMs) {
      const current = lockouts.get(bucket);
      const expired = !current || (now - current.updatedAt >= windowMs && !isLockActive(current.lockedUntil, now));
      const failures = expired ? 1 : current.failures + 1;
      const delay = lockoutDelayMs(failures, limit);
      const next: LoginLock = {
        failures,
        lockedUntil: delay === null ? null : now + delay,
        updatedAt: now,
      };
      lockouts.set(bucket, next);
      return next;
    },
    async reserveClaimSlot(bucket, now, limit, windowMs) {
      const current = lockouts.get(bucket);
      const fresh = !current || (now - current.updatedAt >= windowMs && !isLockActive(current.lockedUntil, now));
      if (!fresh && current.failures >= limit) {
        return { reserved: false, failures: current.failures, updatedAt: current.updatedAt };
      }
      const failures = fresh ? 1 : current.failures + 1;
      lockouts.set(bucket, { failures, lockedUntil: null, updatedAt: now });
      return { reserved: true, failures, updatedAt: now };
    },
    async releaseClaimSlot(bucket) {
      const current = lockouts.get(bucket);
      if (!current) return;
      if (current.failures <= 1) {
        lockouts.delete(bucket);
        return;
      }
      lockouts.set(bucket, { ...current, failures: current.failures - 1 });
    },
    async claimUnclaimedPassword({ email, passwordHash, now }) {
      const existingId = usersByEmail.get(email);
      if (existingId) {
        if (passwordHashes.has(existingId)) return null;
        const existing = users.get(existingId);
        if (!existing) throw new Error("User row missing.");
        const next: AuthUser = { ...existing, emailVerifiedAt: existing.emailVerifiedAt ?? now };
        users.set(existingId, next);
        passwordHashes.set(existingId, passwordHash);
        return { ...next, passwordHash };
      }
      userSeq += 1;
      const created: AuthUser = { id: `user-${userSeq}`, email, emailVerifiedAt: now };
      users.set(created.id, created);
      usersByEmail.set(email, created.id);
      passwordHashes.set(created.id, passwordHash);
      return { ...created, passwordHash };
    },
    async clearPasswordHash(email) {
      const id = usersByEmail.get(email);
      if (!id) return null;
      passwordHashes.delete(id);
      return id;
    },
    async clearLoginFailures(bucket) {
      lockouts.delete(bucket);
    },
    sessionCount() {
      return sessions.size;
    },
    userCount() {
      return users.size;
    },
    lockoutCount() {
      return lockouts.size;
    },
  };
}

let override: AuthStore | null = null;

export function setAuthStore(store: AuthStore | null): void {
  override = store;
}

export function resetAuthStore(): void {
  override = null;
}

export function authStoreOverride(): AuthStore | null {
  return override;
}
