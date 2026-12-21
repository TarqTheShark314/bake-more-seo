import { createPostgresAuthStore } from "@/db/auth-store";
import { authStoreOverride, type AuthStore } from "@/lib/auth/store";

let postgresStore: AuthStore | null = null;

export function getAuthStore(): AuthStore {
  return authStoreOverride() ?? postgresStore ?? (postgresStore = createPostgresAuthStore());
}
