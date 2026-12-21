import { createHash, timingSafeEqual } from "node:crypto";

export type ScheduleAuth =
  | { ok: true }
  | { ok: false; status: 401 | 503; message: string };

/** Fail closed. n8n must send `Authorization: Bearer $SCHEDULE_SECRET`. */
export function authorizeSchedule(env: NodeJS.ProcessEnv, authorization: string | null): ScheduleAuth {
  const secret = env.SCHEDULE_SECRET?.trim() ?? "";
  if (!secret) {
    return {
      ok: false,
      status: 503,
      message: "Schedule endpoints are disabled until SCHEDULE_SECRET is set.",
    };
  }
  const token = bearerToken(authorization);
  if (!token || !safeEqual(token, secret)) {
    return { ok: false, status: 401, message: "Unauthorized." };
  }
  return { ok: true };
}

function bearerToken(authorization: string | null): string | null {
  if (!authorization) return null;
  const match = /^Bearer\s+(\S+)\s*$/i.exec(authorization);
  return match?.[1] ?? null;
}

/** Compare two secrets without leaking length or contents through timing. */
export function sharedSecretEqual(left: string, right: string): boolean {
  const a = createHash("sha256").update(left).digest();
  const b = createHash("sha256").update(right).digest();
  return timingSafeEqual(a, b);
}

function safeEqual(left: string, right: string): boolean {
  return sharedSecretEqual(left, right);
}
