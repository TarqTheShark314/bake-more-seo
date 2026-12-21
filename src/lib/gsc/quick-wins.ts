import { classifyQueryBrand, domainBrandLabel, type QueryBrandClass } from "@/lib/gsc/brand";
import type { GscSnapshotRow } from "@/lib/store/types";

export const GSC_QUICK_WIN_DEFAULTS = {
  minPosition: 4,
  maxPosition: 20,
  minImpressions: 20,
} as const;

export type GscQuickWinWindow = {
  minPosition: number;
  maxPosition: number;
  minImpressions: number;
};

/**
 * Industry-average organic CTR by Google position. Index 1 is position 1.
 * Positions 1–10 follow the 2024 curve cited from Backlinko and Advanced Web
 * Ranking: 27.6%, 15.8%, 11.0%, 8.4%, 6.3%, 4.9%, 3.9%, 3.3%, 2.7%, 2.4%.
 * Positions 11–20 taper. This is not this property's measured CTR.
 * Top-3 estimates use position 3 (11.0%), the bottom of the top 3.
 */
export const GSC_ORGANIC_CTR_BY_POSITION: readonly number[] = [
  0, 0.276, 0.158, 0.11, 0.084, 0.063, 0.049, 0.039, 0.033, 0.027, 0.024, 0.016, 0.012, 0.01, 0.008, 0.007, 0.006, 0.005,
  0.004, 0.004, 0.003,
];

export const GSC_TOP3_TARGET_CTR = GSC_ORGANIC_CTR_BY_POSITION[3] ?? 0.11;

export function gscCtrEstimateNote(): string {
  const percent = (GSC_TOP3_TARGET_CTR * 100).toFixed(1);
  return `Estimated extra clicks if the result reached position 3. The target CTR is ${percent}%, the position-3 rate on a 2024 organic CTR curve published by Backlinko and Advanced Web Ranking. Extra clicks = impressions × max(0, target CTR − actual CTR), rounded. This is an estimate, not a forecast.`;
}

export type QuickWinPriority = "High" | "Medium" | "Low";

export type QuickWinAdvice = {
  /** Short label for the table cell. Several actions are joined with " + ". */
  headline: string;
  priority: QuickWinPriority;
  /** One or two sentences that cite CTR, position, impressions, and estimated clicks. */
  reason: string;
  steps: string[];
  flags: string[];
};

export type GscQuickWin = GscSnapshotRow & {
  estimatedAdditionalClicks: number;
  action: string;
  advice: QuickWinAdvice;
  brandClass: QueryBrandClass;
};

export function estimatedAdditionalClicks(impressions: number, ctr: number): number {
  if (!Number.isFinite(impressions) || !Number.isFinite(ctr) || impressions <= 0) return 0;
  const gap = GSC_TOP3_TARGET_CTR - ctr;
  if (gap <= 0) return 0;
  return Math.max(0, Math.round(impressions * gap));
}

export function quickWinPriority(estimatedAdditionalClicks: number): QuickWinPriority {
  if (estimatedAdditionalClicks >= 25) return "High";
  if (estimatedAdditionalClicks >= 8) return "Medium";
  return "Low";
}

export function expectedCtrAtPosition(position: number): number {
  const bucket = Math.min(20, Math.max(1, Math.round(position)));
  return GSC_ORGANIC_CTR_BY_POSITION[bucket] ?? 0;
}

export function pagePath(page: string | null): string | null {
  if (!page) return null;
  try {
    const url = new URL(page);
    if (url.protocol !== "http:" && url.protocol !== "https:") return page;
    const path = url.pathname.replace(/\/+$/, "");
    return path.length > 0 ? path : "/";
  } catch {
    return page;
  }
}

const STRONG_QUESTION = /^(who|what|when|where|why|how|which|is|are|does|should)\b/i;
const WEAK_QUESTION = /^(can|will|do)\s+(i|you|we|they|it|my|a|the)\b/i;

export function isQuestionQuery(query: string): boolean {
  const value = query.trim();
  if (value.includes("?")) return true;
  if (STRONG_QUESTION.test(value)) return true;
  return WEAK_QUESTION.test(value);
}

