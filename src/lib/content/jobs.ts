import type { ContentBriefJob, ContentBriefJobContext, SkeletonBrief } from "@/lib/content/types";
import { contentBotWebhookConfig, postBotWebhook } from "@/lib/helper/webhook";
import type { ContentStore } from "@/lib/store/types";

export const CONTENT_BRIEF_JOB_TIMEOUT_MS = 5 * 60 * 1000;
export const CONTENT_BRIEF_TIMEOUT_ERROR = "Drafting timed out after 5 minutes. Generate the brief again.";
export const CONTENT_BOT_UNREACHABLE = "I couldn't reach the content bot. Generate the brief again.";

export const CONTENT_BRIEF_OUTPUT_SCHEMA = {
  relatedKeywords: ["string"],
  outline: [{ h2: "string", h3s: ["string"] }],
  entities: ["string"],
  faq: [{ question: "string", answerAngle: "string | null" }],
  titleTip: "string",
  metaTip: "string",
} as const;

type JobClock = {
  status: "pending" | "done" | "error";
  error: string | null;
  briefId: string | null;
  createdAt: Date;
  updatedAt: Date;
};

export function settleBriefJob<T extends JobClock>(job: T, now: Date): T {
  if (job.status !== "pending") return job;
  if (now.getTime() - job.createdAt.getTime() < CONTENT_BRIEF_JOB_TIMEOUT_MS) return job;
  return { ...job, status: "error", error: CONTENT_BRIEF_TIMEOUT_ERROR, briefId: null, updatedAt: now };
}

export function contentBriefWake(input: {
  jobId: string;
  projectId: string;
  domain: string;
  targetKeyword: string;
  businessSummary: string | null;
  seedKeywords: readonly string[];
  market: { locationCode: number; languageCode: string };
  competitors: readonly string[];
  paa: readonly string[];
  rivals: ReadonlyArray<{ url: string; title: string | null; h2: readonly string[]; h3: readonly string[] }>;
  skeleton: Pick<SkeletonBrief, "relatedKeywords" | "outline" | "entities" | "faq">;
}) {
  return {
    action: "content_brief" as const,
    jobId: input.jobId,
    projectId: input.projectId,
    domain: input.domain,
    targetKeyword: input.targetKeyword,
    businessSummary: input.businessSummary,
    seedKeywords: [...input.seedKeywords],
    market: { locationCode: input.market.locationCode, languageCode: input.market.languageCode },
    competitors: [...input.competitors],
    serp: {
      paa: [...input.paa],
      rivals: input.rivals.map((rival) => ({ url: rival.url, title: rival.title, h2: [...rival.h2], h3: [...rival.h3] })),
      relatedKeywords: [...input.skeleton.relatedKeywords],
      outline: input.skeleton.outline.map((item) => ({ h2: item.h2, h3s: [...item.h3s] })),
      entities: [...input.skeleton.entities],
      faq: input.skeleton.faq.map((item) => ({ question: item.question, answerAngle: item.answerAngle })),
    },
    outputSchema: CONTENT_BRIEF_OUTPUT_SCHEMA,
  };
}

export async function loadBriefJob(store: ContentStore, id: string, now: Date): Promise<ContentBriefJob | null> {
  const job = await store.getBriefJob(id);
  if (!job) return null;
  const settled = settleBriefJob(job, now);
  if (settled !== job) await store.saveBriefJob(settled);
  return settled;
}

type WebhookFetch = (input: string, init?: RequestInit) => Promise<Response>;

export async function startContentBotJob(input: {
  store: ContentStore;
  env: Record<string, string | undefined>;
  fetchImpl?: WebhookFetch;
  now: Date;
  projectId: string;
  domain: string;
  businessSummary: string | null;
  seedKeywords: readonly string[];
  competitors: readonly string[];
  keyword: string;
  locationCode: number;
  languageCode: string;
  serpNote: string | null;
  paa: string[];
  rivals: ContentBriefJobContext["rivals"];
  cards: ContentBriefJobContext["cards"];
  skeleton: SkeletonBrief;
}): Promise<{ error: string | null; briefId: null; serpNote: string | null; jobId: string }> {
  const context: ContentBriefJobContext = {
    domain: input.domain,
    businessSummary: input.businessSummary,
    seedKeywords: [...input.seedKeywords],
    competitors: [...input.competitors],
    paa: [...input.paa],
    rivals: input.rivals.map((rival) => ({ url: rival.url, title: rival.title, h2: [...rival.h2], h3: [...rival.h3] })),
    cards: input.cards.map((card) => ({ ...card })),
    skeleton: input.skeleton,
  };
  const job = await input.store.insertBriefJob({
    projectId: input.projectId,
    status: "pending",
    keyword: input.keyword,
    locationCode: input.locationCode,
    languageCode: input.languageCode,
    serpNote: input.serpNote,
    context,
    briefId: null,
    error: null,
    createdAt: input.now,
    updatedAt: input.now,
  });
  const fail = async (error: string) => {
    await input.store.saveBriefJob({ ...job, status: "error", error, updatedAt: input.now });
    return { error, briefId: null, serpNote: input.serpNote, jobId: job.id };
  };
  const cfg = contentBotWebhookConfig(input.env);
  if (!cfg.ok) return fail(`Content bot is not configured yet (missing ${cfg.missing.join(", ")}).`);
  const wake = contentBriefWake({
    jobId: job.id,
    projectId: input.projectId,
    domain: input.domain,
    targetKeyword: input.keyword,
    businessSummary: input.businessSummary,
    seedKeywords: input.seedKeywords,
    market: { locationCode: input.locationCode, languageCode: input.languageCode },
    competitors: input.competitors,
    paa: input.paa,
    rivals: context.rivals,
    skeleton: input.skeleton,
  });
  try {
    const posted = await postBotWebhook({ url: cfg.url, key: cfg.key, body: wake, fetchImpl: input.fetchImpl });
    if (!posted.ok) return fail(CONTENT_BOT_UNREACHABLE);
  } catch {
    return fail(CONTENT_BOT_UNREACHABLE);
  }
  return { error: null, briefId: null, serpNote: input.serpNote, jobId: job.id };
}
