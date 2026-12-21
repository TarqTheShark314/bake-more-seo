import { etMonthPeriod, etMonthStart } from "@/lib/cache/ttl";
import { aeoKpis, enginesCoveringLabel } from "@/lib/aeo/aggregate";
import { mergeSurfaceRuns } from "@/lib/aeo/surface-view";
import { classifyQueryBrand, defaultOwnBrandTerms, explicitCompetitorBrandTerms } from "@/lib/gsc/brand";
import { AUDIT_GAP_NOTE, compareAuditRuns, earlierRunStartedFirst, resolveFetchedUrls, type AuditDiffIssue } from "@/lib/audits/diff";
import type { CrawlCheckpoint } from "@/lib/audits/checkpoint";
import type { StoredAuditIssue } from "@/lib/audits/types";
import type { RankedKeywordRow } from "@/lib/dataforseo/types";
import { aggregateRanks } from "@/lib/ranks/aggregate";
import { renderTextPdf } from "@/lib/reports/pdf";
import { loadLatest } from "@/lib/research/service";
import type { AeoSurfaceRun, Project, SiteRetrievalRow, Stores } from "@/lib/store/types";

export const MONTHLY_MISSING = {
  rank: "No completed rank check is saved for this project.",
  aeo: "No completed AEO check is saved for this project.",
  aeoUnmeasured: "AEO was checked, and no measured answer is saved.",
  grokMissing: "Grok is not stored.",
  aioMissing: "Google AIO is not stored.",
  aiModeMissing: "AI Mode is not stored. It is separate from Google AIO.",
  retrievalMissing: "On-site retrievability is not stored. It is not an engine citation.",
  audit: "Fewer than two complete audit crawls are saved, so this report has no audit diff.",
  gsc: "No Search Console snapshot is saved for this project.",
  highlights: "No keyword highlight is saved for this project.",
  highlightsUnavailable: "Keyword highlights are unavailable.",
} as const;

export type MonthlySectionId = "rank" | "aeo" | "audit" | "gsc" | "highlights";

export type MonthlySection = {
  id: MonthlySectionId;
  title: string;
  status: "ready" | "missing";
  lines: string[];
};

export type MonthlyReportSnapshot = {
  projectName: string;
  domain: string;
  period: string;
  generatedAt: string;
  sections: MonthlySection[];
};

const SECTION_TITLES: Record<MonthlySectionId, string> = {
  rank: "Rank",
  aeo: "AEO",
  audit: "Audit diff",
  gsc: "Search Console",
  highlights: "Highlights",
};

/** The America/New_York month the report covers. */
export function monthPeriod(now: Date): string {
  return etMonthPeriod(now);
}

function section(id: MonthlySectionId, status: MonthlySection["status"], lines: string[]): MonthlySection {
  return { id, title: SECTION_TITLES[id], status, lines };
}

function missing(id: MonthlySectionId, line: string): MonthlySection {
  return section(id, "missing", [line]);
}

function day(value: Date | null): string {
  return value ? value.toISOString().slice(0, 10) : "unknown date";
}

function oneDecimal(value: number): string {
  return value.toFixed(1);
}

function formatCount(value: number): string {
  return Math.round(value).toLocaleString("en-US");
}

function diffIssue(issue: StoredAuditIssue): AuditDiffIssue {
  return {
    url: issue.url,
    code: issue.code,
    category: issue.category,
    severity: issue.severity,
    message: issue.message,
    evidence: issue.evidence,
    status: issue.status,
    priority: issue.priority,
  };
}

export function monthlyReportLines(snapshot: MonthlyReportSnapshot): string[] {
  const lines = [snapshot.projectName, snapshot.domain, `Period ${snapshot.period}`, `Generated ${snapshot.generatedAt}`, ""];
  for (const item of snapshot.sections) {
    lines.push(item.title);
    lines.push(...item.lines);
    lines.push("");
  }
  return lines;
}

export function renderMonthlyPdf(snapshot: MonthlyReportSnapshot): Uint8Array {
  return renderTextPdf(monthlyReportLines(snapshot));
}

