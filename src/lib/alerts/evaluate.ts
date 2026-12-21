import { latestTraffic, siteHealthScore } from "@/lib/alerts/metrics";
import { completeRuns } from "@/lib/audits/health";
import { GSC_SYNC_REASONS, gscSyncFingerprint, readStoredGscReason, recordGscSyncWarning, reuseGscSyncReason } from "@/lib/alerts/sync-warnings";
import { etMonthStart } from "@/lib/cache/ttl";
import { SPEND_WASTE_ALERT_USD } from "@/lib/cost/ledger";
import { formatUsd } from "@/lib/format";
import { healthDropped, rankDropped, trafficDropped } from "@/lib/alerts/rules";
import type { DomainHistoryRow } from "@/lib/dataforseo/types";
import { clientProjects } from "@/lib/projects/system";
import { aggregateRanks } from "@/lib/ranks/aggregate";
import { selectDomainEntry } from "@/lib/research/domain";
import { visibleCacheEntries } from "@/lib/research/live-cache";
import { PANEL_CACHE_SCAN } from "@/lib/research/panel-cache";
import type { Notification, Project, Stores } from "@/lib/store/types";

function rankSentence(keyword: string, device: string, delta: number): string {
  const places = Math.abs(delta);
  return `${keyword} (${device}) fell ${places} position${places === 1 ? "" : "s"}.`;
}

async function healthPair(stores: Stores, projectId: string): Promise<{ current: number | null; previous: number | null; runId: string | null }> {
  const runs = completeRuns(await stores.audits.listRuns(projectId, 40));
  const latest = runs[0];
  if (!latest) return { current: null, previous: null, runId: null };
  const previous = runs[1] ?? null;
  const [latestIssues, previousIssues] = await Promise.all([
    stores.audits.listIssues(projectId, latest.id),
    previous ? stores.audits.listIssues(projectId, previous.id) : Promise.resolve([]),
  ]);
  return {
    current: siteHealthScore({ pagesCrawled: latest.pagesCrawled, coverage: latest.coverage, issues: latestIssues }),
    previous: previous ? siteHealthScore({ pagesCrawled: previous.pagesCrawled, coverage: previous.coverage, issues: previousIssues }) : null,
    runId: latest.id,
  };
}

async function trafficPair(stores: Stores, project: Project): Promise<{ current: number | null; previous: number | null }> {
  const entries = visibleCacheEntries(await stores.cache.list(project.id, "labs.historical_rank_overview", PANEL_CACHE_SCAN));
  const entry = selectDomainEntry(entries, project.primaryDomain);
  const rows = Array.isArray(entry?.rows) ? (entry.rows as DomainHistoryRow[]) : [];
  return latestTraffic(rows);
}

