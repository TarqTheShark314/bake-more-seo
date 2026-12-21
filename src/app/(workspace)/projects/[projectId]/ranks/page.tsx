import { requireUser } from "@/lib/auth/guard";
import { notFound } from "next/navigation";
import { RankWorkspace, type RankPageSnapshot } from "@/components/rank-workspace";
import { resolveDataForSeoConfig } from "@/lib/dataforseo/config";
import { weekStamp } from "@/lib/ranks/mock-serp";
import { billedKeywordKeysFromHashes, currentWeekPurchaseCounts, markCarriedOver, newestCheckNotes, presentRankKeywords, skippedKeysFromNote } from "@/lib/ranks/present";
import { loadProject, getWorkspaceRuntime } from "@/server/loaders";
import { isUuid } from "@/server/runtime";

export const metadata = { title: "Position tracking" };
export const maxDuration = 300;

export default async function RanksPage({ params }: { params: Promise<{ projectId: string }> }) {
  await requireUser();
  const { projectId } = await params;
  if (!isUuid(projectId)) notFound();
  const project = await loadProject(projectId);
  if (!project) notFound();
  const runtime = await getWorkspaceRuntime();
  const now = new Date();
  const weekStart = new Date(`${weekStamp(now)}T00:00:00.000Z`);
  const [keywords, checks, fingerprints] = await Promise.all([
    runtime.stores.ranks.listKeywords(projectId),
    runtime.stores.ranks.listChecks(projectId, 8),
    runtime.stores.spend.billedFingerprints(projectId, weekStart),
  ]);
  const newest = checks[0] ?? null;
  const { failedCheck, checkNote, failedThisWeek } = newestCheckNotes({ now, newest });
  const grouped = await runtime.stores.ranks.resultsForChecks(checks.map((check) => check.id));
  const byCheck = new Map<string, typeof grouped>();
  for (const row of grouped) {
    const list = byCheck.get(row.checkId) ?? [];
    list.push(row);
    byCheck.set(row.checkId, list);
  }
  const withResults = checks.filter((check) => (byCheck.get(check.id) ?? []).length > 0);
  const currentCheck = withResults[0] ?? null;
  const currentWeek = currentCheck ? weekStamp(currentCheck.startedAt) : null;
  const seenResult = new Set<string>();
  const currentResults = currentWeek
    ? checks
        .filter((check) => weekStamp(check.startedAt) === currentWeek)
        .flatMap((check) => byCheck.get(check.id) ?? [])
        .filter((row) => {
          const key = `${row.role}|${row.keyword.toLowerCase()}|${row.device}|${row.domain.toLowerCase()}`;
          if (seenResult.has(key)) return false;
          seenResult.add(key);
          return true;
        })
    : [];
  const previousCheck = currentCheck ? withResults.find((check) => weekStamp(check.startedAt) !== currentWeek) ?? null : null;
  const previousResults = previousCheck ? byCheck.get(previousCheck.id) ?? [] : [];
  const { buyableCount, refreshBuyableCount } = currentWeekPurchaseCounts({
    now,
    keywords,
    checks,
    results: grouped,
    languageCode: project.languageCode,
    billedHashes: fingerprints,
  });
  const billed = billedKeywordKeysFromHashes({
    keywords,
    languageCode: project.languageCode,
    hashes: fingerprints,
  });
  if (newest && weekStamp(newest.startedAt) === weekStamp(now)) {
    for (const key of skippedKeysFromNote(newest.error, keywords)) billed.add(key);
  }

  let snapshot: RankPageSnapshot | null = null;
  const displayCheck = currentCheck ?? newest;
  const priorWeek = Boolean(displayCheck && weekStamp(displayCheck.startedAt) !== weekStamp(now));
  if (displayCheck && (currentResults.length > 0 || keywords.length > 0)) {
    const presented = presentRankKeywords({
      keywords,
      current: currentResults,
      previous: previousResults,
      primaryDomain: project.primaryDomain,
      competitors: project.rankCompetitorDomains,
      billedKeys: billed,
      attemptFailed: failedThisWeek,
      depth: 100,
    });
    const providerSource = displayCheck.error;
    const providerAt = providerSource?.indexOf("provider:") ?? -1;
    snapshot = {
      visibilityPct: presented.visibilityPct,
      top3: presented.top3,
      top10: presented.top10,
      top20: presented.top20,
      tracked: presented.tracked,
      measured: presented.measured,
      unknown: presented.unknown,
      skippedBilled: presented.skippedBilled,
      coverage: presented.coverage,
      rows: markCarriedOver(presented.rows, priorWeek),
      shareOfVoice: presented.shareOfVoice,
      checkedAt: (displayCheck.finishedAt ?? displayCheck.startedAt).toISOString(),
      priorWeek,
      depth: 100,
      providerNote: providerAt >= 0 ? providerSource!.slice(providerAt + "provider:".length).trim() : null,
      mode: displayCheck.mode,
      locationCode: project.locationCode,
    };
  }

  const uniqueKeywords = [...new Set(keywords.map((row) => row.keyword))];

  return (
    <RankWorkspace
      projectId={project.id}
      locationCode={project.locationCode}
      languageCode={project.languageCode}
      devices={project.devices}
      rankCompetitorDomains={project.rankCompetitorDomains}
      keywords={uniqueKeywords}
      buyableCount={buyableCount}
      refreshBuyableCount={refreshBuyableCount}
      snapshot={snapshot}
      failedCheck={failedCheck}
      checkNote={checkNote}
      seedKeywords={project.seedKeywords}
      businessSummary={project.businessSummary}
      vendorMode={resolveDataForSeoConfig(process.env).mode === "live" ? "live" : "mock"}
    />
  );
}
