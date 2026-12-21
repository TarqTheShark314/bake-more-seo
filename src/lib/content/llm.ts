import { z } from "zod";
import { schemaSuggestion } from "@/lib/content/skeleton";
import type { ContentFaqItem, ContentOutlineItem, SkeletonBrief } from "@/lib/content/types";
import { resolveContentLlmProvider } from "@/lib/content/provider";
import { resolveDataForSeoConfig } from "@/lib/dataforseo/config";

export const contentBriefOverlaySchema = z.object({
  relatedKeywords: z.array(z.string()),
  outline: z.array(z.object({ h2: z.string(), h3s: z.array(z.string()) })),
  entities: z.array(z.string()),
  faq: z.array(z.object({ question: z.string(), answerAngle: z.string().nullable() })),
  titleTip: z.string(),
  metaTip: z.string(),
});

export type LlmBriefInput = {
  keyword: string;
  paa: string[];
  rivals: Array<{ url: string; title: string | null; h2: string[]; h3: string[] }>;
  skeleton: SkeletonBrief;
};

export type AppliedBrief = {
  relatedKeywords: string[];
  outline: ContentOutlineItem[];
  entities: string[];
  faq: ContentFaqItem[];
  titleTip: string;
  metaTip: string;
  schemaSuggestion: "FAQPage" | "none";
  applied: boolean;
  validationFailed: boolean;
  llmError: string | null;
};

const SYSTEM_PROMPT = "You write an SEO content brief as JSON. Use only the supplied SERP titles, headings, and questions. Do not invent statistics. Return one JSON object with keys relatedKeywords, outline, entities, faq, titleTip, metaTip. No markdown.";
const ANSWER_ANGLE = "Answer in two sentences using the rival pages.";

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function wantsLiveLlm(env: Record<string, string | undefined>): boolean {
  const explicit = env.DATAFORSEO_MODE?.trim().toLowerCase();
  if (explicit === "mock") return false;
  if (explicit === "live") return true;
  return resolveDataForSeoConfig(env).mode === "live";
}

export function mockOverlay(input: LlmBriefInput): Record<string, unknown> {
  const outline = input.skeleton.outline.map((item, index) => (index === 0 ? { ...item, h3s: ["Oven temperature", "Doneness"] } : item));
  const faq = input.skeleton.faq.length > 0
    ? input.skeleton.faq.map((item) => ({ question: item.question, answerAngle: ANSWER_ANGLE }))
    : [{ question: `What should a reader know about ${input.keyword}?`, answerAngle: ANSWER_ANGLE }];
  return {
    relatedKeywords: input.skeleton.relatedKeywords,
    outline,
    entities: ["Granny Smith", "Honeycrisp"],
    faq,
    titleTip: `Start the title with ${input.keyword}. Keep it between 50 and 60 characters.`,
    metaTip: `Mention ${input.keyword} once in the first 120 characters. Keep the description between 140 and 160 characters.`,
  };
}

const ANTHROPIC_BRIEF_MODEL = "claude-sonnet-5-5";

function briefUserPayload(input: LlmBriefInput) {
  return {
    keyword: input.keyword,
    paa: input.paa,
    rivals: input.rivals.map((rival) => ({ url: rival.url, title: rival.title, h2: rival.h2, h3: rival.h3 })),
    relatedKeywords: input.skeleton.relatedKeywords,
    outline: input.skeleton.outline,
    entities: input.skeleton.entities,
    faq: input.skeleton.faq,
  };
}

function parseJsonContent(content: string, spend: LlmSpend): unknown {
  const trimmed = content.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  try {
    return JSON.parse(trimmed) as unknown;
  } catch {
    throw new ContentLlmSentError("LLM response was not JSON.", false, spend);
  }
}

function anthropicMessagesUrl(base: string): string {
  const trimmed = base.replace(/\/$/, "");
  if (trimmed.endsWith("/v1")) return `${trimmed}/messages`;
  return `${trimmed}/v1/messages`;
}

function anthropicText(parsed: unknown): string | null {
  if (!isRecord(parsed) || !Array.isArray(parsed.content)) return null;
  const parts: string[] = [];
  for (const block of parsed.content) {
    if (isRecord(block) && block.type === "text" && typeof block.text === "string") parts.push(block.text);
  }
  return parts.length > 0 ? parts.join("") : null;
}

export type LlmSpend = { costUsd: number | null; known: boolean };

/** Dollar cost when the provider sends one. Tokens alone are unknown, not zero. */
export function readLlmSpend(body: unknown): LlmSpend {
  if (!isRecord(body)) return { costUsd: null, known: false };
  const usage = isRecord(body.usage) ? body.usage : null;
  const candidates = [body.cost, body.total_cost, usage?.cost, usage?.total_cost, usage?.cost_usd];
  for (const value of candidates) {
    if (typeof value === "number" && Number.isFinite(value) && value >= 0) return { costUsd: value, known: true };
  }
  return { costUsd: null, known: false };
}

/** Reservation when the provider accepts a call and does not return a dollar cost. */
export const CONTENT_LLM_RESERVE_USD = 0.02;

