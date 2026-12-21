export class AuthSchemaError extends Error {
  constructor(message = "Migration 0027 is not applied.") {
    super(message);
    this.name = "AuthSchemaError";
  }
}

/** True when password columns or the lockout table are not in the database yet. */
export function isAuthSchemaGap(error: unknown): boolean {
  if (error instanceof AuthSchemaError) return true;
  const pending: unknown[] = [error];
  const seen = new Set<unknown>();
  while (pending.length > 0) {
    const current = pending.shift();
    if (!current || typeof current !== "object" || seen.has(current)) continue;
    seen.add(current);
    const record = current as { code?: unknown; message?: unknown; cause?: unknown };
    if (record.code === "42703" || record.code === "42P01") return true;
    if (typeof record.message === "string" && /password_hash|auth_login_lockouts/i.test(record.message)) return true;
    if (record.cause) pending.push(record.cause);
  }
  return false;
}

export function rethrowSchemaGap(error: unknown): never {
  if (isAuthSchemaGap(error)) throw new AuthSchemaError();
  throw error;
}
