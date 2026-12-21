import { randomBytes } from "node:crypto";
import { hash as argonHash, verify as argonVerify, type Options } from "@node-rs/argon2";
import { COMMON_PASSWORD_TEXT } from "@/lib/auth/common-passwords";
import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from "@/lib/auth/constants";

/**
 * OWASP argon2id parameters. @node-rs/argon2 compares the digest in constant time.
 * Unknown accounts verify a cached dummy hash so the missing-user path does the same work.
 */
/** Argon2id. The package enum is a const enum, which isolatedModules cannot import. */
const ARGON_OPTIONS = {
  memoryCost: 19456,
  timeCost: 2,
  parallelism: 1,
  outputLen: 32,
  algorithm: 2,
} as Options;

const COMMON_PASSWORDS = new Set(
  COMMON_PASSWORD_TEXT.split("\n")
    .map((line) => line.trim().toLowerCase())
    .filter(Boolean),
);

let passwordVerifyCount = 0;

/** How many times a password digest was checked since the last reset. Tests use this. */
export function passwordVerifications(): number {
  return passwordVerifyCount;
}

export function resetPasswordVerifications(): void {
  passwordVerifyCount = 0;
}

export type PasswordPolicyResult = { ok: true; password: string } | { ok: false; error: string };

export function normalizePassword(password: string): string {
  return password.normalize("NFKC");
}

export function passwordPolicy(password: string): PasswordPolicyResult {
  if (typeof password !== "string") return { ok: false, error: "Use at least 12 characters." };
  const normalized = normalizePassword(password);
  if (normalized.length < PASSWORD_MIN_LENGTH) return { ok: false, error: "Use at least 12 characters." };
  if (normalized.length > PASSWORD_MAX_LENGTH) return { ok: false, error: "Use at most 128 characters." };
  if (COMMON_PASSWORDS.has(normalized.toLowerCase())) return { ok: false, error: "That password is too common." };
  return { ok: true, password: normalized };
}

export async function hashPassword(password: string): Promise<string> {
  return argonHash(normalizePassword(password), ARGON_OPTIONS);
}

let dummyHash: Promise<string> | null = null;

export function dummyPasswordHash(): Promise<string> {
  dummyHash ??= hashPassword(randomBytes(32).toString("base64url"));
  return dummyHash;
}

/**
 * @node-rs/argon2 compares the digest in constant time.
 * A malformed hash returns false. Callers verify a dummy hash when no account exists.
 */
export async function verifyPassword(password: string, encoded: string): Promise<boolean> {
  try {
    const normalized = normalizePassword(password);
    if (normalized.length === 0 || normalized.length > PASSWORD_MAX_LENGTH) return false;
    passwordVerifyCount += 1;
    return await argonVerify(encoded, normalized);
  } catch {
    return false;
  }
}