export async function loadMonthlyReport(stores: Stores, project: Project, now = new Date()): Promise<MonthlyReportSnapshot> {
  const [rankCheck, aeoCheck, runs, gscPeriod, highlights, aiModeRuns] = await Promise.all([
    stores.ranks.latestCompleted(project.id),
    stores.aeo.latestCompleted(project.id),
    stores.audits.listRuns(project.id, 20),
    stores.gsc.latestPeriod(project.id),
    loadLatest<RankedKeywordRow>(stores, project.id, "labs.ranked_keywords", now),
    stores.aeo.listSurfaceRunsSince(project.id, etMonthStart(now), ["ai_mode"]),
  ]);
  const retrievalRun = runs.find((run) => run.status === "completed" && run.coverage === "complete") ?? null;
  const retrieval = retrievalRun ? await stores.audits.listSiteRetrievals(project.id, retrievalRun.id) : { available: true, rows: [] };
  const liveAiMode = aiModeRuns.filter((run) => run.mode !== "mock");
  const sampleAiMode = aiModeRuns.filter((run) => run.mode === "mock");
  const aiModeSource = liveAiMode.length > 0 ? liveAiMode : sampleAiMode;
  const completed = runs.filter((run) => run.status === "completed" && run.coverage === "complete");
  const currentRun = completed[0] ?? null;
  const baselineRun = completed[1] ?? null;
  const [rankCurrent, rankPrevious, aeoResults, gscRows, baselineIssues, currentIssues, currentCheckpoint, currentFull] = await Promise.all([
    rankCheck ? stores.ranks.listResults(project.id, rankCheck.id) : Promise.resolve([]),
    rankCheck ? stores.ranks.previousCompleted(project.id, rankCheck.startedAt) : Promise.resolve(null),
    aeoCheck ? stores.aeo.listResults(project.id, aeoCheck.id) : Promise.resolve([]),
    gscPeriod ? stores.gsc.listPeriod(project.id, gscPeriod) : Promise.resolve([]),
    baselineRun ? stores.audits.listIssues(project.id, baselineRun.id) : Promise.resolve([]),
    currentRun ? stores.audits.listIssues(project.id, currentRun.id) : Promise.resolve([]),
    currentRun ? stores.audits.getCheckpoint(project.id, currentRun.id) : Promise.resolve(null),
    // Run history leaves out each crawl's URL list; load it for the one run the audit diff needs.
    currentRun ? stores.audits.getRun(project.id, currentRun.id) : Promise.resolve(null),
  ]);
  const rankPreviousResults = rankPrevious ? await stores.ranks.listResults(project.id, rankPrevious.id) : [];

  return {
    projectName: project.name,
    domain: project.primaryDomain,
    period: monthPeriod(now),
    generatedAt: now.toISOString(),
    sections: [
      rankSection(project, rankCheck, rankCurrent, rankPreviousResults),
      aeoSection(
        project,
        aeoCheck,
        aeoResults,
        aiModeSource.length > 0 ? mergeSurfaceRuns(aiModeSource, etMonthStart(now)).get("ai_mode") ?? null : null,
        retrievalRun,
        retrieval,
      ),
      auditSection(baselineRun, currentRun ? { ...currentRun, fetchedUrls: currentFull?.fetchedUrls ?? null } : null, baselineIssues, currentIssues, currentCheckpoint),
      gscSection(gscPeriod, gscRows),
      highlightSection(highlights, {
        own: project.brandTerms && project.brandTerms.length > 0 ? project.brandTerms : defaultOwnBrandTerms(project.name, project.primaryDomain),
        competitor: explicitCompetitorBrandTerms(project.competitorBrandTerms),
      }),
    ],
  };
}

function rankSection(
  project: Project,
  check: { finishedAt: Date | null } | null,
  current: Parameters<typeof aggregateRanks>[0]["current"],
  previous: Parameters<typeof aggregateRanks>[0]["previous"],
): MonthlySection {
  if (!check) return missing("rank", MONTHLY_MISSING.rank);
  const snapshot = aggregateRanks({
    primaryDomain: project.primaryDomain,
    competitors: project.rankCompetitorDomains,
    current,
    previous,
  });
  const lines = [`Check finished ${day(check.finishedAt)}.`, `Coverage ${snapshot.kpis.coverage}. ${snapshot.kpis.measured} of ${snapshot.kpis.tracked} keywords measured.`];
  if (snapshot.kpis.visibilityPct === null) lines.push("Visibility is not a measured number.");
  else lines.push(`Visibility ${oneDecimal(snapshot.kpis.visibilityPct)}%.`);
  if (snapshot.kpis.top3 === null || snapshot.kpis.top10 === null || snapshot.kpis.top20 === null) {
    lines.push("Top 3, top 10, and top 20 are not measured numbers.");
  } else {
    lines.push(`Top 3 ${formatCount(snapshot.kpis.top3)}. Top 10 ${formatCount(snapshot.kpis.top10)}. Top 20 ${formatCount(snapshot.kpis.top20)}.`);
  }
  return section("rank", "ready", lines);
}

