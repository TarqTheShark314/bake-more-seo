import { textOverlapsNiche, type ProjectNiche } from "@/lib/projects/niche";

export function selectBrief<T extends { id: string }>(briefs: T[], briefId: string | undefined): T | null {
  if (briefId) {
    const match = briefs.find((brief) => brief.id === briefId);
    if (match) return match;
  }
  return briefs[0] ?? null;
}

/** Opens an on-niche brief unless the operator asked for a specific saved brief. */
export function selectWorkingBrief<T extends { id: string; keyword: string }>(
  briefs: T[],
  briefId: string | undefined,
  niche: ProjectNiche,
): { brief: T | null; explicitOffNiche: boolean } {
  if (briefId) {
    const match = briefs.find((brief) => brief.id === briefId) ?? null;
    return { brief: match, explicitOffNiche: match !== null && !textOverlapsNiche(match.keyword, niche) };
  }
  return { brief: briefs.find((brief) => textOverlapsNiche(brief.keyword, niche)) ?? null, explicitOffNiche: false };
}

/**
 * Opens the requested saved brief when it belongs to this project, including one
 * older than the recent list. A request that does not resolve stays closed.
 */
export function chooseDisplayedBrief<T extends { id: string; keyword: string }>(
  listed: T[],
  requestedId: string | undefined,
  fetched: T | null,
  niche: ProjectNiche,
): { brief: T | null; explicitOffNiche: boolean; missing: boolean; list: T[] } {
  const choice = selectWorkingBrief(listed, requestedId, niche);
  if (choice.brief) return { brief: choice.brief, explicitOffNiche: choice.explicitOffNiche, missing: false, list: listed };
  if (requestedId && fetched && fetched.id === requestedId) {
    return {
      brief: fetched,
      explicitOffNiche: !textOverlapsNiche(fetched.keyword, niche),
      missing: false,
      list: [fetched, ...listed],
    };
  }
  return { brief: null, explicitOffNiche: false, missing: Boolean(requestedId), list: listed };
}

export function schemaLine(suggestion: "FAQPage" | "none"): string {
  return suggestion === "FAQPage" ? "Suggest FAQPage schema for the questions below." : "No FAQ schema. Fewer than two questions.";
}

export function stuffingNote(term: string): string {
  return `Stuffing warning for ${term}.`;
}