/** Own-brand only. A shared prefix such as "riverbend" is not the brand. */
export function isBrandQuery(query: string, hosts: readonly string[]): boolean {
  return classifyQueryBrand(query, hosts.map(domainBrandLabel), []) === "own";
}

function meaningfullyLowCtr(ctr: number, expected: number): boolean {
  if (!(expected > 0) || !(ctr >= 0)) return false;
  return ctr < expected * 0.5 && expected - ctr >= 0.02;
}

function positionBand(position: number): string {
  if (position >= 8 && position <= 15) return "Positions 8–15";
  if (position > 15) return "Positions 16–20";
  return "Positions 4–7";
}

function formatShare(value: number): string {
  return `${(value * 100).toFixed(1)}%`;
}

function hostsFromPages(pages: readonly (string | null)[]): string[] {
  const hosts = new Set<string>();
  for (const page of pages) {
    if (!page) continue;
    try {
      const host = new URL(page).hostname.replace(/^www\./, "").toLowerCase();
      if (host) hosts.add(host);
    } catch {
      continue;
    }
  }
  return [...hosts];
}

export function describeQuickWin(input: {
  query: string;
  page: string | null;
  impressions: number;
  ctr: number;
  position: number;
  estimatedAdditionalClicks: number;
  competingPages?: readonly string[];
  brandHosts?: readonly string[];
}): QuickWinAdvice {
  const expected = expectedCtrAtPosition(input.position);
  const lowCtr = meaningfullyLowCtr(input.ctr, expected);
  const contentBand = input.position >= 8 && input.position <= 15;
  const linkBand = input.position < 8 || input.position > 15;
  const titles: string[] = [];
  if (lowCtr) titles.push("Rewrite title & meta description");
  if (contentBand) titles.push("Refresh/expand content");
  if (linkBand || titles.length === 0) titles.push("Add internal links");
  const path = pagePath(input.page) ?? "this page";
  const query = input.query.trim();
  const steps: string[] = [];
  if (lowCtr) {
    steps.push(`Include “${query}” in the title and meta description.`);
    steps.push(`Check whether the current title on ${path} targets this query. If it targets a different phrase, rewrite it.`);
  }
  if (contentBand) {
    steps.push(`Cover the intent behind “${query}”: add a section or FAQ that answers it directly.`);
    steps.push("Update freshness (examples, stats, or a revised intro) so the page matches what searchers expect now.");
  }
  if (linkBand || (!lowCtr && !contentBand)) {
    steps.push(`Link to ${path} from related pages using “${query}” as the anchor text.`);
  }
  const flags: string[] = [];
  const competing = [...new Set((input.competingPages ?? []).filter((page) => page !== input.page))];
  if (competing.length > 0) {
    const paths = competing.map((page) => pagePath(page) ?? page).join(", ");
    flags.push(`Cannibalization: this query also ranks at ${paths}.`);
    steps.push(`This query also ranks at ${paths}. Choose one URL and consolidate or canonical the others.`);
  }
  const question = isQuestionQuery(query);
  if (question) {
    flags.push("Question query: add an FAQ or answer block so the page can be cited in answer engines.");
    if (!contentBand) steps.push(`Add an FAQ or answer block for “${query}”. That also helps answer engines cite the page.`);
  }
  const hosts = (input.brandHosts ?? hostsFromPages([input.page])).map(domainBrandLabel);
  if (classifyQueryBrand(query, hosts, []) === "own") {
    flags.push("Brand query: the wording matches the site name. Keep the brand in the title.");
    steps.push("Keep the brand in the title so the obvious page stays the destination.");
  }
  const ctrSentence =
    expected > 0
      ? `${formatShare(input.ctr)} CTR vs ~${formatShare(expected)} expected at pos ${input.position.toFixed(1)}.`
      : `Average position ${input.position.toFixed(1)}.`;
  const reason = `${ctrSentence} ${positionBand(input.position)}, ${Math.round(input.impressions).toLocaleString("en-US")} impressions, about ${input.estimatedAdditionalClicks.toLocaleString("en-US")} extra clicks if it reached position 3.`;
  return {
    headline: titles.join(" + "),
    priority: quickWinPriority(input.estimatedAdditionalClicks),
    reason,
    steps,
    flags,
  };
}

