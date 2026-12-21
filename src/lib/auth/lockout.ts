import { PASSWORD_LOCKOUT_BASE_MS, PASSWORD_LOCKOUT_MAX_MS } from "@/lib/auth/constants";

/** Delay once the failure count is past the limit. The attempt that reaches the limit is still checked. */
export function lockoutDelayMs(failures: number, limit: number): number | null {
  if (!Number.isFinite(failures) || !Number.isFinite(limit) || failures <= limit || limit < 1) return null;
  const steps = Math.min(failures - limit - 1, 10);
  const delay = PASSWORD_LOCKOUT_BASE_MS * 2 ** steps;
  return Math.min(delay, PASSWORD_LOCKOUT_MAX_MS);
}

export function isLockActive(lockedUntil: number | null, now: number): boolean {
  return lockedUntil !== null && lockedUntil > now;
}