export async function evaluateProjectAlerts(stores: Stores, project: Project, now = new Date()): Promise<Notification[]> {
  if (project.systemKey !== null) return [];
  const settings = await stores.alerts.getSettings(project.id);
  const saved: Notification[] = [];

  const latestRank = await stores.ranks.latestCompleted(project.id);
  if (latestRank) {
    const previous = await stores.ranks.previousCompleted(project.id, latestRank.startedAt);
    const [currentRows, previousRows] = await Promise.all([
      stores.ranks.listResults(project.id, latestRank.id),
      previous ? stores.ranks.listResults(project.id, previous.id) : Promise.resolve([]),
    ]);
    const snapshot = aggregateRanks({
      primaryDomain: project.primaryDomain,
      competitors: project.rankCompetitorDomains,
      current: currentRows,
      previous: previousRows,
    });
    const dropped = snapshot.rows.filter((row) => rankDropped(row.delta, settings.rankDropPositions));
    if (dropped.length > 0) {
      const notice = await stores.alerts.insertNotification({
        projectId: project.id,
        kind: "rank_drop",
        fingerprint: `rank:${latestRank.id}`,
        title: `${project.name}: rankings dropped`,
        body: dropped.slice(0, 8).map((row) => rankSentence(row.keyword, row.device, row.delta ?? 0)).join(" "),
        createdAt: now,
      });
      if (notice) saved.push(notice);
    }
  }

  const health = await healthPair(stores, project.id);
  if (health.runId && healthDropped(health.current, health.previous, settings.healthDropPoints)) {
    const notice = await stores.alerts.insertNotification({
      projectId: project.id,
      kind: "health_drop",
      fingerprint: `health:${health.runId}`,
      title: `${project.name}: site health dropped`,
      body: `Site health is ${health.current} after falling from ${health.previous}.`,
      createdAt: now,
    });
    if (notice) saved.push(notice);
  }

  const traffic = await trafficPair(stores, project);
  if (trafficDropped(traffic.current, traffic.previous, settings.trafficDropPct)) {
    const notice = await stores.alerts.insertNotification({
      projectId: project.id,
      kind: "traffic_drop",
      fingerprint: `traffic:${Math.round(traffic.previous ?? 0)}:${Math.round(traffic.current ?? 0)}`,
      title: `${project.name}: traffic dropped`,
      body: `Estimated organic traffic moved from ${Math.round(traffic.previous ?? 0)} to ${Math.round(traffic.current ?? 0)}.`,
      createdAt: now,
    });
    if (notice) saved.push(notice);
  }

  saved.push(...(await failedJobNotices(stores, project, now)));
  const waste = await stores.spend.wasteForProject(project.id, etMonthStart(now));
  if (waste >= SPEND_WASTE_ALERT_USD) {
    const month = etMonthStart(now).toISOString().slice(0, 7);
    const notice = await stores.alerts.insertNotification({
      projectId: project.id,
      kind: "spend_waste",
      fingerprint: `spend:${month}`,
      title: `${project.name}: paid calls were wasted`,
      body: `Flagged live waste this month is ${formatUsd(waste)}. Aborted-after-send and retry-rebuy rows are on the Spend page. Simulated spend is not included.`,
      createdAt: now,
    });
    if (notice) saved.push(notice);
  }
  return saved;
}

async function failedJobNotices(stores: Stores, project: Project, now: Date): Promise<Notification[]> {
  const saved: Notification[] = [];
  const push = async (fingerprint: string, title: string, body: string) => {
    const notice = await stores.alerts.insertNotification({
      projectId: project.id,
      kind: "job_failed",
      fingerprint,
      title,
      body,
      createdAt: now,
    });
    if (notice) saved.push(notice);
  };

  const rank = (await stores.ranks.listChecks(project.id, 8)).find((check) => check.status === "failed");
  if (rank) await push(`job:rank:${rank.id}`, `${project.name}: rank check failed`, rank.error ?? "The rank check failed.");

  const audit = (await stores.audits.listRuns(project.id, 8)).find((run) => run.status === "failed");
  if (audit) await push(`job:audit:${audit.id}`, `${project.name}: site audit failed`, audit.error ?? "The site audit failed.");

  const aeo = (await stores.aeo.listChecks(project.id, 8)).find((check) => check.status === "failed");
  if (aeo) await push(`job:aeo:${aeo.id}`, `${project.name}: AEO check failed`, aeo.error ?? "The AEO check failed.");

  const gsc = await stores.gsc.getConnection(project.id);
  if (gsc?.lastSyncStatus === "error") {
    const open = await stores.alerts.listByFingerprints(project.id, GSC_SYNC_REASONS.map(gscSyncFingerprint));
    const stored = readStoredGscReason(gsc.lastSyncError);
    const recorded = await recordGscSyncWarning(stores.alerts, {
      projectId: project.id,
      projectName: project.name,
      message: stored.message || "The Search Console sync failed.",
      reason: reuseGscSyncReason(gsc.lastSyncError, open.map((notice) => notice.fingerprint)) ?? undefined,
      now,
    });
    if (recorded.created) saved.push(recorded.notice);
  }

  return saved;
}

export async function evaluateClientAlerts(stores: Stores, now = new Date()): Promise<Notification[]> {
  const projects = clientProjects(await stores.projects.list());
  const notices: Notification[] = [];
  for (const project of projects) notices.push(...(await evaluateProjectAlerts(stores, project, now)));
  return notices;
}
