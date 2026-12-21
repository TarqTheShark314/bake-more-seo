import { cache } from "react";
import { agencyEmail, rateLimitMailbox } from "@/lib/auth/allowlist";
import { authConfig, signInClosedMessage } from "@/lib/auth/config";
import { CLAIM_IP_LIMIT, CLAIM_IP_WINDOW_MS, PASSWORD_EMAIL_LIMIT, PASSWORD_IP_LIMIT, PASSWORD_MAX_LENGTH, RATE_WINDOW_MS, SESSION_TTL_MS } from "@/lib/auth/constants";
import { hashToken, newToken } from "@/lib/auth/crypto";
import { getAuthStore } from "@/lib/auth/current";
import { dummyPasswordHash, hashPassword, passwordPolicy, verifyPassword } from "@/lib/auth/password";
import { isAuthSchemaGap } from "@/lib/auth/schema-error";
import type { AuthUser } from "@/lib/auth/store";

export const EMAIL_SIGN_IN_DISABLED = "Email sign-in is disabled. Use your password.";
export const PASSWORD_GENERIC_ERROR = "Incorrect email or password";
export const PASSWORD_DOMAIN_ERROR = "Use your @partneragency.com or @bakemorepies.com email";
export const ACCOUNT_EXISTS_ERROR = "An account with this email already exists, sign in instead";
export const FORGOT_PASSWORD_NOTE = "Contact your team lead to reset your password.";
export const PASSWORD_MIGRATION_ERROR = "Password sign-in is unavailable until migration 0027 is applied.";
export const CURRENT_PASSWORD_ERROR = "The current password is incorrect.";
export const NO_PASSWORD_ERROR = "This account has no password yet. Create one on the sign-up page.";
export type MagicLinkResult = { ok: true } | { ok: false; error: string };
export type VerifyResult = { ok: true; sessionToken: string; user: AuthUser } | { ok: false; error: string };

/** How long a lockout tells the person to wait. At least one minute, then hours past 59 minutes. */
export function passwordRateMessage(retryAt: number | null, now: number): string {
  const remainingMs = retryAt != null && retryAt > now ? retryAt - now : 60_000;
  const minutes = Math.max(1, Math.ceil(remainingMs / 60_000));
  if (minutes < 60) return `Too many attempts. Try again in ${minutes} ${minutes === 1 ? "minute" : "minutes"}.`;
  const hours = Math.max(1, Math.ceil(minutes / 60));
  return `Too many attempts. Try again in ${hours} ${hours === 1 ? "hour" : "hours"}.`;
}
export type PasswordChangeResult = { ok: true } | { ok: false; error: string };

/** Email sign-in cannot mint a session. */
export async function requestMagicLink(_input: { email: string; ip: string; now: number }): Promise<MagicLinkResult> {
  return { ok: false, error: EMAIL_SIGN_IN_DISABLED };
}

/** A verify token cannot mint a session. */
export async function consumeMagicLink(_input: { token: string | null; ip: string; now: number }): Promise<VerifyResult> {
  return { ok: false, error: EMAIL_SIGN_IN_DISABLED };
}

export async function signInWithPassword(input: { email: string; password: string; ip: string; now: number }): Promise<VerifyResult> {
  const config = authConfig(process.env);
  if (!config.ok) return { ok: false, error: signInClosedMessage(config.missing) };

  try {
    const guard = await guardPasswordAttempt(input);
    if (!guard.ok) return { ok: false, error: guard.error };
    const store = getAuthStore();
    const user = await store.readUserForPassword(guard.email);
    const presented = typeof input.password === "string" ? input.password.normalize("NFKC") : "";
    const usable = presented.length > 0 && presented.length <= PASSWORD_MAX_LENGTH;
    if (!user?.passwordHash) {
      await verifyPassword("dummy-stand-in-password", await dummyPasswordHash());
      return { ok: false, error: PASSWORD_GENERIC_ERROR };
    }
    const matches = usable && (await verifyPassword(presented, user.passwordHash));
    if (!matches || !user.emailVerifiedAt) return { ok: false, error: PASSWORD_GENERIC_ERROR };
    return openSession(user, guard, input.now, config.secret, true);
  } catch (error) {
    if (isAuthSchemaGap(error)) return { ok: false, error: PASSWORD_MIGRATION_ERROR };
    throw error;
  }
}

