import type { DomainHistoryRow, DomainOverviewRow } from "@/lib/dataforseo/types";

export type Metric = {
  value: number | null;
  delta: number | null;
};

export const EMPTY_METRIC: Metric = { value: null, delta: null };

export function metricDelta(current: number | null, previous: number | null): Metric {
  if (current === null || !Number.isFinite(current)) return EMPTY_METRIC;
  if (previous === null || !Number.isFinite(previous)) return { value: current, delta: null };
  return { value: current, delta: current - previous };
}

function orderedHistory(rows: DomainHistoryRow[]): DomainHistoryRow[] {
  return [...rows].sort((a, b) => a.year - b.year || a.month - b.month);
}

export function historyMetric(rows: DomainHistoryRow[], overview: DomainOverviewRow | null, key: "organicEtv" | "organicCount"): Metric {
  const ordered = orderedHistory(rows);
  const latest = ordered[ordered.length - 1];
  const prior = ordered[ordered.length - 2];
  const current = overview?.[key];
  if (typeof current === "number" && Number.isFinite(current)) {
    const baseline = latest && latest[key] !== current ? latest[key] : prior ? prior[key] : null;
    return metricDelta(current, baseline);
  }
  if (latest) return metricDelta(latest[key], prior ? prior[key] : null);
  return EMPTY_METRIC;
}

export function formatMetricValue(value: number | null, digits = 0): string {
  if (value === null || !Number.isFinite(value)) return "—";
  return value.toLocaleString("en-US", { maximumFractionDigits: digits, minimumFractionDigits: digits });
}

/** Mean of measured scores. Null and non-finite values are unaudited and stay out of the average. */
export function averageSiteHealth(values: Array<number | null | undefined>): number | null {
  const measured = values.filter((value): value is number => typeof value === "number" && Number.isFinite(value));
  if (measured.length === 0) return null;
  return Math.round((measured.reduce((sum, value) => sum + value, 0) / measured.length) * 10) / 10;
}

/** Integer scores stay whole. A missing score is an em dash. */
export function formatSiteHealth(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  return formatMetricValue(value, Number.isInteger(value) ? 0 : 1);
}

export function formatMetricDelta(delta: number | null, digits = 0): string {
  if (delta === null || !Number.isFinite(delta)) return "—";
  const text = formatMetricValue(Math.abs(delta), digits);
  if (delta > 0) return `+${text}`;
  if (delta < 0) return `−${text}`;
  return text;
}