/** Thrown only after the model request has been sent. `spend` is the provider's usage cost when the body included one. */
export class ContentLlmSentError extends Error {
  readonly aborted: boolean;
  readonly spend: LlmSpend | null;
  constructor(message: string, aborted = false, spend: LlmSpend | null = null) {
    super(message);
    this.name = "ContentLlmSentError";
    this.aborted = aborted;
    this.spend = spend;
  }
}

/** Abort the model request this long after it is sent, inside the 180s route limit, so the aborted-after-send row can be written. The call is not retried. Start one only when this window still fits before the save margin. */
export const CONTENT_LLM_TIMEOUT_MS = 150_000;
export const CONTENT_LLM_SAVE_MARGIN_MS = 15_000;
/** The content page route limit. The abort plus the save margin fit inside it. */
export const CONTENT_PAGE_BUDGET_MS = 180_000;

export function contentLlmDeadline(startedAt: number): number {
  return startedAt + CONTENT_PAGE_BUDGET_MS - CONTENT_LLM_SAVE_MARGIN_MS;
}

function asSentError(error: unknown): ContentLlmSentError | null {
  if (error instanceof ContentLlmSentError) return error;
  if (error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError")) {
    return new ContentLlmSentError("The content model timed out after the request was sent.", true);
  }
  return null;
}

async function postModel(fetchImpl: FetchLike, url: string, init: RequestInit): Promise<unknown> {
  let response: Response;
  try {
    response = await fetchImpl(url, { ...init, cache: "no-store", signal: AbortSignal.timeout(CONTENT_LLM_TIMEOUT_MS) });
  } catch (error) {
    const sent = asSentError(error);
    if (sent) throw sent;
    throw error;
  }
  if (!response.ok) throw new ContentLlmSentError(`LLM HTTP ${response.status}`);
  try {
    return await response.json();
  } catch {
    throw new ContentLlmSentError("LLM response was not JSON.");
  }
}

export async function completeContentBriefWithUsage(
  input: LlmBriefInput,
  env: Record<string, string | undefined> = process.env,
  fetchImpl: FetchLike = fetch,
  options?: { deadlineAt?: number },
): Promise<{ raw: unknown; spend: LlmSpend; charged: boolean }> {
  if (!wantsLiveLlm(env)) return { raw: mockOverlay(input), spend: { costUsd: 0, known: true }, charged: false };
  if (resolveContentLlmProvider(env) === "grokbot") {
    throw new Error("CONTENT_LLM_PROVIDER=grokbot does not call a model API.");
  }
  if (options?.deadlineAt !== undefined && options.deadlineAt - Date.now() < CONTENT_LLM_TIMEOUT_MS) {
    throw new Error("The content model was not called. The remaining time is shorter than the model timeout.");
  }
  const key = env.CONTENT_LLM_API_KEY?.trim() ?? "";
  if (!key) throw new Error("CONTENT_LLM_API_KEY is empty.");
  const provider = env.CONTENT_LLM_PROVIDER?.trim().toLowerCase() ?? "";
  const modelOverride = env.CONTENT_LLM_MODEL?.trim() ?? "";
  const baseOverride = env.CONTENT_LLM_BASE_URL?.trim() ?? "";
  if (provider === "anthropic") {
    const parsed = await postModel(fetchImpl, anthropicMessagesUrl(baseOverride || "https://api.anthropic.com"), {
      method: "POST",
      headers: { "x-api-key": key, "anthropic-version": "2023-06-01", "content-type": "application/json" },
      body: JSON.stringify({
        model: modelOverride || ANTHROPIC_BRIEF_MODEL,
        max_tokens: 1200,
        temperature: 0,
        system: SYSTEM_PROMPT,
        messages: [{ role: "user", content: JSON.stringify(briefUserPayload(input)) }],
      }),
    });
    const spend = readLlmSpend(parsed);
    const text = anthropicText(parsed);
    if (text === null) throw new ContentLlmSentError("LLM response was not JSON.", false, spend);
    return { raw: parseJsonContent(text, spend), spend, charged: true };
  }
  const base = (baseOverride || "https://api.openai.com/v1").replace(/\/$/, "");
  const parsed = await postModel(fetchImpl, `${base}/chat/completions`, {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model: modelOverride || "gpt-4.1-mini",
      temperature: 0,
      max_tokens: 1200,
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: SYSTEM_PROMPT },
        { role: "user", content: JSON.stringify(briefUserPayload(input)) },
      ],
    }),
  });
  const spend = readLlmSpend(parsed);
  const content = isRecord(parsed) && Array.isArray(parsed.choices) && isRecord(parsed.choices[0]) && isRecord(parsed.choices[0].message)
    ? parsed.choices[0].message.content
    : null;
  if (typeof content !== "string") throw new ContentLlmSentError("LLM response was not JSON.", false, spend);
  return { raw: parseJsonContent(content, spend), spend, charged: true };
}

export async function completeContentBrief(
  input: LlmBriefInput,
  env: Record<string, string | undefined> = process.env,
  fetchImpl: FetchLike = fetch,
  options?: { deadlineAt?: number },
): Promise<unknown> {
  return (await completeContentBriefWithUsage(input, env, fetchImpl, options)).raw;
}