function aeoSection(
  project: Project,
  check: { finishedAt: Date | null } | null,
  results: Parameters<typeof aeoKpis>[0]["results"],
  aiMode: AeoSurfaceRun | null,
  retrievalRun: { startedAt: Date; finishedAt: Date | null; coverage: "complete" | "partial" } | null,
  retrieval: { available: boolean; rows: SiteRetrievalRow[] },
): MonthlySection {
  const grok = namedEngineLine("Grok", results.filter((row) => row.engine === "grok"), MONTHLY_MISSING.grokMissing);
  const aio = namedEngineLine("Google AIO", results.filter((row) => row.engine === "google_aio"), MONTHLY_MISSING.aioMissing);
  const mode = aiModeLine(aiMode);
  const site = retrievalLine(retrievalRun, retrieval);
  const detail = [grok.line, aio.line, mode.line, site.line];
  if (!check) return section("aeo", "missing", [MONTHLY_MISSING.aeo, ...detail]);
  const lines = [`Check finished ${day(check.finishedAt)}.`];
  const liveResults = results.filter((row) => row.origin !== "mock");
  const kpis = aeoKpis({ results: liveResults, slots: liveResults.length, primaryDomain: project.primaryDomain });
  let measured = false;
  if (kpis.mentionRatePct === null || kpis.citationRatePct === null) lines.push(MONTHLY_MISSING.aeoUnmeasured);
  else {
    measured = true;
    lines.push(`Mention rate ${oneDecimal(kpis.mentionRatePct)}%. Citation rate ${oneDecimal(kpis.citationRatePct)}%.`);
    lines.push(`Engines covering the brand: ${enginesCoveringLabel(kpis)}.`);
  }
  if (grok.measured || aio.measured || mode.measured || site.measured) measured = true;
  return section("aeo", measured ? "ready" : "missing", [...lines, ...detail]);
}

function namedEngineLine(label: string, rows: ReadonlyArray<{ origin?: string; mentioned: boolean }>, missingLine: string): { line: string; measured: boolean } {
  if (rows.length === 0) return { line: missingLine, measured: false };
  const sample = rows.filter((row) => row.origin === "mock");
  const unknownRows = rows.filter((row) => row.origin === "error" || row.origin === "unverified" || row.origin === undefined);
  const measuredRows = rows.filter((row) => row.origin !== "mock" && row.origin !== "error" && row.origin !== "unverified" && row.origin !== undefined);
  if (measuredRows.length === 0) {
    if (sample.length > 0 && unknownRows.length === 0) {
      const mentioned = sample.filter((row) => row.mentioned).length;
      return { line: `${label}: sample data, mentioned on ${mentioned} of ${sample.length} sample prompts. This is not a live measurement.`, measured: false };
    }
    const sampleNote = sample.length > 0 ? ` ${sample.length} sample.` : "";
    return { line: `${label} was checked, and no measured answer is saved. ${unknownRows.length} unknown.${sampleNote}`, measured: false };
  }
  const mentioned = measuredRows.filter((row) => row.mentioned).length;
  const tail = unknownRows.length > 0 ? ` ${unknownRows.length} unknown.` : "";
  const sampleNote = sample.length > 0 ? ` ${sample.length} sample prompts are not included.` : "";
  return { line: `${label}: mentioned on ${mentioned} of ${measuredRows.length} measured prompts.${tail}${sampleNote}`, measured: true };
}

function aiModeLine(run: AeoSurfaceRun | null): { line: string; measured: boolean } {
  if (!run) return { line: MONTHLY_MISSING.aiModeMissing, measured: false };
  if (run.mode === "mock") return { line: "AI Mode is sample data. It is separate from Google AIO and is not a live measurement.", measured: false };
  const summary = run.summary && typeof run.summary === "object" ? (run.summary as { prompts?: unknown }) : {};
  const prompts = Array.isArray(summary.prompts) ? summary.prompts.flatMap(aiModePrompt) : [];
  if (prompts.length === 0) {
    if (run.status === "off") return { line: "AI Mode is off. No Google AI Mode request was sent. It is separate from Google AIO.", measured: false };
    return { line: MONTHLY_MISSING.aiModeMissing, measured: false };
  }
  const present = prompts.filter((row) => row.answer === "present").length;
  const none = prompts.filter((row) => row.answer === "none").length;
  const unknown = prompts.length - present - none;
  const measured = present + none;
  if (measured === 0) return { line: `AI Mode was checked, and no measured answer is saved. ${unknown} unknown. It is separate from Google AIO.`, measured: false };
  const tail = unknown > 0 ? ` ${unknown} unknown.` : "";
  return { line: `AI Mode: present on ${present} of ${measured} measured prompts.${tail} It is separate from Google AIO.`, measured: true };
}

function aiModePrompt(value: unknown): Array<{ answer: string }> {
  if (!value || typeof value !== "object") return [];
  const answer = (value as { answer?: unknown }).answer;
  return typeof answer === "string" ? [{ answer }] : [];
}

