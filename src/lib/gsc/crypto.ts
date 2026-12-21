import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

export const GSC_TOKEN_ENCRYPTION_KEY = "GSC_TOKEN_ENCRYPTION_KEY";
const KEY_MIN_LENGTH = 32;
const VERSION = "v1";

export function gscEncryptionSecret(env: Record<string, string | undefined>): string | null {
  const value = env[GSC_TOKEN_ENCRYPTION_KEY]?.trim() ?? "";
  if (value.length < KEY_MIN_LENGTH) return null;
  return value;
}

function keyBytes(secret: string): Buffer {
  return createHash("sha256").update(secret, "utf8").digest();
}

/** AES-256-GCM ciphertext. The plaintext never appears in the returned string. */
export function encryptGscRefreshToken(plaintext: string, secret: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", keyBytes(secret), iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [VERSION, iv.toString("base64url"), tag.toString("base64url"), ciphertext.toString("base64url")].join(".");
}

export function decryptGscRefreshToken(payload: string, secret: string): string {
  const parts = payload.split(".");
  if (parts.length !== 4 || parts[0] !== VERSION) throw new Error("Search Console token could not be read.");
  const iv = parts[1] ?? "";
  const tag = parts[2] ?? "";
  const data = parts[3] ?? "";
  try {
    const decipher = createDecipheriv("aes-256-gcm", keyBytes(secret), Buffer.from(iv, "base64url"));
    decipher.setAuthTag(Buffer.from(tag, "base64url"));
    return Buffer.concat([decipher.update(Buffer.from(data, "base64url")), decipher.final()]).toString("utf8");
  } catch {
    throw new Error("Search Console token could not be read.");
  }
}
