import type { GscFetch } from "@/lib/gsc/analytics";
import { loadGscQuickWins, type GscQuickWinView } from "@/lib/gsc/present";
import { handleGscSync } from "@/lib/gsc/sync";
import type { GscSyncStatus, Stores } from "@/lib/store/types";

/** Start a sync only when nothing has been recorded yet. An in-flight or stale `loading` row is left alone. */
export function gscLandingNeedsSync(
  view: Pick<GscQuickWinView, "live" | "canRefresh" | "hasSnapshot">,
  hasProperty: boolean,
  rawStatus: GscSyncStatus | null,
): boolean {
  if (!view.live || !view.canRefresh || !hasProperty || view.hasSnapshot) return false;
  return rawStatus === null;
}

/**
 * First render after a property is saved and no sync has been recorded.
 * Does not call handleGscSync while status is `loading`: that row is either
 * an in-flight sync (the page polls) or a stale one (the page offers Refresh).
 */
export async function loadReadyGscQuickWins(
  stores: Stores,
  project: { id: string; gscProperty: string | null },
  env: Record<string, string | undefined>,
  fetchImpl?: GscFetch,
  now = new Date(),
): Promise<GscQuickWinView> {
  const connection = await stores.gsc.getConnection(project.id);
  const rawStatus = connection?.lastSyncStatus ?? null;
  const first = await loadGscQuickWins(stores, project, env, now);
  if (!gscLandingNeedsSync(first, project.gscProperty !== null, rawStatus)) return first;
  await handleGscSync({ stores, projectId: project.id, env, fetchImpl, now });
  return loadGscQuickWins(stores, project, env, now);
}
