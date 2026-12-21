import { readStoredGscReason } from "@/lib/alerts/sync-warnings";
import type { GscSyncStatus } from "@/lib/store/types";

export const GSC_STALE_AFTER_MS = 8 * 24 * 60 * 60 * 1000;

export function formatSyncedAtEt(date: Date): string {
  const formatted = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(date);
  return `${formatted} ET`;
}

/** A stored period is either YYYY-MM (last full month) or YYYY-MM-DD (end of the 28-day window). */
export function gscDataWindowLabel(periods: readonly string[]): string | null {
  const labels = periods.map(periodLabel).filter((label): label is string => Boolean(label));
  if (labels.length === 0) return null;
  return labels.join(" and ");
}

/** Heading for one stored window. Month names, or "28 days ending Mon D, YYYY". */
export function gscPeriodWindowLabel(period: string): string {
  const label = periodLabel(period);
  if (!label) return period;
  return label.replace(/^the /, "");
}

function periodLabel(period: string): string | null {
  const month = /^(\d{4})-(\d{2})$/.exec(period);
  if (month) {
    const year = Number(month[1]);
    const monthIndex = Number(month[2]) - 1;
    if (monthIndex < 0 || monthIndex > 11) return null;
    return new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(Date.UTC(year, monthIndex, 1)));
  }
  const day = /^(\d{4})-(\d{2})-(\d{2})$/.exec(period);
  if (!day) return null;
  const year = Number(day[1]);
  const monthIndex = Number(day[2]) - 1;
  const date = Number(day[3]);
  const end = new Date(Date.UTC(year, monthIndex, date));
  if (Number.isNaN(end.getTime()) || end.getUTCMonth() !== monthIndex) return null;
  const formatted = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }).format(end);
  return `the 28 days ending ${formatted}`;
}

export type GscSyncLabelInput = {
  /** Last successful sync. A failed attempt does not move this. */
  lastSuccessAt: Date | null;
  status?: GscSyncStatus | null;
  storedError?: string | null;
  periods?: readonly string[];
  now: Date;
};

/**
 * Success time stays on lastSuccessAt. A failed attempt is a separate sentence
 * and does not make the data look freshly synced.
 */
export function gscSyncLabel(input: GscSyncLabelInput): { label: string; stale: boolean } | null {
  const stored = readStoredGscReason(input.storedError);
  const failed = input.status === "error";
  const attempt = failed ? (stored.attempt ?? input.lastSuccessAt) : null;
  const successAt = failed ? (stored.attempt && input.lastSuccessAt && input.lastSuccessAt.getTime() !== stored.attempt.getTime() ? input.lastSuccessAt : null) : input.lastSuccessAt;
  const window = gscDataWindowLabel(input.periods ?? []);
  const parts: string[] = [];
  if (successAt && !Number.isNaN(successAt.getTime())) {
    parts.push(`Last successful sync ${formatSyncedAtEt(successAt)}${window ? `. Data window ${window}` : ""}`);
  } else if (window) {
    parts.push(`Stored data window ${window}`);
  }
  if (attempt && !Number.isNaN(attempt.getTime())) {
    const reason = stored.message || "Search Console sync failed.";
    parts.push(`Last attempt failed at ${formatSyncedAtEt(attempt)}: ${reason}`);
  }
  if (parts.length === 0) return null;
  const stale = !successAt || input.now.getTime() - successAt.getTime() > GSC_STALE_AFTER_MS;
  if (successAt && stale) parts[0] = `${parts[0]}. This Search Console data is more than 8 days old.`;
  return { label: parts.join(". ").replace(/\.\./g, "."), stale };
}