/** Headline only. Full copy is `describeQuickWin`. */
export function quickWinAction(position: number, ctr: number): string {
  return describeQuickWin({
    query: "",
    page: null,
    impressions: 0,
    ctr,
    position,
    estimatedAdditionalClicks: estimatedAdditionalClicks(0, ctr),
  }).headline;
}

/** Same query and displayed path once. Host variants of "/" are summed, not dropped. */
export function dedupeQuickWinRows<T extends GscSnapshotRow>(rows: readonly T[]): T[] {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const key = `${row.query.trim().toLowerCase()}\0${pagePath(row.page) ?? ""}`;
    const list = groups.get(key) ?? [];
    list.push(row);
    groups.set(key, list);
  }
  return [...groups.values()].map((group) => {
    const first = group[0];
    if (!first || group.length === 1) return first as T;
    const impressions = group.reduce((sum, row) => sum + row.impressions, 0);
    const clicks = group.reduce((sum, row) => sum + row.clicks, 0);
    const primary = group.reduce((best, row) => (row.impressions > best.impressions ? row : best));
    const position = impressions > 0 ? group.reduce((sum, row) => sum + row.position * row.impressions, 0) / impressions : primary.position;
    return { ...primary, clicks, impressions, ctr: impressions > 0 ? clicks / impressions : 0, position };
  });
}

export type GscQuickWinTable = {
  period: string;
  rows: GscQuickWin[];
};

/** One table per stored period, newest window first. Rows from another period stay out. */
export function gscQuickWinTables(rows: readonly GscSnapshotRow[]): GscQuickWinTable[] {
  const byPeriod = new Map<string, GscSnapshotRow[]>();
  for (const row of rows) {
    const list = byPeriod.get(row.period) ?? [];
    list.push(row);
    byPeriod.set(row.period, list);
  }
  return [...byPeriod.keys()]
    .sort((a, b) => b.localeCompare(a))
    .map((period) => ({ period, rows: gscQuickWins(dedupeQuickWinRows(byPeriod.get(period) ?? [])) }));
}

export function gscQuickWins(
  rows: readonly GscSnapshotRow[],
  config: Partial<GscQuickWinWindow> & { ownBrandTerms?: readonly string[]; competitorBrandTerms?: readonly string[] } = {},
): GscQuickWin[] {
  const window = { ...GSC_QUICK_WIN_DEFAULTS, ...config };
  const qualifying = rows.filter(
    (row) => row.position >= window.minPosition && row.position <= window.maxPosition && row.impressions >= window.minImpressions,
  );
  const pagesByQuery = new Map<string, string[]>();
  for (const row of qualifying) {
    const key = row.query.trim().toLowerCase();
    const pages = pagesByQuery.get(key) ?? [];
    if (row.page && !pages.includes(row.page)) pages.push(row.page);
    pagesByQuery.set(key, pages);
  }
  const brandHosts = hostsFromPages(qualifying.map((row) => row.page));
  const wins: GscQuickWin[] = qualifying.map((row) => {
    const estimated = estimatedAdditionalClicks(row.impressions, row.ctr);
    const competing = pagesByQuery.get(row.query.trim().toLowerCase()) ?? [];
    const advice = describeQuickWin({
      query: row.query,
      page: row.page,
      impressions: row.impressions,
      ctr: row.ctr,
      position: row.position,
      estimatedAdditionalClicks: estimated,
      competingPages: competing.length > 1 ? competing : [],
      brandHosts: config.ownBrandTerms ?? brandHosts,
    });
    const brandClass = classifyQueryBrand(row.query, config.ownBrandTerms ?? brandHosts, config.competitorBrandTerms ?? []);
    return { ...row, estimatedAdditionalClicks: estimated, action: advice.headline, advice, brandClass };
  });
  wins.sort(
    (a, b) =>
      b.estimatedAdditionalClicks - a.estimatedAdditionalClicks ||
      b.impressions - a.impressions ||
      a.query.localeCompare(b.query) ||
      (a.page ?? "").localeCompare(b.page ?? ""),
  );
  return wins.slice(0, 100);
}
