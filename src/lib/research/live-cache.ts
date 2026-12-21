import { resolveDataForSeoConfig } from "@/lib/dataforseo/config";

/** While DataForSEO is live, a stored mock snapshot is not the current result. */
export function visibleCacheEntries<T extends { source: "live" | "mock" }>(entries: T[], env: NodeJS.ProcessEnv = process.env): T[] {
  if (resolveDataForSeoConfig(env).mode !== "live") return entries;
  return entries.filter((entry) => entry.source !== "mock");
}
