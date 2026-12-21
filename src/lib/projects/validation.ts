import { DEFAULT_CRAWL_PAGE_CAP, MAX_CRAWL_PAGE_CAP } from "@/lib/audits/constants";
import type { CmsProvider } from "@/lib/audits/types";
import { DomainError, normalizeDomain } from "@/lib/domains";
import { parseGscProperty } from "@/lib/gsc/property";
import { parseMarket } from "@/lib/markets";
import { DEFAULT_MONTHLY_API_BUDGET_USD } from "@/lib/projects/budget";
import { normalizeSeedList } from "@/lib/projects/niche";
import { isPlaceholderCompetitor } from "@/lib/projects/setup";

export type ProjectInput = {
  name: string;
  primaryDomain: string;
  competitorDomains: string[];
  monthlyApiBudgetUsd: number | null;
  crawlPageCap: number;
  cmsProvider: CmsProvider | null;
  gscProperty: string | null;
  seedKeywords: string[];
  businessSummary: string | null;
  hasPhysicalLocation: boolean;
  physicalAddress: string | null;
  physicalCity: string | null;
  brandTerms: string[];
  competitorBrandTerms: string[];
  locationCode: number | undefined;
  languageCode: string | undefined;
};

const MAX_COMPETITORS = 10;

export function validateProjectInput(input: {
  name: string;
  primaryDomain: string;
  competitorDomainsRaw: string;
  monthlyApiBudgetRaw: string;
  /** Explicit no-cap. A blank amount is the $6 default, not an unlimited budget. */
  budgetUncapped?: boolean;
  crawlPageCapRaw?: string;
  cmsProviderRaw?: string;
  gscPropertyRaw?: string;
  seedKeywordsRaw?: string;
  businessSummaryRaw?: string;
  brandTermsRaw?: string;
  competitorBrandTermsRaw?: string;
  marketRaw?: string;
  hasPhysicalLocation?: boolean;
  physicalAddressRaw?: string;
  physicalCityRaw?: string;
}): ProjectInput {
  const name = input.name.trim().replace(/\s+/g, " ");
  if (name.length < 1 || name.length > 120) {
    throw new DomainError("Project name must be 1–120 characters.");
  }

  const primaryDomain = normalizeDomain(input.primaryDomain);
  const lines = input.competitorDomainsRaw
    .split(/[\n,]/)
    .map((line) => line.trim())
    .filter(Boolean);
  if (lines.length > MAX_COMPETITORS) {
    throw new DomainError(`Add at most ${MAX_COMPETITORS} competitor domains.`);
  }
  const competitorDomains: string[] = [];
  for (const line of lines) {
    const domain = normalizeDomain(line);
    if (domain === primaryDomain) {
      throw new DomainError("A competitor domain cannot be the same as the primary domain.");
    }
    if (isPlaceholderCompetitor(domain)) {
      throw new DomainError(`"${domain}" is a placeholder. Add a real competitor domain.`);
    }
    if (!competitorDomains.includes(domain)) competitorDomains.push(domain);
  }

  const monthlyApiBudgetUsd = parseMonthlyApiBudget(input.monthlyApiBudgetRaw, input.budgetUncapped === true);

  const market = input.marketRaw === undefined ? null : parseProjectMarket(input.marketRaw);
  const parsed: ProjectInput = {
    name,
    primaryDomain,
    competitorDomains,
    monthlyApiBudgetUsd,
    crawlPageCap: parseCrawlPageCap(input.crawlPageCapRaw),
    cmsProvider: parseCmsProvider(input.cmsProviderRaw),
    gscProperty: parseGscProperty(input.gscPropertyRaw ?? ""),
    seedKeywords: input.seedKeywordsRaw === undefined ? [] : parseSeedKeywords(input.seedKeywordsRaw),
    businessSummary: input.businessSummaryRaw === undefined ? null : parseBusinessSummary(input.businessSummaryRaw),
    ...parsePhysicalLocation(input),
    brandTerms: parseBrandTerms(input.brandTermsRaw ?? ""),
    competitorBrandTerms: parseBrandTerms(input.competitorBrandTermsRaw ?? ""),
    locationCode: market?.locationCode,
    languageCode: market?.languageCode,
  };
  if (parsed.competitorDomains.length < 1) {
    throw new DomainError("Add at least one competitor domain. Placeholder domains such as rival.example are not accepted.");
  }
  return parsed;
}

