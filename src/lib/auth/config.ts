import { MIN_AUTH_SECRET_LENGTH } from "@/lib/auth/constants";

export type AuthConfig = {
  ok: true;
  secret: string;
  url: string;
};

export type AuthConfigFailure = {
  ok: false;
  missing: string[];
};

const REQUIRED = ["AUTH_SECRET", "AUTH_URL"] as const;

/** Password sign-in and session checks use this. Missing or invalid values fail closed. */
export function authConfig(env: NodeJS.ProcessEnv): AuthConfig | AuthConfigFailure {
  const missing: string[] = [];
  const secret = env.AUTH_SECRET?.trim() ?? "";
  if (secret.length < MIN_AUTH_SECRET_LENGTH) missing.push("AUTH_SECRET");
  const url = parseAuthUrl(env.AUTH_URL);
  if (!url) missing.push("AUTH_URL");
  if (missing.length > 0 || !url) return { ok: false, missing };
  return { ok: true, secret, url };
}

export function signInClosedMessage(missing: readonly string[]): string {
  const names = missing.length > 0 ? missing : [...REQUIRED];
  return `Sign-in is off until the server has ${formatList(names)}. Nobody can enter the workspace until those are set.`;
}

export function parseAuthUrl(value: string | undefined): string | null {
  const raw = value?.trim() ?? "";
  if (!raw) return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.username || url.password || url.search || url.hash) return null;
  if (url.pathname !== "/" && url.pathname !== "") return null;
  if (url.protocol === "https:") return url.origin;
  const local = url.hostname === "localhost" || url.hostname === "127.0.0.1";
  if (url.protocol === "http:" && local) return url.origin;
  return null;
}

function formatList(items: readonly string[]): string {
  if (items.length === 1) return items[0] ?? "";
  if (items.length === 2) return `${items[0]} and ${items[1]}`;
  return `${items.slice(0, -1).join(", ")}, and ${items[items.length - 1]}`;
}
