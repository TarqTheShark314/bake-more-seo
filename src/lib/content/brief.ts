import { savedBriefOpenedNote } from "@/lib/content/saved-note";
import { hashParams } from "@/lib/cache/key";
import { CACHE_TTL_MS } from "@/lib/cache/ttl";
import { providerForEndpoint } from "@/lib/cost/ledger";
import { PROSPECTS_REFUSAL, PROJECT_NOT_FOUND, SERP_BUDGET_NOTE, SERP_STALE_NOTE } from "@/lib/content/copy";
import { fetchRivalPages, type FetchedRival } from "@/lib/content/fetch-rivals";
import { startContentBotJob } from "@/lib/content/jobs";
import { applyOverlay, completeContentBriefWithUsage, CONTENT_LLM_RESERVE_USD, ContentLlmSentError, contentLlmDeadline, type AppliedBrief, type LlmBriefInput } from "@/lib/content/llm";
import { resolveContentLlmProvider } from "@/lib/content/provider";
import { buildSkeleton, schemaSuggestion } from "@/lib/content/skeleton";
import { collapseKeyword, countWords, fleschReadingEase } from "@/lib/content/text";
import type { ContentFaqItem, ContentOutlineItem, ContentRivalCard, SkeletonBrief } from "@/lib/content/types";
import { estimateContentSerp } from "@/lib/cost/estimates";
import { DataForSeoClient } from "@/lib/dataforseo/client";
import type { DataForSeoConfig } from "@/lib/dataforseo/config";
import { normalizeContentSerp } from "@/lib/dataforseo/normalize";
import { contentSerpTask } from "@/lib/dataforseo/tasks";
import type { ContentOrganicRow } from "@/lib/dataforseo/types";
import type { Market } from "@/lib/markets";
import { runCachedQuery } from "@/lib/research/run-query";
import type { ContentBriefDraft, Stores } from "@/lib/store/types";

export function contentConfigError(config: DataForSeoConfig): string | null {
  return config.mode === "misconfigured" ? config.message : null;
}

export type ContentBriefResult = { error: string | null; briefId: string | null; serpNote: string | null; jobId: string | null };

function briefInsideSerpCache(createdAt: Date, now: Date): boolean {
  return createdAt.getTime() + CACHE_TTL_MS["serp.content_top10"] > now.getTime();
}

type WebhookFetch = (input: string, init?: RequestInit) => Promise<Response>;

export function finalizeContentBrief(input: {
  projectId: string;
  keyword: string;
  locationCode: number;
  languageCode: string;
  createdAt: Date;
  paa: string[];
  cards: ContentRivalCard[];
  skeleton: SkeletonBrief;
  hadRows: boolean;
  applied: boolean;
  validationFailed: boolean;
  llmError: string | null;
  relatedKeywords: string[];
  outline: ContentOutlineItem[];
  entities: string[];
  faq: ContentFaqItem[];
  titleTip: string;
  metaTip: string;
}): ContentBriefDraft {
  const faq = input.faq.length > 0 ? input.faq : [{ question: `What should a reader know about ${input.keyword}?`, answerAngle: null }];
  const okCount = input.cards.filter((card) => card.fetchStatus === "ok").length;
  const thin = !input.hadRows || okCount < 3;
  const overlayFailed = !input.applied || input.validationFailed;
  const status = !thin && !overlayFailed ? "complete" : "incomplete";
  let incompleteReason: ContentBriefDraft["incompleteReason"] =
    status === "complete" ? null : thin && overlayFailed ? "llm_failed_and_thin_sources" : thin ? "thin_sources" : "llm_failed";
  let llmError = input.llmError;
  if (!input.hadRows) {
    incompleteReason = "thin_sources";
    llmError = null;
  }
  return {
    projectId: input.projectId,
    keyword: input.keyword,
    locationCode: input.locationCode,
    languageCode: input.languageCode,
    device: "desktop",
    status,
    incompleteReason,
    wordCountTarget: input.skeleton.wordCountTarget,
    fleschTarget: input.skeleton.fleschTarget,
    relatedKeywords: input.relatedKeywords,
    outline: input.outline,
    paa: input.paa,
    entities: input.entities,
    faq,
    schemaSuggestion: schemaSuggestion(faq),
    rivals: input.cards,
    titleTip: input.titleTip,
    metaTip: input.metaTip,
    llmError: status === "complete" ? null : llmError,
    createdAt: input.createdAt,
  };
}

