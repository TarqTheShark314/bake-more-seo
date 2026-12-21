import { SESSION_COOKIE } from "@/lib/auth/constants";
import { hashToken, newToken } from "@/lib/auth/crypto";
import { createMemoryAuthStore, resetAuthStore, setAuthStore, type MemoryAuthStore } from "@/lib/auth/store";

export const TEST_AUTH_SECRET = "test-auth-secret-0123456789abcdef";

const KEYS = ["AUTH_SECRET", "AUTH_URL", "AUTH_EMAIL_FROM", "SENDGRID_API_KEY"] as const;
const ORIGINAL = new Map(KEYS.map((key) => [key, process.env[key]]));

export function applyTestAuthEnv(): void {
  process.env.AUTH_SECRET = TEST_AUTH_SECRET;
  process.env.AUTH_URL = "https://seo.example.com";
  process.env.AUTH_EMAIL_FROM = "Bake More SEO <seo@bakemorepies.com>";
  process.env.SENDGRID_API_KEY = "SG.test-key";
}

export function clearTestAuth(): void {
  for (const key of KEYS) {
    const original = ORIGINAL.get(key);
    if (original === undefined) delete process.env[key];
    else process.env[key] = original;
  }
  resetAuthStore();
}

export async function signInTestUser(email = "ada@bakemorepies.com"): Promise<{ userId: string; cookie: string; store: MemoryAuthStore }> {
  applyTestAuthEnv();
  const store = createMemoryAuthStore();
  setAuthStore(store);
  const now = Date.now();
  const user = await store.upsertVerifiedUser(email, now);
  const token = newToken();
  await store.insertSession({
    userId: user.id,
    tokenHash: hashToken(token, TEST_AUTH_SECRET),
    expiresAt: now + 60 * 60 * 1000,
    now,
  });
  return { userId: user.id, cookie: `${SESSION_COOKIE}=${token}`, store };
}
