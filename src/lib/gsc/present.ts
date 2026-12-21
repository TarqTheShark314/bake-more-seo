import { readStoredGscReason } from "@/lib/alerts/sync-warnings";
import { isSeededDemoSnapshot } from "@/lib/gsc/demo";
import { gscUsesLiveData } from "@/lib/gsc/mode";
import { gscQuickWins, gscQuickWinTables, type GscQuickWinTable } from "@/lib/gsc/quick-wins";
import { gscLockStartedAt, GSC_SYNC_LOCK_MS } from "@/lib/gsc/sync";
import type { GscSnapshotRow, GscSyncStatus, Stores } from "@/lib/store/types";

export const GSC_STALE_SYNC_MESSAGE = "That Search Console sync did not finish. Refresh Search Console to try again.";

export type GscQuickWinView = {
  period: string | null;
  rows: GscSnapshotRow[];
  hasSnapshot: boolean;
  live: boolean;
  status: GscSyncStatus | null;
  message: string | null;
  canRefresh: boolean;
  lastSyncAt: Date | null;
  storedError: string | null;
  periods: string[];
  tables: GscQuickWinTable[];
};

export async function loadGscQuickWins(
  stores: Stores,
  project: { id: string; gscProperty: string | null },
  env: Record<string, string | undefined>,
  now = new Date(),
): Promise<GscQuickWinView> {
  const live = gscUsesLiveData(env);
  const connection = await stores.gsc.getConnection(project.id);
  const snapshots = project.gscProperty ? await stores.gsc.listProject(project.id) : [];
  const visible = live ? snapshots.filter((row) => !isSeededDemoSnapshot(row)) : snapshots;
  const periods = [...new Set(visible.map((row) => row.period))];
  periods.sort((a, b) => b.localeCompare(a));
  const period = periods[0] ?? null;
  const periodRows = period ? visible.filter((row) => row.period === period) : [];
  const hasSnapshot = periodRows.length > 0;
  let status = connection?.lastSyncStatus ?? null;
  let message = readStoredGscReason(connection?.lastSyncError).message || null;
  const started = connection && status === "loading" ? gscLockStartedAt(connection) : 0;
  const syncAge = started ? now.getTime() - started : 0;
  const staleLoading = status === "loading" && syncAge >= GSC_SYNC_LOCK_MS;
  if (hasSnapshot && status === "loading") {
    status = "ok";
    message = null;
  } else if (staleLoading) {
    status = "error";
    message = GSC_STALE_SYNC_MESSAGE;
  } else if (live && project.gscProperty && !connection && !hasSnapshot) {
    status = "error";
    message = "Connect Search Console again to load queries for this property.";
  } else if (live && connection && project.gscProperty && !hasSnapshot && (status === null || status === "loading")) {
    status = "loading";
    message = null;
  }
  return {
    period,
    rows: gscQuickWins(periodRows),
    hasSnapshot,
    live,
    status,
    message,
    canRefresh: connection !== null,
    lastSyncAt: connection?.lastSyncAt ?? null,
    storedError: connection?.lastSyncError ?? null,
    periods,
    tables: gscQuickWinTables(visible),
  };
}