function retrievalLine(
  run: { startedAt: Date; finishedAt: Date | null; coverage: "complete" | "partial" } | null,
  retrieval: { available: boolean; rows: SiteRetrievalRow[] },
): { line: string; measured: boolean } {
  if (!run || run.coverage !== "complete") return { line: MONTHLY_MISSING.retrievalMissing, measured: false };
  const stamp = `Audit ${day(run.finishedAt ?? run.startedAt)} (${run.coverage}).`;
  if (!retrieval.available || retrieval.rows.length === 0) {
    return { line: `On-site retrievability is not stored. ${stamp} It is not an engine citation.`, measured: false };
  }
  const answered = retrieval.rows.filter((row) => row.state === "answered").length;
  const measured = retrieval.rows.filter((row) => row.state === "answered" || row.state === "not_observed").length;
  const unknown = retrieval.rows.filter((row) => row.state === "unknown").length;
  const errors = retrieval.rows.filter((row) => row.state === "error").length;
  if (measured === 0) return { line: `On-site retrievability is unknown for ${unknown} prompts. ${errors} errors. ${stamp} It is not an engine citation.`, measured: false };
  return {
    line: `On-site retrievability: ${answered} of ${measured} measured prompts. Unknown ${unknown}. Errors ${errors}. ${stamp} It is not an engine citation.`,
    measured: true,
  };
}

function auditSection(
  baseline: { startedAt: Date; coverage: "complete" | "partial" } | null,
  current: { startedAt: Date; coverage: "complete" | "partial"; fetchedUrls: string[] | null } | null,
  baselineIssues: StoredAuditIssue[],
  currentIssues: StoredAuditIssue[],
  currentCheckpoint: CrawlCheckpoint | null,
): MonthlySection {
  if (!baseline || !current || !earlierRunStartedFirst(baseline.startedAt, current.startedAt)) return missing("audit", MONTHLY_MISSING.audit);
  const diff = compareAuditRuns({
    baseline: { coverage: baseline.coverage, issues: baselineIssues.map(diffIssue) },
    current: {
      coverage: current.coverage,
      issues: currentIssues.map(diffIssue),
      fetchedUrls: resolveFetchedUrls(current, currentCheckpoint),
    },
  });
  const lines = [
    `Earlier run ${day(baseline.startedAt)} (${baseline.coverage}). Later run ${day(current.startedAt)} (${current.coverage}).`,
    `${diff.counts.new} new. ${diff.counts.fixed} fixed. ${diff.counts.persisting} persisting. ${diff.counts.gap} gaps.`,
  ];
  if (diff.counts.gap > 0) lines.push(AUDIT_GAP_NOTE);
  return section("audit", "ready", lines);
}

function gscSection(
  period: string | null,
  rows: Array<{ query: string; clicks: number; impressions: number }>,
): MonthlySection {
  if (!period || rows.length === 0) return missing("gsc", MONTHLY_MISSING.gsc);
  const clicks = rows.reduce((sum, row) => sum + row.clicks, 0);
  const impressions = rows.reduce((sum, row) => sum + row.impressions, 0);
  const top = [...rows].sort((a, b) => b.clicks - a.clicks || b.impressions - a.impressions || a.query.localeCompare(b.query)).slice(0, 5);
  return section("gsc", "ready", [
    `Snapshot ${period}.`,
    `Clicks ${formatCount(clicks)}. Impressions ${formatCount(impressions)}.`,
    ...top.map((row) => `${row.query} — ${formatCount(row.clicks)} clicks, ${formatCount(row.impressions)} impressions`),
  ]);
}

export function highlightSection(
  outcome: { rows: RankedKeywordRow[]; error: string | null } | null,
  brand?: { own: readonly string[]; competitor: readonly string[] },
): MonthlySection {
  if (!outcome || outcome.rows.length === 0) {
    if (outcome?.error) return missing("highlights", MONTHLY_MISSING.highlightsUnavailable);
    return missing("highlights", MONTHLY_MISSING.highlights);
  }
  const rows = [...outcome.rows]
    .filter((row) => !brand || classifyQueryBrand(row.keyword, brand.own, brand.competitor) !== "competitor")
    .sort((a, b) => (a.position ?? 999) - (b.position ?? 999) || a.keyword.localeCompare(b.keyword))
    .slice(0, 5);
  if (rows.length === 0) return missing("highlights", MONTHLY_MISSING.highlights);
  return section(
    "highlights",
    "ready",
    rows.map((row) => `${row.keyword} — ${row.position === null ? "position not saved" : `position ${row.position}`}`),
  );
}
