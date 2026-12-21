import { DomainError, normalizeDomain, normalizeKeyword } from "@/lib/domains";
import { DEFAULT_LANGUAGE_CODE, DEFAULT_LOCATION_CODE, MAX_RANK_COMPETITORS, MAX_TRACKED_KEYWORDS, normalizeDevices } from "@/lib/ranks/defaults";
import type { RankDevice } from "@/lib/ranks/types";

export type RankTargetInput = {
  keywords: string[];
  locationCode: number;
  languageCode: string;
  devices: RankDevice[];
  rankCompetitorDomains: string[];
};

export function parseRankTargets(input: {
  keywordsRaw: string;
  locationCodeRaw: string;
  languageCodeRaw: string;
  devicesRaw: string[];
  rankCompetitorsRaw: string;
  primaryDomain: string;
}): RankTargetInput {
  const parts = input.keywordsRaw
    .split(/[\n,]/)
    .map((part) => part.trim())
    .filter(Boolean);
  if (parts.length > MAX_TRACKED_KEYWORDS) {
    throw new DomainError(`Track at most ${MAX_TRACKED_KEYWORDS} keywords.`);
  }
  const keywords: string[] = [];
  for (const part of parts) {
    const keyword = normalizeKeyword(part);
    if (!keywords.includes(keyword)) keywords.push(keyword);
  }

  const locationRaw = input.locationCodeRaw.trim();
  const locationCode = locationRaw === "" ? DEFAULT_LOCATION_CODE : Number(locationRaw);
  if (!Number.isInteger(locationCode) || locationCode < 1 || locationCode > 9_999_999) {
    throw new DomainError("Location code must be a DataForSEO location id, such as 2840 for the United States.");
  }

  const languageCode = (input.languageCodeRaw.trim() || DEFAULT_LANGUAGE_CODE).toLowerCase();
  if (!/^[a-z]{2}(-[a-z]{2})?$/.test(languageCode)) {
    throw new DomainError("Language code must look like en or en-us.");
  }

  const devices = normalizeDevices(input.devicesRaw);
  if (input.devicesRaw.length === 0 || devices.length === 0) {
    throw new DomainError("Choose desktop, mobile, or both.");
  }
  const requested = input.devicesRaw.map((value) => value.trim()).filter(Boolean);
  if (requested.length > 0 && requested.some((value) => value !== "desktop" && value !== "mobile")) {
    throw new DomainError("Devices must be desktop or mobile.");
  }
  if (requested.length === 0) {
    throw new DomainError("Choose desktop, mobile, or both.");
  }

  const lines = input.rankCompetitorsRaw
    .split(/[\n,]/)
    .map((line) => line.trim())
    .filter(Boolean);
  if (lines.length > MAX_RANK_COMPETITORS) {
    throw new DomainError(`Share of voice tracks at most ${MAX_RANK_COMPETITORS} competitor domains.`);
  }
  const rankCompetitorDomains: string[] = [];
  for (const line of lines) {
    const domain = normalizeDomain(line);
    if (domain === input.primaryDomain) {
      throw new DomainError("A rank competitor cannot be the primary domain.");
    }
    if (!rankCompetitorDomains.includes(domain)) rankCompetitorDomains.push(domain);
  }

  return { keywords, locationCode, languageCode, devices: normalizeDevices(requested), rankCompetitorDomains };
}