export function parsePhysicalLocation(input: {
  hasPhysicalLocation?: boolean;
  physicalAddressRaw?: string;
  physicalCityRaw?: string;
}): { hasPhysicalLocation: boolean; physicalAddress: string | null; physicalCity: string | null } {
  const physicalAddress = cleanPlace(input.physicalAddressRaw, 200, "Street address");
  const physicalCity = cleanPlace(input.physicalCityRaw, 80, "City");
  const hasPhysicalLocation = input.hasPhysicalLocation === true || Boolean(physicalAddress || physicalCity);
  return { hasPhysicalLocation, physicalAddress, physicalCity };
}

function cleanPlace(raw: string | undefined, max: number, label: string): string | null {
  if (raw === undefined) return null;
  const value = raw.trim().replace(/\s+/g, " ");
  if (!value) return null;
  if (value.length > max) throw new DomainError(`${label} must be ${max} characters or fewer.`);
  return value;
}

export function parseBrandTerms(raw: string): string[] {
  const parts = raw
    .split(/\n/)
    .map((line) => line.trim().replace(/\s+/g, " "))
    .filter(Boolean);
  if (parts.length > 12) throw new DomainError("Add at most 12 brand terms.");
  for (const part of parts) {
    if (part.length > 80) throw new DomainError("Each brand term must be 80 characters or fewer.");
  }
  return [...new Set(parts)];
}

export function parseSeedKeywords(raw: string): string[] {
  const parts = raw
    .split(/\n/)
    .map((line) => line.trim().replace(/\s+/g, " "))
    .filter(Boolean);
  if (parts.length < 1) {
    throw new DomainError("Add 1–5 seed keywords. Do not use the brand name alone if it does not match what they sell.");
  }
  if (parts.length > 5) throw new DomainError("Add at most 5 seed keywords.");
  for (const part of parts) {
    if (part.length > 80) throw new DomainError("Each seed keyword must be 80 characters or fewer.");
  }
  const seeds = normalizeSeedList(parts);
  if (seeds.length < 1) {
    throw new DomainError("Add 1–5 seed keywords. Do not use the brand name alone if it does not match what they sell.");
  }
  return seeds;
}

export function parseBusinessSummary(raw: string): string {
  const text = raw.trim().replace(/\s+/g, " ");
  if (text.length < 20 || text.length > 280) {
    throw new DomainError("Business summary must be 1–2 sentences (20–280 characters) about what the company sells.");
  }
  return text;
}

export function parseProjectMarket(raw: string): { locationCode: number; languageCode: string } {
  const market = parseMarket(raw.trim());
  if (!market) throw new DomainError("Choose a market. Monthly research uses that location and language.");
  return { locationCode: market.locationCode, languageCode: market.languageCode };
}

export function parseMonthlyApiBudget(raw: string, uncapped = false): number | null {
  const budgetRaw = raw.trim();
  if (uncapped || budgetRaw.toLowerCase() === "none") return null;
  const value = budgetRaw === "" ? String(DEFAULT_MONTHLY_API_BUDGET_USD) : budgetRaw;
  if (!/^\d+(\.\d{1,2})?$/.test(value)) {
    throw new DomainError(
      `Monthly API budget must be a dollar amount like ${DEFAULT_MONTHLY_API_BUDGET_USD} or 40.50. Choose no cap only with the explicit option.`,
    );
  }
  const budget = Number(value);
  if (budget > 100_000) throw new DomainError("Monthly API budget cannot exceed 100000.");
  return budget;
}

export function parseCrawlPageCap(raw: string | undefined): number {
  if (raw === undefined || raw.trim() === "") return DEFAULT_CRAWL_PAGE_CAP;
  if (!/^\d+$/.test(raw.trim())) {
    throw new DomainError(`Crawl page cap must be a whole number from 1 to ${MAX_CRAWL_PAGE_CAP}.`);
  }
  const value = Number(raw.trim());
  if (value < 1 || value > MAX_CRAWL_PAGE_CAP) {
    throw new DomainError(`Crawl page cap must be a whole number from 1 to ${MAX_CRAWL_PAGE_CAP}.`);
  }
  return value;
}

export function parseCmsProvider(raw: string | undefined): CmsProvider | null {
  if (raw === undefined) return null;
  const value = raw.trim().toLowerCase();
  if (value === "" || value === "none") return null;
  if (value === "wordpress" || value === "shopify" || value === "webflow") return value;
  throw new DomainError("CMS connector must be WordPress, Shopify, Webflow, or none.");
}
