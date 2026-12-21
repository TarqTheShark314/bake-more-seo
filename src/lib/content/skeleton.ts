import type { ContentFaqItem, ContentOutlineItem, SkeletonBrief } from "@/lib/content/types";

const STOPWORDS = new Set(
  "a an the and or but if then else when while of to in on for with from by at as is are was were be been being it this that these those your our their you we they how what why who which into over under about than too very can will just not no yes do does did doing have has had its vs".split(" "),
);

export const SKELETON_TITLE_TIP = "Use the target keyword near the start. Aim for 50–60 characters.";
export const SKELETON_META_TIP = "Use the target keyword once in the first 120 characters. Aim for 140–160 characters.";

function fieldTokens(field: string): string[] {
  return field
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((token) => token.length >= 3 && !STOPWORDS.has(token));
}

export function relatedKeywords(keyword: string, fieldsByPage: string[][]): string[] {
  const target = keyword.trim().replace(/\s+/g, " ").toLowerCase();
  const targetTokens = new Set(fieldTokens(target));
  const counts = new Map<string, number>();
  for (const fields of fieldsByPage) {
    const pageTerms = new Set<string>();
    for (const field of fields) {
      const tokens = fieldTokens(field);
      const terms = [...tokens];
      for (let index = 0; index < tokens.length - 1; index += 1) {
        const left = tokens[index];
        const right = tokens[index + 1];
        if (left && right) terms.push(`${left} ${right}`);
      }
      for (const term of terms) {
        if (!term.includes(" ") && targetTokens.has(term)) continue;
        if (term === target) continue;
        pageTerms.add(term);
      }
    }
    for (const term of pageTerms) counts.set(term, (counts.get(term) ?? 0) + 1);
  }
  const minimum = fieldsByPage.length >= 2 ? 2 : 1;
  const ranked = [...counts.entries()].filter(([, count]) => count >= minimum);
  const bigrams = ranked.filter(([term]) => term.includes(" "));
  const filtered = ranked.filter(([term, count]) => {
    if (term.includes(" ")) return true;
    return !bigrams.some(([bigram, bigramCount]) => bigramCount >= count && bigram.split(" ").includes(term));
  });
  const chosen = filtered.length === 0 ? ranked : filtered;
  chosen.sort((a, b) => b[1] - a[1] || b[0].length - a[0].length || a[0].localeCompare(b[0]));
  return chosen.slice(0, 12).map(([term]) => term);
}

export function median(values: number[]): number {
  const sorted = [...values].sort((left, right) => left - right);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid] ?? 0;
  return ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2;
}

export function wordCountTarget(counts: number[]): number {
  if (counts.length < 3) return 1200;
  const nearest = Math.round(median(counts) / 50) * 50;
  return Math.min(2500, Math.max(300, nearest));
}

export function fleschTarget(scores: number[]): number {
  if (scores.length < 3) return 60;
  return Math.min(80, Math.max(30, Math.round(median(scores))));
}

function h2Frequency(pages: Array<{ h2: string[] }>): string[] {
  const counts = new Map<string, { text: string; count: number }>();
  for (const page of pages) {
    for (const heading of page.h2) {
      const text = heading.trim();
      if (!text) continue;
      const key = text.toLowerCase();
      const current = counts.get(key);
      if (current) current.count += 1;
      else counts.set(key, { text, count: 1 });
    }
  }
  return [...counts.values()]
    .sort((left, right) => right.count - left.count || left.text.localeCompare(right.text))
    .map((item) => item.text);
}

function capitalizedSequences(title: string): string[] {
  const tokens = title.split(/\s+/).filter(Boolean);
  const sequences: string[] = [];
  for (let start = 1; start < tokens.length; start += 1) {
    for (const length of [2, 3]) {
      const slice = tokens.slice(start, start + length);
      if (slice.length !== length) continue;
      if (!slice.every((token) => /^[A-Z]/.test(token) && /[A-Za-z]/.test(token))) continue;
      sequences.push(slice.join(" "));
    }
  }
  return sequences;
}

function containsKeyword(text: string, keyword: string): boolean {
  const lower = text.toLowerCase();
  const target = keyword.trim().replace(/\s+/g, " ").toLowerCase();
  if (lower === target) return true;
  const tokens = lower.split(/\s+/);
  const wanted = target.split(/\s+/).filter(Boolean);
  for (let index = 0; index <= tokens.length - wanted.length; index += 1) {
    if (wanted.every((token, offset) => tokens[index + offset] === token)) return true;
  }
  return false;
}

function entitiesFrom(titles: Array<string | null>, keyword: string): string[] {
  const counts = new Map<string, number>();
  for (const title of titles) {
    if (!title) continue;
    const seen = new Set<string>();
    for (const sequence of capitalizedSequences(title)) {
      if (containsKeyword(sequence, keyword)) continue;
      const key = sequence.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      counts.set(sequence, (counts.get(sequence) ?? 0) + 1);
    }
  }
  return [...counts.entries()]
    .filter(([, count]) => count >= 2)
    .sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0]))
    .slice(0, 8)
    .map(([text]) => text);
}

export function schemaSuggestion(faq: ContentFaqItem[]): "FAQPage" | "none" {
  return faq.length >= 2 ? "FAQPage" : "none";
}

export function buildSkeleton(input: {
  keyword: string;
  paa: string[];
  pages: Array<{ title: string | null; h2: string[]; h3: string[] }>;
  wordCounts: number[];
  fleschScores: number[];
}): SkeletonBrief {
  const keyword = input.keyword.trim().replace(/\s+/g, " ");
  const paa = input.paa.map((question) => question.trim()).filter(Boolean).slice(0, 8);
  const outline: ContentOutlineItem[] = [];
  const seen = new Set<string>();
  for (const question of paa.slice(0, 4)) {
    const h2 = question.replace(/\?+$/, "").trim();
    if (!h2 || seen.has(h2.toLowerCase())) continue;
    seen.add(h2.toLowerCase());
    outline.push({ h2, h3s: [] });
  }
  for (const heading of h2Frequency(input.pages)) {
    if (outline.length >= 6) break;
    if (seen.has(heading.toLowerCase())) continue;
    seen.add(heading.toLowerCase());
    outline.push({ h2: heading, h3s: [] });
  }
  for (const heading of [`What ${keyword} means`, `How to use ${keyword}`, "Common mistakes", `${keyword} FAQ`]) {
    if (outline.length >= 4) break;
    if (seen.has(heading.toLowerCase())) continue;
    seen.add(heading.toLowerCase());
    outline.push({ h2: heading, h3s: [] });
  }
  const fieldsByPage = input.pages.map((page) => [page.title ?? "", ...page.h2, ...page.h3].filter((field) => field.trim().length > 0));
  return {
    relatedKeywords: relatedKeywords(keyword, fieldsByPage),
    wordCountTarget: wordCountTarget(input.wordCounts),
    fleschTarget: fleschTarget(input.fleschScores),
    outline,
    paa,
    entities: entitiesFrom(input.pages.map((page) => page.title), keyword),
    faq: paa.map((question) => ({ question, answerAngle: null })),
    titleTip: SKELETON_TITLE_TIP,
    metaTip: SKELETON_META_TIP,
  };
}
