import { isUuid } from "@/server/runtime";
import type { GscSnapshotDraft } from "@/lib/store/types";

const PERIOD = /^\d{4}-(0[1-9]|1[0-2])$/;

export type GscIngest = {
  projectId?: string;
  gscProperty?: string;
  period: string;
  rows: GscSnapshotDraft[];
};

function integerAtLeast(value: unknown, minimum: number): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= minimum;
}

function parseRow(row: unknown): { ok: true; value: GscSnapshotDraft } | { ok: false; message: string } {
  if (!row || typeof row !== "object" || Array.isArray(row)) return { ok: false, message: "Each row must be an object." };
  const record = row as Record<string, unknown>;
  if (typeof record.query !== "string" || record.query.trim().length < 1 || record.query.trim().length > 500) {
    return { ok: false, message: "Each row needs a query of 1 to 500 characters." };
  }
  if (!integerAtLeast(record.clicks, 0) || !integerAtLeast(record.impressions, 0)) {
    return { ok: false, message: "Clicks and impressions must be whole numbers of 0 or more." };
  }
  if (typeof record.ctr !== "number" || !Number.isFinite(record.ctr) || record.ctr < 0 || record.ctr > 1) {
    return { ok: false, message: "CTR must be a number from 0 to 1." };
  }
  if (typeof record.position !== "number" || !Number.isFinite(record.position) || record.position <= 0) {
    return { ok: false, message: "Position must be a number greater than 0." };
  }
  let page: string | null = null;
  if (record.page !== undefined && record.page !== null) {
    if (typeof record.page !== "string" || record.page.trim() === "") return { ok: false, message: "page must be a URL or null." };
    page = record.page.trim();
  }
  return {
    ok: true,
    value: { query: record.query.trim(), page, clicks: record.clicks, impressions: record.impressions, ctr: record.ctr, position: record.position },
  };
}

export function parseGscBody(body: unknown): { ok: true; value: GscIngest } | { ok: false; message: string } {
  if (!body || typeof body !== "object" || Array.isArray(body)) return { ok: false, message: "Body must be a JSON object." };
  const record = body as Record<string, unknown>;
  const hasId = record.projectId !== undefined;
  const hasProperty = record.gscProperty !== undefined;
  if (hasId && hasProperty) return { ok: false, message: "Send projectId or gscProperty, not both." };
  if (!hasId && !hasProperty) return { ok: false, message: "Send projectId or gscProperty." };
  if (hasId && (typeof record.projectId !== "string" || !isUuid(record.projectId))) return { ok: false, message: "projectId must be a project UUID." };
  if (hasProperty && (typeof record.gscProperty !== "string" || record.gscProperty.trim() === "")) {
    return { ok: false, message: "gscProperty must be a saved Search Console property." };
  }
  if (typeof record.period !== "string" || !PERIOD.test(record.period)) return { ok: false, message: "period must be YYYY-MM." };
  if (!Array.isArray(record.rows) || record.rows.length < 1 || record.rows.length > 2000) return { ok: false, message: "rows must contain 1 to 2000 objects." };
  const rows: GscSnapshotDraft[] = [];
  for (const row of record.rows) {
    const parsed = parseRow(row);
    if (!parsed.ok) return parsed;
    rows.push(parsed.value);
  }
  return {
    ok: true,
    value: {
      projectId: hasId ? String(record.projectId) : undefined,
      gscProperty: hasProperty ? String(record.gscProperty) : undefined,
      period: record.period,
      rows,
    },
  };
}
