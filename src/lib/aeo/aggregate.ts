import { citesHost } from "@/lib/aeo/citations";
import { citationHost } from "@/lib/aeo/text";
import {
  AEO_ENGINES,
  AEO_READINESS_CODES,
  type AeoEngine,
  type AeoKpis,
  type AeoResultLike,
  type MentionCompetitor,
  type MentionSnapshotLike,
  type ReadinessIssue,
  type ReadinessRow,
  type ShareRow,
} from "@/lib/aeo/types";

const UNRANKED = 6;
const SEVERITY_RANK = { low: 1, medium: 2, high: 3 } as const;

type MentionSource = {
  engine: AeoEngine;
  mentioned: boolean;
  competitorsNamed: string[];
  origin?: AeoResultLike["origin"];
};

type CitationSource = {
  engine: AeoEngine;
  mentioned: boolean;
  citedUrl: string | null;
  origin?: AeoResultLike["origin"];
};

export function deriveMentionSnapshots(results: MentionSource[], competitors: string[]): MentionSnapshotLike[] {
  return AEO_ENGINES.map((engine) => {
    const rows = results.filter((row) => row.engine === engine);
    const measured = rows.filter((row) => row.origin !== "error" && row.origin !== "unverified");
    const counted = measured.length > 0 ? measured : rows;
    return {
      engine,
      origin: rows.length > 0 && measured.length === 0 ? "unchecked" : "derived",
      mentionCount: measured.filter((row) => row.mentioned).length,
      competitors: competitors.map((domain) => ({
        domain,
        mentionCount: counted.filter((row) => row.competitorsNamed.includes(domain)).length,
      })),
    };
  });
}

export function mentionShare(primaryDomain: string, mentionCount: number, competitors: MentionCompetitor[]): ShareRow[] {
  const total = mentionCount + competitors.reduce((sum, row) => sum + row.mentionCount, 0);
  const share = (count: number) => (total === 0 ? 0 : (100 * count) / total);
  return [
    { domain: primaryDomain, role: "primary", sharePct: share(mentionCount) },
    ...competitors.map((row) => ({ domain: row.domain, role: "competitor" as const, sharePct: share(row.mentionCount) })),
  ];
}

export function aeoKpis(input: { results: CitationSource[]; slots: number; primaryDomain: string }): AeoKpis {
  const measured = input.results.filter((row) => row.origin !== "error" && row.origin !== "unverified");
  const uncheckedSlots = input.results.length - measured.length;
  const enginesMeasured = new Set(measured.map((row) => row.engine)).size;
  const enginesUnknown = AEO_ENGINES.length - enginesMeasured;
  if (measured.length === 0) {
    return { mentionRatePct: null, citationRatePct: null, enginesCovering: null, enginesMeasured: 0, enginesUnknown, slots: 0, uncheckedSlots };
  }
  const primaryHost = citationHost(input.primaryDomain);
  const mentioned = measured.filter((row) => row.mentioned).length;
  const cited = measured.filter((row) => citesHost(row, primaryHost)).length;
  const covered = new Set(measured.filter((row) => row.mentioned).map((row) => row.engine));
  return {
    mentionRatePct: (100 * mentioned) / measured.length,
    citationRatePct: (100 * cited) / measured.length,
    enginesCovering: AEO_ENGINES.filter((engine) => covered.has(engine)).length,
    enginesMeasured,
    enginesUnknown,
    slots: measured.length,
    uncheckedSlots,
  };
}

export function enginesCoveringLabel(kpis: Pick<AeoKpis, "enginesCovering" | "enginesMeasured" | "enginesUnknown">): string {
  if (kpis.enginesCovering === null || kpis.enginesMeasured === 0) return "unknown";
  if (kpis.enginesUnknown > 0) return `${kpis.enginesCovering} of ${kpis.enginesMeasured} measured, ${kpis.enginesUnknown} unknown`;
  return `${kpis.enginesCovering} of ${AEO_ENGINES.length}`;
}

export function rankInAnswerDelta(previous: number | null | undefined, current: number | null): number | null {
  if (previous === undefined) return null;
  const previousRank = previous === null ? UNRANKED : previous;
  const currentRank = current === null ? UNRANKED : current;
  return previousRank - currentRank;
}

export function resultDeltas(
  current: AeoResultLike[],
  previous: AeoResultLike[],
): Array<AeoResultLike & { delta: number | null }> {
  const prior = new Map<string, AeoResultLike>();
  for (const row of previous) {
    const key = `${row.prompt.toLowerCase()}|${row.engine}`;
    if (!prior.has(key)) prior.set(key, row);
  }
  const engineIndex = new Map(AEO_ENGINES.map((engine, index) => [engine, index]));
  return [...current]
    .sort((a, b) => {
      const byPrompt = a.prompt.localeCompare(b.prompt);
      if (byPrompt !== 0) return byPrompt;
      return (engineIndex.get(a.engine) ?? 0) - (engineIndex.get(b.engine) ?? 0);
    })
    .map((row) => {
      const match = prior.get(`${row.prompt.toLowerCase()}|${row.engine}`);
      const priorRank = match === undefined ? undefined : match.rankInAnswer;
      const citationOrder = row.engine === "grok" || row.engine === "google_aio";
      const delta = citationOrder && (priorRank === null || row.rankInAnswer === null)
        ? null
        : rankInAnswerDelta(priorRank, row.rankInAnswer);
      return {
        ...row,
        delta: match === undefined ? null : delta,
      };
    });
}

export function readinessFromIssues(issues: ReadinessIssue[]): { score: number; rows: ReadinessRow[] } {
  const rows = AEO_READINESS_CODES.map((code) => {
    const codes = code === "schema_faq" ? ["schema_faq", "faq_without_schema"] : [code];
    const open = issues.filter((issue) => codes.includes(issue.code) && issue.status === "open");
    let worstOpenSeverity: ReadinessRow["worstOpenSeverity"] = null;
    for (const issue of open) {
      if (worstOpenSeverity === null || SEVERITY_RANK[issue.severity] > SEVERITY_RANK[worstOpenSeverity]) {
        worstOpenSeverity = issue.severity;
      }
    }
    return { code, pass: open.length === 0, openCount: open.length, worstOpenSeverity };
  });
  const passed = rows.filter((row) => row.pass).length;
  return { score: (100 * passed) / AEO_READINESS_CODES.length, rows };
}
