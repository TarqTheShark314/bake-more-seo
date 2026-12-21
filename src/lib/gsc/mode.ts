/**
 * Vercel preview and `vercel dev` set NODE_ENV=production. Those are not the
 * production deployment. A production deployment never shows or seeds demo
 * Search Console rows, even when GSC_MODE=mock.
 */
export function isProductionGscEnv(env: Record<string, string | undefined>): boolean {
  const vercel = env.VERCEL_ENV?.trim().toLowerCase();
  if (vercel === "preview" || vercel === "development") return false;
  if (vercel === "production") return true;
  return env.NODE_ENV?.trim().toLowerCase() === "production";
}

/** Live Search Console data, not the pie-query fixture. */
export function gscUsesLiveData(env: Record<string, string | undefined>): boolean {
  if (isProductionGscEnv(env)) return true;
  const mode = env.GSC_MODE?.trim().toLowerCase();
  if (mode === "live") return true;
  if (mode === "mock") return false;
  return Boolean(env.GOOGLE_CLIENT_ID?.trim() && env.GOOGLE_CLIENT_SECRET?.trim());
}

export function gscAllowsDemoRows(env: Record<string, string | undefined>): boolean {
  return !gscUsesLiveData(env);
}