export async function generateContentBrief(
  ctx: {
    stores: Stores;
    client: DataForSeoClient;
    budgetSource: "live" | "mock";
    now?: Date;
    fetchRivals?: (urls: string[]) => Promise<FetchedRival[]>;
    completeBrief?: (input: LlmBriefInput) => Promise<unknown>;
    env?: Record<string, string | undefined>;
    fetchImpl?: WebhookFetch;
  },
  input: { projectId: string; keyword: string; market: Market; refresh: boolean },
): Promise<ContentBriefResult> {
  const project = await ctx.stores.projects.get(input.projectId);
  if (!project) return { error: PROJECT_NOT_FOUND, briefId: null, serpNote: null, jobId: null };
  if (project.systemKey !== null) return { error: PROSPECTS_REFUSAL, briefId: null, serpNote: null, jobId: null };
  const keyword = collapseKeyword(input.keyword);
  const now = ctx.now ?? new Date();
  if (!input.refresh) {
    const saved = await ctx.stores.content.latestBriefForKeyword(project.id, keyword, input.market.locationCode, input.market.languageCode);
    if (saved && saved.status === "complete" && briefInsideSerpCache(saved.createdAt, now)) {
      return { error: null, briefId: saved.id, serpNote: savedBriefOpenedNote(saved.createdAt), jobId: null };
    }
  }
  const task = contentSerpTask({ keyword, market: input.market });
  const outcome = await runCachedQuery<ContentOrganicRow>({
    stores: ctx.stores,
    projectId: project.id,
    endpoint: "serp.content_top10",
    params: task,
    ttlMs: CACHE_TTL_MS["serp.content_top10"],
    estimateUsd: estimateContentSerp(),
    budgetSource: ctx.budgetSource,
    refresh: input.refresh,
    now,
    fetchVendor: async () => {
      const raw = await ctx.client.serpContentTop10(task);
      const normalized = normalizeContentSerp(raw);
      return { raw, rows: normalized.rows, meta: normalized.meta, costUsd: normalized.costUsd, dataSource: ctx.budgetSource };
    },
  });
  if (outcome.error && outcome.rows.length === 0) return { error: outcome.error, briefId: null, serpNote: null, jobId: null };
  const serpNote = outcome.stale && outcome.rows.length > 0 ? (outcome.budgetBlocked ? SERP_BUDGET_NOTE : SERP_STALE_NOTE) : null;
  const paa = outcome.meta.paa ?? [];
  const fetchRivals = ctx.fetchRivals ?? ((urls: string[]) => fetchRivalPages(urls, { mode: ctx.budgetSource, keyword }));
  const fetched = outcome.rows.length === 0 ? [] : await fetchRivals(outcome.rows.map((row) => row.url));
  const rivals = outcome.rows.map((row, index) => {
    const page = fetched[index] ?? { url: row.url, fetchStatus: "failed" as const, title: null, h2: [], h3: [], visibleText: "" };
    if (page.fetchStatus !== "ok") return { url: row.url, title: page.title ?? row.title ?? null, wordCount: null, flesch: null, fetchStatus: "failed" as const };
    return { url: row.url, title: page.title ?? row.title ?? null, wordCount: countWords(page.visibleText).length, flesch: fleschReadingEase(page.visibleText), fetchStatus: "ok" as const, page };
  });
  const okPages = rivals.flatMap((rival) => ("page" in rival && rival.page ? [rival.page] : []));
  const counted = okPages.filter((page) => countWords(page.visibleText).length >= 1);
  const skeleton = buildSkeleton({
    keyword,
    paa,
    pages: okPages.map((page) => ({ title: page.title, h2: page.h2, h3: page.h3 })),
    wordCounts: counted.map((page) => countWords(page.visibleText).length),
    fleschScores: counted.map((page) => fleschReadingEase(page.visibleText)).filter((score): score is number => score !== null),
  });
  const cards = rivals.map(({ url, title, wordCount, flesch, fetchStatus }) => ({ url, title, wordCount, flesch, fetchStatus }));
  const hadRows = outcome.rows.length > 0;
  const rivalHeads = fetched.map((page) => ({ url: page.url, title: page.title, h2: page.h2, h3: page.h3 }));
  const env = ctx.env ?? process.env;
  if (hadRows && resolveContentLlmProvider(env) === "grokbot") {
    return startContentBotJob({
      store: ctx.stores.content,
      env,
      fetchImpl: ctx.fetchImpl,
      now,
      projectId: project.id,
      domain: project.primaryDomain,
      businessSummary: project.businessSummary,
      seedKeywords: project.seedKeywords,
      competitors: project.competitorDomains,
      keyword,
      locationCode: input.market.locationCode,
      languageCode: input.market.languageCode,
      serpNote,
      paa,
      rivals: rivalHeads,
      cards,
      skeleton,
    });
  }
  let relatedKeywords = skeleton.relatedKeywords;
  let outline = skeleton.outline;
  let entities = skeleton.entities;
  let faq = skeleton.faq;
  let titleTip = skeleton.titleTip;
  let metaTip = skeleton.metaTip;
  let llmError: string | null = null;
  let applied = false;
  let validationFailed = true;
  if (hadRows) {
    const completeBrief = ctx.completeBrief;
    try {
      const raw = completeBrief
        ? await completeBrief({ keyword, paa, rivals: rivalHeads, skeleton })
        : await (async () => {
            const completed = await completeContentBriefWithUsage(
              { keyword, paa, rivals: rivalHeads, skeleton },
              { ...process.env, ...env, DATAFORSEO_MODE: ctx.budgetSource === "live" ? "live" : "mock" },
              ctx.fetchImpl,
              { deadlineAt: contentLlmDeadline(Date.now()) },
            );
            if (completed.charged) {
              await ctx.stores.spend.record({
                projectId: project.id,
                endpoint: "content.llm",
                cacheHit: false,
                stale: false,
                budgetBlocked: false,
                costUsd: completed.spend.known ? completed.spend.costUsd : null,
                costState: completed.spend.known ? "measured" : "unknown",
                estimatedCostUsd: completed.spend.known ? (completed.spend.costUsd ?? 0) : CONTENT_LLM_RESERVE_USD,
                source: ctx.budgetSource === "live" ? "live" : "mock",
                error: completed.spend.known ? null : "Provider usage did not include a dollar cost.",
                provider: providerForEndpoint("content.llm"),
                paramsHash: hashParams({
                  endpoint: "content.llm",
                  keyword,
                  locationCode: input.market.locationCode,
                  languageCode: input.market.languageCode,
                }),
                freshnessMs: CACHE_TTL_MS["serp.content_top10"],
                createdAt: now,
              });
            }
            return completed.raw;
          })();
      const overlay: AppliedBrief = applyOverlay(keyword, skeleton, raw);
      relatedKeywords = overlay.relatedKeywords;
      outline = overlay.outline;
      entities = overlay.entities;
      faq = overlay.faq;
      titleTip = overlay.titleTip;
      metaTip = overlay.metaTip;
      llmError = overlay.llmError;
      applied = overlay.applied;
      validationFailed = overlay.validationFailed;
    } catch (error) {
      const message = error instanceof Error ? error.message : "LLM request failed.";
      if (error instanceof ContentLlmSentError && ctx.budgetSource === "live") {
        const measured = error.spend?.known === true;
        await ctx.stores.spend.record({
          projectId: project.id,
          endpoint: "content.llm",
          cacheHit: false,
          stale: false,
          budgetBlocked: false,
          costUsd: measured ? error.spend?.costUsd ?? null : null,
          costState: measured ? "measured" : "unknown",
          estimatedCostUsd: measured ? (error.spend?.costUsd ?? 0) : CONTENT_LLM_RESERVE_USD,
          source: "live",
          error: message,
          provider: providerForEndpoint("content.llm"),
          paramsHash: hashParams({
            endpoint: "content.llm",
            keyword,
            locationCode: input.market.locationCode,
            languageCode: input.market.languageCode,
          }),
          freshnessMs: CACHE_TTL_MS["serp.content_top10"],
          status: error.aborted ? "aborted-after-send" : "failed",
          createdAt: now,
        });
      }
      llmError = message.replace(/\s+/g, " ").slice(0, 300);
      applied = false;
      validationFailed = true;
    }
  }
  const saved = await ctx.stores.content.insertBrief(finalizeContentBrief({
    projectId: project.id,
    keyword,
    locationCode: input.market.locationCode,
    languageCode: input.market.languageCode,
    createdAt: now,
    paa,
    cards,
    skeleton,
    hadRows,
    applied,
    validationFailed,
    llmError,
    relatedKeywords,
    outline,
    entities,
    faq,
    titleTip,
    metaTip,
  }));
  return { error: null, briefId: saved.id, serpNote, jobId: null };
}
