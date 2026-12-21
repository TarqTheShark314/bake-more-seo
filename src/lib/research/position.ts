export type PositionWindow = { min: number; max: number };

const WINDOW_ERROR = "Position window must be whole numbers from 1 to 100, with the minimum at or below the maximum.";

export function parsePositionWindow(
  mode: string,
  minRaw: string,
  maxRaw: string,
): { ok: true; position?: PositionWindow } | { ok: false; message: string } {
  if (mode === "" || mode === "any") return { ok: true };
  if (mode === "4-20") return { ok: true, position: { min: 4, max: 20 } };
  if (mode !== "custom") return { ok: false, message: "Choose a position window." };
  if (!/^-?\d+$/.test(minRaw.trim()) || !/^-?\d+$/.test(maxRaw.trim())) return { ok: false, message: WINDOW_ERROR };
  const min = Number(minRaw.trim());
  const max = Number(maxRaw.trim());
  if (min < 1 || max > 100 || min > max) return { ok: false, message: WINDOW_ERROR };
  return { ok: true, position: { min, max } };
}

export function rankGroupFilters(window: PositionWindow): unknown[] {
  return [
    "ranked_serp_element.serp_item.rank_group",
    ">=",
    window.min,
    "and",
    "ranked_serp_element.serp_item.rank_group",
    "<=",
    window.max,
  ];
}

export function positionWindowFromFilters(filters: unknown): PositionWindow | null {
  if (!Array.isArray(filters)) return null;
  let min: number | null = null;
  let max: number | null = null;
  for (let index = 0; index < filters.length; index += 1) {
    if (filters[index] !== "ranked_serp_element.serp_item.rank_group") continue;
    const op = filters[index + 1];
    const value = filters[index + 2];
    if (typeof value !== "number" || !Number.isInteger(value)) continue;
    if (op === ">=") min = value;
    if (op === "<=") max = value;
  }
  if (min === null || max === null) return null;
  return { min, max };
}

export function hasRankGroupFilter(params: unknown): boolean {
  if (!params || typeof params !== "object" || Array.isArray(params)) return false;
  const filters = (params as { filters?: unknown }).filters;
  return Array.isArray(filters) && filters.includes("ranked_serp_element.serp_item.rank_group");
}

export function positionWindowLabel(params: unknown): string | null {
  if (!params || typeof params !== "object" || Array.isArray(params)) return null;
  const window = positionWindowFromFilters((params as { filters?: unknown }).filters);
  if (!window) return null;
  return `positions ${window.min}–${window.max}`;
}
