import { agencyEmail, rateLimitMailbox } from "@/lib/auth/allowlist";
import { getAuthStore } from "@/lib/auth/current";
import { hashPassword, passwordPolicy } from "@/lib/auth/password";
import { isAuthSchemaGap } from "@/lib/auth/schema-error";

export type BootstrapResult = { ok: true; email: string } | { ok: false; error: string };

/** Password from NEW_PASSWORD or stdin. Never from argv. */
export function readBootstrapPassword(input: {
  envPassword: string | undefined;
  stdin: string | null;
  stdinIsTTY: boolean;
}): { ok: true; password: string } | { ok: false; error: string } {
  if (typeof input.envPassword === "string" && input.envPassword.length > 0) return { ok: true, password: input.envPassword };
  if (!input.stdinIsTTY && input.stdin !== null) {
    const password = input.stdin.replace(/\r?\n$/, "");
    if (!password) return { ok: false, error: "Password was empty." };
    return { ok: true, password };
  }
  return { ok: false, error: "Set NEW_PASSWORD with read -rs, or pipe the password on stdin." };
}

export async function clearPassword(input: { email: string; now: number }): Promise<BootstrapResult> {
  const email = agencyEmail(input.email);
  if (!email) return { ok: false, error: "That email is not on the agency allowlist." };
  try {
    const store = getAuthStore();
    const userId = await store.clearPasswordHash(email);
    if (!userId) return { ok: false, error: "That email has no account." };
    await store.revokeOtherSessions(userId, null);
    await store.clearLoginFailures(`password-email:${rateLimitMailbox(email)}`);
    return { ok: true, email };
  } catch (error) {
    if (isAuthSchemaGap(error)) return { ok: false, error: "Migration 0027 is not applied." };
    return { ok: false, error: "Password was not cleared." };
  }
}

export async function bootstrapPassword(input: { email: string; password: string; now: number }): Promise<BootstrapResult> {
  const email = agencyEmail(input.email);
  if (!email) return { ok: false, error: "That email is not on the agency allowlist." };
  const policy = passwordPolicy(input.password);
  if (!policy.ok) return { ok: false, error: policy.error };
  try {
    const store = getAuthStore();
    const user = await store.upsertVerifiedUser(email, input.now);
    const passwordHash = await hashPassword(policy.password);
    await store.setPasswordHash(user.id, passwordHash, input.now);
    await store.revokeOtherSessions(user.id, null);
    await store.clearLoginFailures(`password-email:${rateLimitMailbox(email)}`);
    return { ok: true, email };
  } catch (error) {
    if (isAuthSchemaGap(error)) return { ok: false, error: "Migration 0027 is not applied." };
    return { ok: false, error: "Password was not set." };
  }
}
