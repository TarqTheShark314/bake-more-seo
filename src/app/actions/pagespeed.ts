"use server";

import { requireUser } from "@/lib/auth/guard";
import { revalidatePath } from "next/cache";
import { cacheKey } from "@/lib/cache/key";
import { CACHE_TTL_MS, expiresAt } from "@/lib/cache/ttl";
import { keepStoredPagespeed, loadProjectPagespeed } from "@/lib/audits/pagespeed";
import { getRuntime, isUuid } from "@/server/runtime";

/** Stores one mobile PageSpeed result. The audit page reads it and does not call PageSpeed while rendering. */
export async function runPagespeedAction(formData: FormData): Promise<void> {
  await requireUser();
  const projectId = String(formData.get("projectId") ?? "");
  if (!isUuid(projectId)) return;
  const runtime = getRuntime();
  const project = await runtime.stores.projects.get(projectId);
  if (!project) return;
  const vitals = await loadProjectPagespeed({ primaryDomain: project.primaryDomain, env: process.env });
  const now = new Date();
  const params = { url: project.primaryDomain, strategy: "mobile" };
  const key = cacheKey("pagespeed.origin", params);
  const previous = await runtime.stores.cache.get(projectId, "pagespeed.origin", key.hash);
  if (keepStoredPagespeed(vitals, previous?.rows[0])) {
    revalidatePath(`/projects/${projectId}/audit`);
    return;
  }
  await runtime.stores.cache.upsert({
    projectId,
    endpoint: "pagespeed.origin",
    paramsHash: key.hash,
    params: key.canonical,
    rawPayload: { strategy: "mobile" },
    rows: [vitals],
    meta: { totalCount: 1, itemsCount: 1 },
    costUsd: 0,
    source: "live",
    fetchedAt: now,
    expiresAt: expiresAt(now, CACHE_TTL_MS["pagespeed.origin"]),
  });
  revalidatePath(`/projects/${projectId}/audit`);
}
