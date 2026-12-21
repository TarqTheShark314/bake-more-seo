/**
 * Domain intersection direction shared by the competitors panel and the monthly schedule.
 *
 * `intersections: true` — keywords both domains rank for (primary ∩ competitor).
 * `intersections: false` — keywords the competitor ranks for and the primary does not.
 * DataForSEO returns the keywords `target1` ranks for. When intersections are off, `target2` is excluded.
 */
export function intersectionTargets(primary: string, competitor: string, intersections: boolean): { target1: string; target2: string } {
  if (intersections) return { target1: primary, target2: competitor };
  return { target1: competitor, target2: primary };
}
