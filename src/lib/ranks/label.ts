/** A stored rank is an observation only when it is a whole position from 1 to 100. */
export function observedRank(rank: number | null): number | null {
  if (rank === null || !Number.isInteger(rank) || rank < 1 || rank > 100) return null;
  return rank;
}

/**
 * A missing rank is "not in the returned depth" only when the provider
 * returned at least one organic result for a depth-100 check.
 * No organic rows, or coverage that was never stored, is not that label.
 */
export function rankAbsenceLabel(input: { rank: number | null; organicCount: number | null; depth: number }): string | null {
  if (input.rank !== null) return null;
  if (input.organicCount === null || !Number.isInteger(input.organicCount) || input.organicCount < 0) {
    return "Coverage was not stored";
  }
  if (input.organicCount === 0) return "No organic results in the response";
  if (input.depth !== 100) return "Depth was not 100";
  return "Not in top 100";
}
