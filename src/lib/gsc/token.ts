import { decryptGscRefreshToken, encryptGscRefreshToken, gscEncryptionSecret } from "@/lib/gsc/crypto";
import type { Stores } from "@/lib/store/types";

export async function persistGscRefreshToken(
  stores: Stores,
  env: Record<string, string | undefined>,
  projectId: string,
  refreshToken: string,
  now = new Date(),
): Promise<{ ok: true } | { ok: false }> {
  const secret = gscEncryptionSecret(env);
  if (!secret || refreshToken.trim().length < 8) return { ok: false };
  const ciphertext = encryptGscRefreshToken(refreshToken, secret);
  if (ciphertext.includes(refreshToken)) return { ok: false };
  await stores.gsc.saveConnection(projectId, ciphertext, now);
  return { ok: true };
}

export function readStoredGscRefreshToken(ciphertext: string, env: Record<string, string | undefined>): string | null {
  const secret = gscEncryptionSecret(env);
  if (!secret) return null;
  try {
    const plaintext = decryptGscRefreshToken(ciphertext, secret);
    return plaintext.length > 0 ? plaintext : null;
  } catch {
    return null;
  }
}
