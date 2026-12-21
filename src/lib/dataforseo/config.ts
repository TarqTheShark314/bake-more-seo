export type DataForSeoConfig =
  | { mode: "mock"; reason: "explicit" | "missing-credentials" }
  | { mode: "live" }
  | { mode: "misconfigured"; message: string };

export const MISSING_DATAFORSEO_CREDENTIALS =
  "DataForSEO credentials are missing. Set DATAFORSEO_LOGIN and DATAFORSEO_PASSWORD, or set DATAFORSEO_MODE=mock to use local fixtures. No vendor call was made.";

/**
 * Vercel preview and `vercel dev` set NODE_ENV=production. Those stay off the
 * production fail-closed path so an explicit DATAFORSEO_MODE=mock preview can
 * keep fixtures. A production deployment, or any other NODE_ENV=production
 * process, does not.
 */
export function isProductionDataForSeoEnv(env: Record<string, string | undefined>): boolean {
  const vercel = env.VERCEL_ENV?.trim().toLowerCase();
  if (vercel === "preview" || vercel === "development") return false;
  if (vercel === "production") return true;
  return env.NODE_ENV?.trim().toLowerCase() === "production";
}

export function resolveDataForSeoConfig(env: Record<string, string | undefined>): DataForSeoConfig {
  const mode = env.DATAFORSEO_MODE?.trim().toLowerCase();
  const login = env.DATAFORSEO_LOGIN?.trim() ?? "";
  const password = env.DATAFORSEO_PASSWORD?.trim() ?? "";
  const hasCredentials = login.length > 0 && password.length > 0;

  if (mode && mode !== "mock" && mode !== "live") {
    return {
      mode: "misconfigured",
      message: "DATAFORSEO_MODE must be mock or live.",
    };
  }
  if (mode === "live" && !hasCredentials) {
    return {
      mode: "misconfigured",
      message: "DATAFORSEO_MODE=live requires DATAFORSEO_LOGIN and DATAFORSEO_PASSWORD. No vendor call was made.",
    };
  }
  if (mode === "mock") return { mode: "mock", reason: "explicit" };
  if (mode === "live") return { mode: "live" };
  if (hasCredentials) return { mode: "live" };
  if (isProductionDataForSeoEnv(env)) {
    return { mode: "misconfigured", message: MISSING_DATAFORSEO_CREDENTIALS };
  }
  return { mode: "mock", reason: "missing-credentials" };
}