export async function claimPassword(input: {
  email: string;
  password: string;
  confirm: string;
  ip: string;
  now: number;
}): Promise<VerifyResult> {
  const config = authConfig(process.env);
  if (!config.ok) return { ok: false, error: signInClosedMessage(config.missing) };

  try {
    const guard = await guardPasswordAttempt(input);
    if (!guard.ok) {
      const who = guard.reason === "disallowed-domain" ? claimAuditEmail(input.email) : guard.email;
      logPasswordClaim(who, input.ip, input.now, "rejected", guard.reason);
      return { ok: false, error: guard.error };
    }
    if (input.password !== input.confirm) {
      logPasswordClaim(guard.email, input.ip, input.now, "rejected", "mismatch");
      return { ok: false, error: "Those passwords do not match." };
    }
    const policy = passwordPolicy(input.password);
    if (!policy.ok) return policy;
    const claimBucket = `claim:${input.ip}`;
    const slot = await getAuthStore().reserveClaimSlot(claimBucket, input.now, CLAIM_IP_LIMIT, CLAIM_IP_WINDOW_MS);
    if (!slot.reserved) {
      logPasswordClaim(guard.email, input.ip, input.now, "rejected", "rate-limited");
      return { ok: false, error: passwordRateMessage(slot.updatedAt + CLAIM_IP_WINDOW_MS, input.now) };
    }
    let heldClaimSlot = true;
    try {
      const passwordHash = await hashPassword(policy.password);
      const claimed = await getAuthStore().claimUnclaimedPassword({
        email: guard.email,
        passwordHash,
        now: input.now,
      });
      if (!claimed?.emailVerifiedAt) {
        heldClaimSlot = false;
        await getAuthStore().releaseClaimSlot(claimBucket);
        logPasswordClaim(guard.email, input.ip, input.now, "rejected", "already-claimed");
        return { ok: false, error: ACCOUNT_EXISTS_ERROR };
      }
      heldClaimSlot = false;
      logPasswordClaim(guard.email, input.ip, input.now, "claimed");
      return openSession(claimed, guard, input.now, config.secret, false);
    } catch (error) {
      if (heldClaimSlot) await getAuthStore().releaseClaimSlot(claimBucket).catch(() => undefined);
      throw error;
    }
  } catch (error) {
    if (isAuthSchemaGap(error)) return { ok: false, error: PASSWORD_MIGRATION_ERROR };
    throw error;
  }
}

/** Audit line for a claim. No password or hash. */
export function logPasswordClaim(
  email: string | undefined,
  ip: string,
  at: number,
  outcome: "claimed" | "rejected",
  reason?: "already-claimed" | "rate-limited" | "mismatch" | "disallowed-domain",
): void {
  const who = email ?? "unknown";
  const why = reason ? ` reason=${reason}` : "";
  console.info(`auth claim email=${who} ip=${ip} at=${new Date(at).toISOString()} outcome=${outcome}${why}`);
}

/** Address for an audit line. Drops blank, huge, or whitespace-bearing input. Never a password. */
function claimAuditEmail(input: unknown): string {
  if (typeof input !== "string") return "unknown";
  const email = input.normalize("NFKC").trim().toLowerCase();
  if (email.length === 0 || email.length > 254 || /[\s\u0000]/.test(email)) return "unknown";
  if (!/^[^@]+@[^@]+$/.test(email)) return "unknown";
  return email;
}

async function guardPasswordAttempt(input: { email: string; ip: string; now: number }): Promise<
  | { ok: true; email: string; emailBucket: string; ipBucket: string }
  | { ok: false; error: string; reason: "rate-limited" | "disallowed-domain"; email?: string }
