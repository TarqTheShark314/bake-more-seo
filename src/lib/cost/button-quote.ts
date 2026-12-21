import {
  estimateBacklinks,
  estimateBulkTraffic,
  estimateDomainIntersection,
  estimateDomainRankOverview,
  estimateHistoricalRankOverview,
  estimateKeywordIdeas,
  estimateKeywordOverview,
  estimateRankedKeywords,
  estimateRelevantPages,
} from "@/lib/cost/estimates";
import { LIMITS, clampLimit } from "@/lib/dataforseo/tasks";
import { normalizeDomain, parseKeywordList } from "@/lib/domains";
import { formatUsd } from "@/lib/format";
import { resolveTrafficTargets } from "@/lib/research/traffic";

/** Short chip for a pre-flight guard. Not an invoice. */
export function formatGuard(usd: number): string {
  const digits = usd >= 0.1 ? 2 : 4;
  const text = formatUsd(usd, digits).replace(/(\.\d*?[1-9])0+$/, "$1").replace(/\.0+$/, "");
  return `≈ ${text}`;
}

export function domainOverviewGuardUsd(): number {
  return estimateDomainRankOverview() + estimateHistoricalRankOverview() + estimateRelevantPages(20) + estimateRankedKeywords(20);
}

function field(form: HTMLFormElement, name: string): string {
  const element = form.elements.namedItem(name);
  if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement || element instanceof HTMLSelectElement) return element.value;
  return "";
}

function limitOf(form: HTMLFormElement, fallback: number, max: number): number {
  const raw = Number(field(form, "limit"));
  return clampLimit(Number.isFinite(raw) ? Math.trunc(raw) : fallback, max, fallback);
}

export function quoteRankedForm(form: HTMLFormElement): number {
  return estimateRankedKeywords(limitOf(form, LIMITS.ranked.default, LIMITS.ranked.max));
}

export function quoteIdeasForm(form: HTMLFormElement): number | null {
  try {
    parseKeywordList(field(form, "keywords"), 5);
  } catch {
    return null;
  }
  return estimateKeywordIdeas(limitOf(form, LIMITS.ideas.default, LIMITS.ideas.max));
}

export function quoteOverviewForm(form: HTMLFormElement): number | null {
  try {
    const keywords = parseKeywordList(field(form, "keywords"), LIMITS.overviewKeywords.max);
    return keywords.length > 0 ? estimateKeywordOverview(keywords.length) : null;
  } catch {
    return null;
  }
}

export function quotePagesForm(form: HTMLFormElement): number {
  return estimateRelevantPages(limitOf(form, LIMITS.pages.default, LIMITS.pages.max));
}

export function quoteOverlapForm(form: HTMLFormElement): number {
  return estimateDomainIntersection(limitOf(form, LIMITS.intersection.default, LIMITS.intersection.max));
}

/** One missing call and one weak call per checked competitor. */
export function quoteGapForm(form: HTMLFormElement): number | null {
  const checked = [...form.querySelectorAll<HTMLInputElement>('input[name="competitors"]')].filter((box) => box.checked);
  if (checked.length === 0) return null;
  const each = estimateDomainIntersection(limitOf(form, LIMITS.intersection.default, LIMITS.intersection.max));
  return each * checked.length * 2;
}

export function quoteBacklinksForm(form: HTMLFormElement): number {
  const limit = limitOf(form, LIMITS.backlinks.default, LIMITS.backlinks.max);
  return estimateBacklinks(1) + estimateBacklinks(limit) + estimateBacklinks(limit);
}

export function quoteTrafficForm(
  form: HTMLFormElement,
  input: { mode: "project" | "prospect"; primary: string; competitors: string[] },
): number | null {
  const include = form.querySelector<HTMLInputElement>('input[name="includeCompetitors"]')?.checked ?? false;
  const extras: string[] = [];
  try {
    if (input.mode === "prospect") {
      const prospect = field(form, "prospectDomain").trim();
      const compare = field(form, "compareDomain").trim();
      if (!prospect) return null;
      extras.push(normalizeDomain(prospect));
      if (compare) extras.push(normalizeDomain(compare));
    } else {
      const extra = field(form, "extraDomain").trim();
      if (extra) extras.push(normalizeDomain(extra));
    }
    const targets = resolveTrafficTargets({
      mode: input.mode,
      primaryDomain: input.primary,
      competitorDomains: input.competitors,
      includeCompetitors: input.mode === "project" && include,
      extraDomains: extras,
    });
    return estimateBulkTraffic(targets.length);
  } catch {
    return null;
  }
}
