/** DataForSEO recommends numeric offset only through 10,000 rows. Later rows need offset_token. */
export const LABS_OFFSET_CEILING = 10_000;

export function labsSeriesKey(endpoint: string, task: Record<string, unknown>): string {
  const rest: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(task).sort(([a], [b]) => a.localeCompare(b))) {
    if (key === "offset" || key === "limit" || key === "offset_token") continue;
    rest[key] = value;
  }
  return `${endpoint}:${JSON.stringify(rest)}`;
}

/**
 * Stop the rest of a paged series when this page is short, the offset has
 * passed total_count, or the next offset would pass the numeric offset ceiling
 * without an offset_token.
 */
export function pageEndsSeries(
  task: Record<string, unknown>,
  meta: { totalCount: number | null; itemsCount: number | null },
  rowCount: number,
): boolean {
  const limit = typeof task.limit === "number" ? task.limit : null;
  const offset = typeof task.offset === "number" ? task.offset : 0;
  const items = meta.itemsCount ?? rowCount;
  if (limit !== null && items < limit) return true;
  if (typeof meta.totalCount === "number" && offset + items >= meta.totalCount) return true;
  const next = offset + (limit ?? items);
  if (next >= LABS_OFFSET_CEILING && typeof task.offset_token !== "string") return true;
  return false;
}
