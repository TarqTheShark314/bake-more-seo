import { BRIEF_NOT_FOUND, DRAFT_EMPTY, DRAFT_TOO_LONG, META_TOO_LONG, TITLE_TOO_LONG } from "@/lib/content/copy";
import { countWords, fleschReadingEase } from "@/lib/content/text";
import type { ContentBrief, ContentScoreBreakdown } from "@/lib/content/types";
import type { Stores } from "@/lib/store/types";

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function occurrences(text: string, term: string): number {
  return [...text.matchAll(new RegExp(`\\b${escapeRegExp(term)}\\b`, "gi"))].length;
}

export function scoreDraft(
  brief: Pick<ContentBrief, "keyword" | "relatedKeywords" | "wordCountTarget" | "fleschTarget">,
  draft: { title: string; meta: string; body: string },
): { overall: number; seoScore: number; readabilityScore: number; stuffing: boolean; stuffingTerm: string | null; breakdown: ContentScoreBreakdown } {
  const terms = [brief.keyword, ...brief.relatedKeywords];
  const termCount = Math.max(1, terms.length);
  const covered = terms.filter((term) => occurrences(draft.body, term) > 0);
  const missing = terms.filter((term) => !covered.includes(term));
  const words = countWords(draft.body);
  const draftWords = words.length;
  const draftFlesch = fleschReadingEase(draft.body);
  let multiplier = 1;
  let stuffingTerm: string | null = null;
  if (draftWords === 0) {
    multiplier = 0.85;
    stuffingTerm = brief.keyword;
  } else {
    const targetWords = Math.max(1, countWords(brief.keyword).length);
    if ((occurrences(draft.body, brief.keyword) * targetWords) / draftWords > 0.03) {
      multiplier = 0.85;
      stuffingTerm = brief.keyword;
    } else {
      for (const term of brief.relatedKeywords) {
        const termWords = Math.max(1, countWords(term).length);
        if ((occurrences(draft.body, term) * termWords) / draftWords > 0.04) {
          multiplier = 0.85;
          stuffingTerm = term;
          break;
        }
      }
    }
  }
  const seoScore = Math.round((covered.length / termCount) * 100 * multiplier);
  const fleschPoints = draftFlesch === null ? 0 : Math.abs(draftFlesch - brief.fleschTarget) < 10 ? 100 : Math.max(0, 100 - 5 * Math.abs(draftFlesch - brief.fleschTarget));
  const ratio = brief.wordCountTarget === 0 ? 0 : draftWords / brief.wordCountTarget;
  const lengthPoints = ratio >= 0.8 && ratio <= 1.2 ? 100 : ratio < 0.8 ? Math.max(0, 100 - (0.8 - ratio) * 100) : Math.max(0, 100 - (ratio - 1.2) * 100);
  const checks = {
    titlePresent: draft.title.length > 0,
    titleHasKeyword: occurrences(draft.title, brief.keyword) > 0,
    titleLengthInRange: draft.title.length >= 50 && draft.title.length <= 60,
    metaPresent: draft.meta.length > 0,
    metaLengthInRange: draft.meta.length >= 140 && draft.meta.length <= 160,
    metaHasKeyword: occurrences(draft.meta, brief.keyword) > 0,
  };
  const titlePoints = (checks.titlePresent ? 30 : 0) + (checks.titleHasKeyword ? 30 : 0) + (checks.titleLengthInRange ? 20 : 0) + (checks.metaPresent ? 10 : 0) + (checks.metaLengthInRange ? 5 : 0) + (checks.metaHasKeyword ? 5 : 0);
  const readabilityScore = Math.round(0.5 * fleschPoints + 0.3 * lengthPoints + 0.2 * titlePoints);
  const overall = Math.round(0.6 * seoScore + 0.4 * readabilityScore);
  return {
    overall,
    seoScore,
    readabilityScore,
    stuffing: stuffingTerm !== null,
    stuffingTerm,
    breakdown: {
      covered,
      missing,
      termCount,
      draftWords,
      draftFlesch,
      fleschPoints,
      lengthPoints,
      titlePoints,
      titleLength: draft.title.length,
      metaLength: draft.meta.length,
      checks,
    },
  };
}

export async function saveDraftScore(
  stores: Stores,
  input: { projectId: string; briefId: string; title: string; meta: string; body: string; now?: Date },
): Promise<{ error: string | null; scoreId: string | null }> {
  const title = input.title.trim();
  const meta = input.meta.trim();
  const body = input.body.trim();
  if (title.length > 120) return { error: TITLE_TOO_LONG, scoreId: null };
  if (meta.length > 200) return { error: META_TOO_LONG, scoreId: null };
  if (body.length === 0) return { error: DRAFT_EMPTY, scoreId: null };
  if (body.length > 80_000) return { error: DRAFT_TOO_LONG, scoreId: null };
  const brief = await stores.content.getBrief(input.projectId, input.briefId);
  if (!brief) return { error: BRIEF_NOT_FOUND, scoreId: null };
  const scored = scoreDraft(brief, { title, meta, body });
  const saved = await stores.content.insertScore({
    projectId: input.projectId,
    briefId: brief.id,
    title,
    metaDescription: meta,
    body,
    overall: scored.overall,
    seoScore: scored.seoScore,
    readabilityScore: scored.readabilityScore,
    stuffing: scored.stuffing,
    stuffingTerm: scored.stuffingTerm,
    breakdown: scored.breakdown,
    createdAt: input.now ?? new Date(),
  });
  return { error: null, scoreId: saved.id };
}