> {
  const store = getAuthStore();
  await purgeExpiredThrottled(input.now);
  const ipBucket = `password-ip:${input.ip}`;
  const ipClaim = await store.claimLoginAttempt(ipBucket, input.now, PASSWORD_IP_LIMIT, RATE_WINDOW_MS);
  const email = agencyEmail(input.email) ?? undefined;
  if (ipClaim.failures > PASSWORD_IP_LIMIT) {
    return { ok: false, error: passwordRateMessage(ipClaim.lockedUntil, input.now), reason: "rate-limited", email };
  }
  if (!email) return { ok: false, error: PASSWORD_DOMAIN_ERROR, reason: "disallowed-domain" };
  const emailBucket = `password-email:${rateLimitMailbox(email)}`;
  const emailClaim = await store.claimLoginAttempt(emailBucket, input.now, PASSWORD_EMAIL_LIMIT, RATE_WINDOW_MS);
  if (emailClaim.failures > PASSWORD_EMAIL_LIMIT) {
    return { ok: false, error: passwordRateMessage(emailClaim.lockedUntil, input.now), reason: "rate-limited", email };
  }
  return { ok: true, email, emailBucket, ipBucket };
}

async function openSession(
  user: AuthUser,
  guard: { emailBucket: string; ipBucket: string },
  now: number,
  secret: string,
  clearIp: boolean,
): Promise<VerifyResult> {
  const store = getAuthStore();
  await store.clearLoginFailures(guard.emailBucket);
  if (clearIp) await store.clearLoginFailures(guard.ipBucket);
  const sessionToken = newToken();
  await store.insertSession({
    userId: user.id,
    tokenHash: hashToken(sessionToken, secret),
    expiresAt: now + SESSION_TTL_MS,
    now,
  });
  return {
    ok: true,
    sessionToken,
    user: { id: user.id, email: user.email, emailVerifiedAt: user.emailVerifiedAt },
  };
}

export async function changePassword(input: {
  sessionToken: string | null;
  currentPassword: string;
  nextPassword: string;
  now: number;
}): Promise<PasswordChangeResult> {
  const config = authConfig(process.env);
  if (!config.ok) return { ok: false, error: signInClosedMessage(config.missing) };
  const token = input.sessionToken?.trim() ?? "";
  if (!token) return { ok: false, error: "Sign in required." };
  const user = await readSessionUserUncached(token, input.now);
  if (!user) return { ok: false, error: "Sign in required." };

  const policy = passwordPolicy(input.nextPassword);
  if (!policy.ok) return policy;

  try {
    const stored = await getAuthStore().readUserForPassword(user.email);
    if (!stored?.passwordHash) return { ok: false, error: NO_PASSWORD_ERROR };
    const currentOk = await verifyPassword(input.currentPassword ?? "", stored.passwordHash);
    if (!currentOk) return { ok: false, error: CURRENT_PASSWORD_ERROR };
    const nextHash = await hashPassword(policy.password);
    const store = getAuthStore();
    await store.setPasswordHash(user.id, nextHash, input.now);
    await store.revokeOtherSessions(user.id, hashToken(token, config.secret));
    await store.clearLoginFailures(`password-email:${rateLimitMailbox(user.email)}`);
    return { ok: true };
  } catch (error) {
    if (isAuthSchemaGap(error)) return { ok: false, error: PASSWORD_MIGRATION_ERROR };
    throw error;
  }
}

async function readSessionUserUncached(token: string | null, now: number): Promise<AuthUser | null> {
  const config = authConfig(process.env);
  if (!config.ok || !token) return null;
  const user = await getAuthStore().readSession(hashToken(token, config.secret), now);
  if (!user?.emailVerifiedAt || !agencyEmail(user.email)) return null;
  return user;
}

/** One SELECT per token per request. Cleanup does not run here. */
export const readSessionUser = cache(readSessionUserUncached);

const CLEANUP_INTERVAL_MS = RATE_WINDOW_MS;
let lastPurgeAt = Number.NEGATIVE_INFINITY;

async function purgeExpiredThrottled(now: number): Promise<void> {
  if (now >= lastPurgeAt && now - lastPurgeAt < CLEANUP_INTERVAL_MS) return;
  lastPurgeAt = now;
  try {
    await getAuthStore().purgeExpired(now, RATE_WINDOW_MS);
  } catch {
    lastPurgeAt = Number.NEGATIVE_INFINITY;
  }
}

export async function revokeSession(token: string | null): Promise<void> {
  const config = authConfig(process.env);
  if (!config.ok || !token) return;
  await getAuthStore().deleteSession(hashToken(token, config.secret));
}
