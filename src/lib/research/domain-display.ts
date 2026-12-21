import type { DomainHistoryRow, DomainOverviewRow } from "@/lib/dataforseo/types";

export function top3Count(row: DomainOverviewRow | undefined): number | null {
  if (!row || row.organicPos1 === null || row.organicPos2_3 === null) return null;
  return row.organicPos1 + row.organicPos2_3;
}

export function historyMaxEtv(rows: DomainHistoryRow[]): number | null {
  const values = rows.flatMap((row) => (row.organicEtv === null ? [] : [row.organicEtv]));
  if (values.length === 0) return null;
  return Math.max(...values);
}

export function historyScopeLabel(rows: Array<{ year: number; month: number }>): string {
  const distinct = [...new Map(rows.map((row) => [`${row.year}-${row.month}`, row])).values()].sort((a, b) => a.year - b.year || a.month - b.month);
  if (distinct.length === 0) return "History";
  const first = distinct[0];
  const last = distinct[distinct.length - 1];
  const span = first && last ? `${first.year}-${String(first.month).padStart(2, "0")} through ${last.year}-${String(last.month).padStart(2, "0")}` : "";
  if (distinct.length >= 12) return `History · ${distinct.length} distinct months stored (${span})`;
  return `History · ${distinct.length} distinct months stored (${span}). The stored points are fewer than 12 distinct months.`;
}

export type YearOverYear = {
  latestLabel: string | null;
  priorLabel: string | null;
  etvDelta: number | null;
  keywordDelta: number | null;
};

function monthLabel(row: { year: number; month: number }): string {
  return `${row.year}-${String(row.month).padStart(2, "0")}`;
}

/** Change versus the same month one year earlier. Missing traffic or keywords stay null. */
export function yearOverYear(rows: DomainHistoryRow[]): YearOverYear {
  const distinct = [...new Map(rows.map((row) => [`${row.year}-${row.month}`, row])).values()].sort((a, b) => a.year - b.year || a.month - b.month);
  const latest = distinct[distinct.length - 1];
  if (!latest) return { latestLabel: null, priorLabel: null, etvDelta: null, keywordDelta: null };
  const prior = distinct.find((row) => row.year === latest.year - 1 && row.month === latest.month) ?? null;
  const delta = (current: number | null, previous: number | null) =>
    current === null || previous === null ? null : current - previous;
  return {
    latestLabel: monthLabel(latest),
    priorLabel: prior ? monthLabel(prior) : null,
    etvDelta: prior ? delta(latest.organicEtv, prior.organicEtv) : null,
    keywordDelta: prior ? delta(latest.organicCount, prior.organicCount) : null,
  };
}

export function yearOverYearLabel(rows: DomainHistoryRow[]): string {
  const compared = yearOverYear(rows);
  if (!compared.latestLabel) return "Year over year needs stored months.";
  if (!compared.priorLabel) {
    const year = Number(compared.latestLabel.slice(0, 4)) - 1;
    const month = compared.latestLabel.slice(5);
    return `Year over year needs the same month last year (${year}-${month}). It is not in this series.`;
  }
  const traffic = compared.etvDelta === null ? "—" : formatSigned(compared.etvDelta, 0);
  const keywords = compared.keywordDelta === null ? "—" : formatSigned(compared.keywordDelta, 0);
  return `Year over year · ${compared.priorLabel} to ${compared.latestLabel} · traffic ${traffic} · keywords ${keywords}`;
}

function formatSigned(value: number, digits: number): string {
  const text = value.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
  if (value > 0) return `+${text}`;
  return text;
}

export function historyBarPct(etv: number | null, maxEtv: number | null): number {
  if (maxEtv === null || maxEtv <= 0 || etv === null || etv <= 0) return 0;
  return (etv / maxEtv) * 100;
}
