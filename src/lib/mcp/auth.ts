import { sharedSecretEqual } from "@/lib/schedule/auth";

export type McpAuth = { ok: true } | { ok: false; status: 401 | 503; message: string };

/**
 * Same shared app secret as `/api/schedule/*`. Empty `SCHEDULE_SECRET` disables
 * the endpoint. A missing or wrong credential is rejected. The secret is never
 * included in the message.
 */
export function authorizeMcp(
  env: NodeJS.ProcessEnv,
  authorization: string | null,
  apiKey: string | null,
): McpAuth {
  const secret = env.SCHEDULE_SECRET?.trim() ?? "";
  if (!secret) {
    return { ok: false, status: 503, message: "MCP is disabled until SCHEDULE_SECRET is set." };
  }
  const bearer = bearerToken(authorization);
  const headerKey = apiKey?.trim() || null;
  if (bearer && headerKey && !sharedSecretEqual(bearer, headerKey)) {
    return { ok: false, status: 401, message: "Unauthorized." };
  }
  const token = bearer ?? headerKey;
  if (!token || !sharedSecretEqual(token, secret)) {
    return { ok: false, status: 401, message: "Unauthorized." };
  }
  return { ok: true };
}

function bearerToken(authorization: string | null): string | null {
  if (!authorization) return null;
  const match = /^Bearer\s+(\S+)\s*$/i.exec(authorization);
  return match?.[1] ?? null;
}