function trimmedStrings(value: unknown, min: number, max: number, limit: number): string[] | null {
  if (!Array.isArray(value) || value.length > limit) return null;
  const out: string[] = [];
  for (const item of value) {
    if (typeof item !== "string") return null;
    const text = item.trim();
    if (text.length < min || text.length > max) return null;
    out.push(text);
  }
  return out;
}

export function applyOverlay(keyword: string, skeleton: SkeletonBrief, raw: unknown): AppliedBrief {
  const keep = (llmError: string | null, applied: boolean, validationFailed: boolean): AppliedBrief => ({
    relatedKeywords: skeleton.relatedKeywords,
    outline: skeleton.outline,
    entities: skeleton.entities,
    faq: skeleton.faq,
    titleTip: skeleton.titleTip,
    metaTip: skeleton.metaTip,
    schemaSuggestion: schemaSuggestion(skeleton.faq),
    applied,
    validationFailed,
    llmError,
  });
  if (!isRecord(raw)) return keep("LLM response was not a JSON object.", false, true);
  let validationFailed = false;
  const target = keyword.trim().replace(/\s+/g, " ").toLowerCase();
  const relatedRaw = trimmedStrings(raw.relatedKeywords, 2, 80, 12);
  const relatedUnique = relatedRaw !== null && relatedRaw.length >= 1 && new Set(relatedRaw.map((item) => item.toLowerCase())).size === relatedRaw.length && relatedRaw.every((item) => item.toLowerCase() !== target);
  const relatedKeywords = relatedUnique && relatedRaw ? relatedRaw : skeleton.relatedKeywords;
  let outline = skeleton.outline;
  if (Array.isArray(raw.outline) && raw.outline.length >= 4 && raw.outline.length <= 8) {
    const next: ContentOutlineItem[] = [];
    let ok = true;
    for (const item of raw.outline) {
      if (!isRecord(item) || typeof item.h2 !== "string" || !Array.isArray(item.h3s)) {
        ok = false;
        break;
      }
      const h2 = item.h2.trim();
      if (h2.length < 3 || h2.length > 120 || item.h3s.length > 3) {
        ok = false;
        break;
      }
      const h3s: string[] = [];
      for (const h3 of item.h3s) {
        if (typeof h3 !== "string") {
          ok = false;
          break;
        }
        const text = h3.trim();
        if (text.length < 3 || text.length > 120) {
          ok = false;
          break;
        }
        h3s.push(text);
      }
      if (!ok) break;
      next.push({ h2, h3s });
    }
    if (ok) outline = next;
    else validationFailed = true;
  } else {
    validationFailed = true;
  }
  const entityRaw = trimmedStrings(raw.entities, 2, 60, 8);
  const entities = entityRaw ?? skeleton.entities;
  if (!entityRaw) validationFailed = true;
  let faq = skeleton.faq;
  const fallbackFaq = (): ContentFaqItem[] =>
    faq.length > 0 ? faq : [{ question: `What should a reader know about ${keyword.trim().replace(/\s+/g, " ")}?`, answerAngle: null }];
  if (Array.isArray(raw.faq) && raw.faq.length === 0) {
    faq = fallbackFaq();
  } else if (Array.isArray(raw.faq) && raw.faq.length <= 8) {
    const next: ContentFaqItem[] = [];
    let ok = true;
    for (const item of raw.faq) {
      if (!isRecord(item) || typeof item.question !== "string") {
        ok = false;
        break;
      }
      const question = item.question.trim();
      if (question.length < 3 || question.length > 160) {
        ok = false;
        break;
      }
      let answerAngle: string | null = null;
      if (item.answerAngle !== null) {
        if (typeof item.answerAngle !== "string") {
          ok = false;
          break;
        }
        answerAngle = item.answerAngle.trim();
        if (answerAngle.length < 1 || answerAngle.length > 240) {
          ok = false;
          break;
        }
      }
      next.push({ question, answerAngle });
    }
    if (ok) faq = next.length > 0 ? next : fallbackFaq();
    else {
      validationFailed = true;
      faq = fallbackFaq();
    }
  } else {
    validationFailed = true;
    faq = fallbackFaq();
  }
  const titleText = typeof raw.titleTip === "string" ? raw.titleTip.trim() : "";
  const metaText = typeof raw.metaTip === "string" ? raw.metaTip.trim() : "";
  const titleOk = titleText.length > 0 && titleText.length <= 200;
  const metaOk = metaText.length > 0 && metaText.length <= 240;
  const titleTip = titleOk ? titleText : skeleton.titleTip;
  const metaTip = metaOk ? metaText : skeleton.metaTip;
  if (!titleOk || !metaOk) validationFailed = true;
  return {
    relatedKeywords,
    outline,
    entities,
    faq,
    titleTip,
    metaTip,
    schemaSuggestion: schemaSuggestion(faq),
    applied: true,
    validationFailed,
    llmError: validationFailed ? "LLM response failed validation." : null,
  };
}
