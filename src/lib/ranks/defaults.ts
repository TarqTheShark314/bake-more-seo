import type { RankDevice } from "@/lib/ranks/types";
import type { Project, ProjectDraft } from "@/lib/store/types";

export const DEFAULT_LOCATION_CODE = 2840;
export const DEFAULT_LANGUAGE_CODE = "en";
export const DEFAULT_DEVICES: RankDevice[] = ["desktop", "mobile"];
export const MAX_TRACKED_KEYWORDS = 100;
export const MAX_RANK_COMPETITORS = 3;

export function withRankDefaults(
  draft: ProjectDraft,
  current?: Project,
): Pick<Project, "locationCode" | "languageCode" | "devices" | "rankCompetitorDomains"> {
  return {
    locationCode: draft.locationCode ?? current?.locationCode ?? DEFAULT_LOCATION_CODE,
    languageCode: (draft.languageCode ?? current?.languageCode ?? DEFAULT_LANGUAGE_CODE).trim() || DEFAULT_LANGUAGE_CODE,
    devices: normalizeDevices(draft.devices ?? current?.devices ?? DEFAULT_DEVICES),
    rankCompetitorDomains: (draft.rankCompetitorDomains ?? current?.rankCompetitorDomains ?? []).slice(0, MAX_RANK_COMPETITORS),
  };
}

export function normalizeDevices(devices: readonly string[]): RankDevice[] {
  const next: RankDevice[] = [];
  for (const device of devices) {
    if ((device === "desktop" || device === "mobile") && !next.includes(device)) next.push(device);
  }
  return next.length > 0 ? next : [...DEFAULT_DEVICES];
}
