import type { BacklinksEndpointId, LabsEndpointId } from "@/lib/cache/ttl";
import { aiModeFixture } from "@/lib/aeo/ai-mode";
import { keywordVolumeFixture } from "@/lib/aeo/keyword-volume";
import { llmResponseTaskBody } from "@/lib/aeo/request";
import { buildMockLlmResponse } from "@/lib/aeo/mock";
import { monthStamp } from "@/lib/aeo/text";
import type { LlmResponseEngine } from "@/lib/aeo/types";
import { visibilityFixture } from "@/lib/aeo/visibility";
import { buildMockContentSerp } from "@/lib/content/serp-mock";
import { resolveDataForSeoConfig, type DataForSeoConfig } from "@/lib/dataforseo/config";
import { buildMockBacklinks } from "@/lib/dataforseo/backlinks-mock";
import { buildMockContentAnalysis } from "@/lib/mentions/mock";
import { buildMockBusinessInfo, buildMockListings, buildMockLocalFinder } from "@/lib/local/mock";
import { buildMockPayload } from "@/lib/dataforseo/mock";
import type { ContentSerpTask } from "@/lib/dataforseo/tasks";
import { abortAfterSendMessage } from "@/lib/cost/ledger";
import { VendorError } from "@/lib/dataforseo/types";
import { buildMockSerp, weekStamp } from "@/lib/ranks/mock-serp";
import type { SerpOrganicTask } from "@/lib/ranks/types";

const BASE = "https://api.dataforseo.com/v3/dataforseo_labs/google";
const BACKLINKS_BASE = "https://api.dataforseo.com/v3/backlinks";

const BACKLINK_PATHS: Record<BacklinksEndpointId, string> = {
  "backlinks.summary": "summary",
  "backlinks.referring_domains": "referring_domains",
  "backlinks.backlinks": "backlinks",
  "backlinks.timeseries_new_lost": "timeseries_new_lost_summary",
  "backlinks.bulk_spam_score": "bulk_spam_score",
  "backlinks.domain_intersection": "domain_intersection",
};
const SERP_ORGANIC_URL = "https://api.dataforseo.com/v3/serp/google/organic/live/advanced";
const AI_MODE_URL = "https://api.dataforseo.com/v3/serp/google/ai_mode/live/advanced";
const AI_KEYWORD_VOLUME_URL = "https://api.dataforseo.com/v3/ai_optimization/ai_keyword_data/keywords_search_volume/live";
const MENTIONS_MULTI_URL = "https://api.dataforseo.com/v3/ai_optimization/llm_mentions/multi_target_metrics/live";
const MENTIONS_TARGET_URL = "https://api.dataforseo.com/v3/ai_optimization/llm_mentions/target_metrics/live";
const MENTIONS_SEARCH_URL = "https://api.dataforseo.com/v3/ai_optimization/llm_mentions/search_mentions/live";

export const LLM_TIMEOUT_MS = 120_000;
/** Content SERP uses the same full live window as organic rank checks. A shorter abort can bill a call that is never stored. */
export const CONTENT_SERP_TIMEOUT_MS = 120_000;
/** Brief SERP with goto resolution. On timeout the call is repeated once without it. */
export const CONTENT_SERP_RESOLVE_TIMEOUT_MS = 60_000;
export const CONTENT_SERP_FALLBACK_TIMEOUT_MS = 45_000;

export type LlmResponseTask = {
  engine: LlmResponseEngine;
  user_prompt: string;
  locationCode: number;
};

export type LlmMentionsTask = {
  platform: string;
  location_code: number;
  language_code: string;
  targets: Array<{ key: string; domain: string }>;
};

export type GoogleAiModeTask = {
  keyword: string;
  location_code: number;
  language_code: string;
};

export type AiKeywordVolumeTask = {
  keywords: string[];
  location_code: number;
  language_code: string;
};

export type VisibilityOverviewTask = {
  domain: string;
  location_code: number;
  language_code: string;
};

const LLM_RESPONSE_TARGETS: Record<LlmResponseEngine, { url: string; model: string }> = {
  chatgpt: { url: "https://api.dataforseo.com/v3/ai_optimization/chat_gpt/llm_responses/live", model: "gpt-4.1-mini" },
  perplexity: { url: "https://api.dataforseo.com/v3/ai_optimization/perplexity/llm_responses/live", model: "sonar" },
  gemini: { url: "https://api.dataforseo.com/v3/ai_optimization/gemini/llm_responses/live", model: "gemini-2.5-flash" },
  claude: { url: "https://api.dataforseo.com/v3/ai_optimization/claude/llm_responses/live", model: "claude-haiku-4-5" },
};

const PATHS: Record<LabsEndpointId, string> = {
  "labs.keyword_overview": "keyword_overview",
  "labs.keyword_ideas": "keyword_ideas",
  "labs.ranked_keywords": "ranked_keywords",
  "labs.domain_intersection": "domain_intersection",
  "labs.bulk_traffic_estimation": "bulk_traffic_estimation",
  "labs.domain_rank_overview": "domain_rank_overview",
  "labs.historical_rank_overview": "historical_rank_overview",
  "labs.relevant_pages": "relevant_pages",
  "labs.competitors_domain": "competitors_domain",
};

function mentionDomain(domain: string) {
  return { domain, search_filter: "include" as const, include_subdomains: true };
}

function businessKeyword(task: Record<string, unknown>): string {
  const name = typeof task.business_name === "string" && task.business_name.trim() ? task.business_name.trim() : String(task.keyword ?? "");
  const address = typeof task.address === "string" ? task.address.trim() : "";
  const phone = typeof task.phone === "string" ? task.phone.trim() : "";
  return [name, address, phone].filter(Boolean).join(", ");
}

/** Local finder zoom. DataForSEO wants `lat,lng,zoom` with zoom from 4z through 18z. */
export const LOCAL_FINDER_ZOOM = "15z";

export function localFinderCoordinate(latitude: number, longitude: number): string {
  return `${latitude},${longitude},${LOCAL_FINDER_ZOOM}`;
}

function localFinderCoordinateFromRaw(value: unknown): string {
  const raw = typeof value === "string" ? value : "";
  if (/,\d{1,2}z$/i.test(raw)) return raw;
  const parts = raw.split(",").map((part) => part.trim()).filter(Boolean);
  if (parts.length >= 2) return `${parts[0]},${parts[1]},${LOCAL_FINDER_ZOOM}`;
  return raw;
}

/** my_business_info uses a millimetre radius. Business listings search uses kilometres. */
function locationCoordinate(task: Record<string, unknown>, radius: number): string {
  const lat = typeof task.latitude === "number" ? task.latitude : Number(task.latitude);
  const lng = typeof task.longitude === "number" ? task.longitude : Number(task.longitude);
  if (Number.isFinite(lat) && Number.isFinite(lng)) return `${lat},${lng},${radius}`;
  const raw = typeof task.location_coordinate === "string" ? task.location_coordinate : "";
  const parts = raw.split(",").map((part) => part.trim()).filter(Boolean);
  if (parts.length >= 3) return `${parts[0]},${parts[1]},${parts[2]}`;
  if (parts.length === 2) return `${parts[0]},${parts[1]},${radius}`;
  return raw;
}

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export type DataForSeoClientOptions = {
  config: DataForSeoConfig;
  login?: string;
  password?: string;
  fetchImpl?: FetchLike;
};

/**
 * Server-side DataForSEO Labs client.
 * Credentials stay in this process. One attempt per call — no paid retries.
 */
export class DataForSeoClient {
  constructor(private readonly options: DataForSeoClientOptions) {}

  async post(endpoint: LabsEndpointId, task: Record<string, unknown>): Promise<unknown> {
    if (this.options.config.mode === "misconfigured") {
      throw new VendorError(this.options.config.message);
    }
    if (this.options.config.mode === "mock") {
      return buildMockPayload(endpoint, task);
    }
    return this.postJson(`${BASE}/${PATHS[endpoint]}/live`, [task]);
  }

  /** DataForSEO Backlinks live call. Mock mode does not use the network. */
  async backlinks(endpoint: BacklinksEndpointId, task: Record<string, unknown>): Promise<unknown> {
    if (this.options.config.mode === "misconfigured") {
      throw new VendorError(this.options.config.message);
    }
    if (this.options.config.mode === "mock") {
      return buildMockBacklinks(endpoint, task);
    }
    return this.postJson(`${BACKLINKS_BASE}/${BACKLINK_PATHS[endpoint]}/live`, [task]);
  }

  /**
   * Google organic SERP, depth 100.
   * Mock context (`domains`, `weekStamp`) is never sent on the live request.
   */
  async serpOrganic(
    task: SerpOrganicTask,
    mockCtx?: { domains: string[]; weekStamp: string },
    timeoutMs = 60_000,
    resolveGotoUrls = false,
    loadAsyncAiOverview = false,
    resolvePoisonedResults = false,
  ): Promise<unknown> {
    if (this.options.config.mode === "misconfigured") {
      throw new VendorError(this.options.config.message);
    }
    if (this.options.config.mode === "mock") {
      return buildMockSerp(task, mockCtx ?? { domains: [], weekStamp: weekStamp(new Date()) });
    }
    return this.postJson(
      SERP_ORGANIC_URL,
      [
        {
          keyword: task.keyword,
          location_code: task.location_code,
          language_code: task.language_code,
          device: task.device,
          os: task.device === "mobile" ? "android" : "windows",
          depth: task.depth,
          // Live mode leaves google.com/goto in place unless this is set. It is free and not decodable locally.
          ...(resolveGotoUrls ? { resolve_goto_urls: true } : {}),
          // One extra base price, refunded when no asynchronous AI Overview is returned.
          ...(loadAsyncAiOverview ? { load_async_ai_overview: true } : {}),
          // One extra SERP page per task. Rank checks send true. Other SERPs omit it.
          ...(resolvePoisonedResults ? { resolve_poisoned_results: true } : {}),
        },
      ],
      timeoutMs,
    );
  }

  /**
   * Desktop organic SERP, depth 10, for a content brief.
   * Mock does not use the network. Live calls get the full 60 second window.
   */
  async serpContentTop10(task: ContentSerpTask): Promise<unknown> {
    if (this.options.config.mode === "misconfigured") {
      throw new VendorError(this.options.config.message);
    }
    if (this.options.config.mode === "mock") {
      return buildMockContentSerp(task);
    }
    const body = (resolveGotoUrls: boolean) => [
      {
        keyword: task.keyword,
        location_code: task.location_code,
        language_code: task.language_code,
        device: "desktop",
        os: "windows",
        depth: 10,
        ...(resolveGotoUrls ? { resolve_goto_urls: true } : {}),
      },
    ];
    try {
      return await this.postJson(SERP_ORGANIC_URL, body(true), CONTENT_SERP_RESOLVE_TIMEOUT_MS);
    } catch (error) {
      // Resolving Google goto links can hold a live call past two minutes. Ask once more without it;
      // the brief decodes goto wrappers itself. The first call may still be billed (about $0.002).
      if (!(error instanceof VendorError) || !error.sent || error.received) throw error;
      return this.postJson(SERP_ORGANIC_URL, body(false), CONTENT_SERP_FALLBACK_TIMEOUT_MS);
    }
  }

  /**
   * LLM Responses for ChatGPT, Perplexity, Gemini, and Claude.
   * Mock context is never sent on the live request. Grok has no vendor URL.
   */
  async llmResponses(task: LlmResponseTask, mockCtx?: { domain: string; competitors: string[]; monthStamp: string }): Promise<unknown> {
    if (this.options.config.mode === "misconfigured") {
      throw new VendorError(this.options.config.message);
    }
    if (this.options.config.mode === "mock") {
      return buildMockLlmResponse({
        domain: mockCtx?.domain ?? "",
        prompt: task.user_prompt,
        engine: task.engine,
        monthStamp: mockCtx?.monthStamp ?? monthStamp(new Date()),
        competitors: mockCtx?.competitors ?? [],
      });
    }
    const target = LLM_RESPONSE_TARGETS[task.engine];
    const payload = llmResponseTaskBody({
      engine: task.engine,
      userPrompt: task.user_prompt,
      modelName: target.model,
      locationCode: task.locationCode,
    });
    const raw = await this.postJson(target.url, [payload], LLM_TIMEOUT_MS);
    if (!rejectsModel(raw)) return raw;
    // The vendor retires model names. Ask its free model list for a current one and retry once.
    const current = await this.currentModel(target.url, target.model);
    if (!current || current === target.model) return raw;
    return this.postJson(target.url, [{ ...payload, model_name: current }], LLM_TIMEOUT_MS);
  }

  private async currentModel(liveUrl: string, preferred: string): Promise<string | null> {
    try {
      const raw = await this.getJson(liveUrl.replace(/\/live$/, "/models"));
      return pickModel(raw, preferred);
    } catch {
      return null;
    }
  }

  /**
   * Google AI Mode live advanced. Not the organic AI Overview task.
   * `calculate_rectangles` is omitted so the published $0.004 page price is not doubled.
   * Mock mode does not fetch.
   */
  async googleAiMode(task: GoogleAiModeTask, mockCtx?: { domain: string }): Promise<unknown> {
    if (this.options.config.mode === "misconfigured") {
      throw new VendorError(this.options.config.message);
    }
    if (this.options.config.mode === "mock") {
      return aiModeFixture({ prompt: task.keyword, domain: mockCtx?.domain ?? "fixture.example" });
    }
    return this.postJson(AI_MODE_URL, [
      {
        keyword: task.keyword,
        location_code: task.location_code,
        language_code: task.language_code,
        device: "desktop",
        os: "windows",
      },
    ]);
  }

  /** AI keyword search volume. Mock mode does not fetch. */
  async aiKeywordVolume(task: AiKeywordVolumeTask): Promise<unknown> {
    if (this.options.config.mode === "misconfigured") {
      throw new VendorError(this.options.config.message);
    }
    if (this.options.config.mode === "mock") return keywordVolumeFixture(task.keywords);
    return this.postJson(AI_KEYWORD_VOLUME_URL, [
      {
        keywords: task.keywords,
        location_code: task.location_code,
        language_code: task.language_code,
      },
    ]);
  }

  /**
   * LLM Mentions target metrics for one domain. Platform is omitted so chat_gpt and google
   * both come back. Mock mode does not fetch.
   */
  async visibilityOverview(task: VisibilityOverviewTask): Promise<unknown> {
    if (this.options.config.mode === "misconfigured") {
      throw new VendorError(this.options.config.message);
    }
    if (this.options.config.mode === "mock") return visibilityFixture(task.domain);
    return this.postJson(
      MENTIONS_TARGET_URL,
      [
        {
          location_code: task.location_code,
          language_code: task.language_code,
          target: [mentionDomain(task.domain)],
        },
      ],
      LLM_TIMEOUT_MS,
    );
  }

  /** LLM Mentions. Mock mode does not fetch. Two or more targets use multi-target metrics. */
  async llmMentions(task: LlmMentionsTask): Promise<unknown> {
    if (this.options.config.mode === "misconfigured") {
      throw new VendorError(this.options.config.message);
    }
    if (this.options.config.mode === "mock") {
      return {
        status_code: 20000,
        status_message: "Ok.",
        cost: 0,
        tasks: [{ status_code: 20000, cost: 0, result: [{ total: { platform: [] } }] }],
      };
    }
    const multiple = task.targets.length >= 2;
    return this.postJson(
      multiple ? MENTIONS_MULTI_URL : MENTIONS_TARGET_URL,
      [
        multiple
          ? {
              platform: task.platform,
              location_code: task.location_code,
              language_code: task.language_code,
              targets: task.targets.map((target) => ({
                key: target.key,
                target: [mentionDomain(target.domain)],
              })),
            }
          : {
              platform: task.platform,
              location_code: task.location_code,
              language_code: task.language_code,
              target: task.targets.map((target) => mentionDomain(target.domain)),
            },
      ],
      LLM_TIMEOUT_MS,
    );
  }

  /** Content Analysis search. Mock mode does not use the network. */
  async contentAnalysis(task: Record<string, unknown>): Promise<unknown> {
    if (this.options.config.mode === "misconfigured") {
      throw new VendorError(this.options.config.message);
    }
    if (this.options.config.mode === "mock") return buildMockContentAnalysis(task);
    return this.postJson("https://api.dataforseo.com/v3/content_analysis/search/live", [task]);
  }

  /**
   * LLM Mentions search for question prompts. Mock mode does not fetch.
   * One task, platform google, limit capped by the caller.
   */
  async searchMentions(task: Record<string, unknown>): Promise<unknown> {
    if (this.options.config.mode === "misconfigured") {
      throw new VendorError(this.options.config.message);
    }
    if (this.options.config.mode === "mock") {
      const keyword = Array.isArray(task.target) && task.target[0] && typeof task.target[0] === "object" && task.target[0] && "keyword" in task.target[0]
        ? String((task.target[0] as { keyword?: unknown }).keyword ?? "")
        : "";
      return {
        status_code: 20000,
        status_message: "Ok.",
        cost: 0,
        tasks: [
          {
            status_code: 20000,
            cost: 0,
            result: [
              {
                items: [
                  {
                    platform: "google",
                    question: `what is ${keyword}`.trim(),
                    ai_search_volume: null,
                    sources: [{ domain: "example.com", url: "https://example.com/source" }],
                  },
                ],
              },
            ],
          },
        ],
      };
    }
    return this.postJson(MENTIONS_SEARCH_URL, [task], LLM_TIMEOUT_MS);
  }

  async businessInfo(task: Record<string, unknown>): Promise<unknown> {
    if (this.options.config.mode === "misconfigured") throw new VendorError(this.options.config.message);
    if (this.options.config.mode === "mock") return buildMockBusinessInfo(task);
    return this.postJson("https://api.dataforseo.com/v3/business_data/google/my_business_info/live", [
      {
        keyword: businessKeyword(task).slice(0, 700),
        language_code: typeof task.language_code === "string" && task.language_code ? task.language_code : "en",
        location_coordinate: locationCoordinate(task, 100_000),
      },
    ]);
  }

  async businessListings(task: Record<string, unknown>): Promise<unknown> {
    if (this.options.config.mode === "misconfigured") throw new VendorError(this.options.config.message);
    if (this.options.config.mode === "mock") return buildMockListings(task);
    return this.postJson("https://api.dataforseo.com/v3/business_data/business_listings/search/live", [
      {
        title: String(task.business_name ?? task.keyword ?? "").slice(0, 200),
        location_coordinate: locationCoordinate(task, 5),
        limit: task.limit,
      },
    ]);
  }

  async localFinder(task: Record<string, unknown>): Promise<unknown> {
    if (this.options.config.mode === "misconfigured") throw new VendorError(this.options.config.message);
    if (this.options.config.mode === "mock") return buildMockLocalFinder(task);
    const keyword = task.keyword;
    const language = typeof task.language_code === "string" && task.language_code ? task.language_code : "en";
    const lat = typeof task.latitude === "number" ? task.latitude : Number(task.latitude);
    const lng = typeof task.longitude === "number" ? task.longitude : Number(task.longitude);
    const coordinate = Number.isFinite(lat) && Number.isFinite(lng)
      ? localFinderCoordinate(lat, lng)
      : localFinderCoordinateFromRaw(task.location_coordinate);
    return this.postJson("https://api.dataforseo.com/v3/serp/google/local_finder/live/advanced", [
      { keyword, location_coordinate: coordinate, language_code: language, device: "desktop" },
    ]);
  }

  /** Standard-queue organic SERP. Charged when the task is posted. task_get does not post again. */
  async serpTaskPost(tasks: Array<Record<string, unknown>>): Promise<unknown> {
    if (this.options.config.mode === "misconfigured") throw new VendorError(this.options.config.message);
    if (this.options.config.mode === "mock") {
      return {
        status_code: 20000,
        status_message: "Ok.",
        cost: 0,
        tasks: tasks.map((task, index) => ({
          id: `mock-serp-${index}-${String(task.keyword ?? "kw")}`,
          status_code: 20100,
          status_message: "Task Created.",
          cost: 0,
          data: task,
        })),
      };
    }
    return this.postJson("https://api.dataforseo.com/v3/serp/google/organic/task_post", tasks, 60_000);
  }

  /** One standard-queue task. DataForSEO documents GET, not a posted id list. */
  async serpTaskGet(id: string, mockTask?: Record<string, unknown>): Promise<unknown> {
    if (this.options.config.mode === "misconfigured") throw new VendorError(this.options.config.message);
    if (this.options.config.mode === "mock") {
      return {
        status_code: 20000,
        status_message: "Ok.",
        cost: 0,
        tasks: [
          {
            id,
            status_code: 20000,
            status_message: "Ok.",
            cost: 0,
            result: [
              {
                keyword: String(mockTask?.keyword ?? ""),
                items: [{ type: "organic", rank_group: 1, url: "https://example.com/", domain: "example.com" }],
              },
            ],
          },
        ],
      };
    }
    return this.getJson(`https://api.dataforseo.com/v3/serp/google/organic/task_get/advanced/${encodeURIComponent(id)}`);
  }

  private async getJson(url: string, timeoutMs = 60_000): Promise<unknown> {
    return this.sendJson(url, { method: "GET", timeoutMs });
  }

  private async postJson(url: string, body: unknown, timeoutMs = 60_000): Promise<unknown> {
    return this.sendJson(url, { method: "POST", body, timeoutMs });
  }

  private async sendJson(url: string, init: { method: "GET" | "POST"; body?: unknown; timeoutMs: number }): Promise<unknown> {
    const login = this.options.login ?? "";
    const password = this.options.password ?? "";
    if (!login || !password) {
      throw new VendorError("DATAFORSEO_MODE=live requires DATAFORSEO_LOGIN and DATAFORSEO_PASSWORD. No vendor call was made.");
    }
    const fetchImpl = this.options.fetchImpl ?? fetch;
    const auth = Buffer.from(`${login}:${password}`).toString("base64");
    let response: Response;
    try {
      response = await fetchImpl(url, {
        method: init.method,
        headers: {
          Authorization: `Basic ${auth}`,
          ...(init.method === "POST" ? { "Content-Type": "application/json" } : {}),
        },
        ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
        cache: "no-store",
        signal: AbortSignal.timeout(init.timeoutMs),
      });
    } catch (error) {
      const aborted = error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
      if (aborted) throw new VendorError(abortAfterSendMessage(init.timeoutMs), null, true);
      const message = error instanceof Error ? error.message : "Network request failed.";
      throw new VendorError(`DataForSEO request failed: ${message}`);
    }
    if (!response.ok) {
      throw new VendorError(`DataForSEO returned HTTP ${response.status}.`, response.status);
    }
    let parsed: unknown;
    try {
      parsed = await response.json();
    } catch {
      throw new VendorError("DataForSEO returned a response that was not JSON.", null, false, true);
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new VendorError("DataForSEO returned an unreadable payload.", null, false, true);
    }
    const status = (parsed as { status_code?: unknown; status_message?: unknown }).status_code;
    if (status !== 20000) {
      const message = (parsed as { status_message?: unknown }).status_message;
      throw new VendorError(
        typeof message === "string" && message.length > 0 ? message : "Vendor request failed.",
        typeof status === "number" ? status : null,
      );
    }
    return parsed;
  }
}

export function createDataForSeoClient(env: NodeJS.ProcessEnv = process.env, fetchImpl?: FetchLike): DataForSeoClient {
  const config = resolveDataForSeoConfig(env);
  return new DataForSeoClient({
    config,
    login: env.DATAFORSEO_LOGIN,
    password: env.DATAFORSEO_PASSWORD,
    fetchImpl,
  });
}

function firstTask(raw: unknown): Record<string, unknown> | null {
  if (!raw || typeof raw !== "object") return null;
  const tasks = (raw as { tasks?: unknown }).tasks;
  const task = Array.isArray(tasks) ? tasks[0] : null;
  return task && typeof task === "object" ? (task as Record<string, unknown>) : null;
}

/** True when the vendor refused the request because the model name is not available. */
export function rejectsModel(raw: unknown): boolean {
  const task = firstTask(raw);
  const message = typeof task?.status_message === "string" ? task.status_message : "";
  return task?.status_code !== 20000 && /model_name/i.test(message);
}

/** Picks a web-search model from the vendor list: the preferred name, else one of the same tier (flash, mini, haiku), else the first. */
export function pickModel(raw: unknown, preferred: string): string | null {
  const task = firstTask(raw);
  const rows = Array.isArray(task?.result) ? task.result : [];
  const models = rows
    .filter((row): row is Record<string, unknown> => Boolean(row) && typeof row === "object")
    .filter((row) => row.web_search_supported !== false && typeof row.model_name === "string")
    .map((row) => row.model_name as string);
  if (models.length === 0) return null;
  const exact = models.find((name) => name === preferred || name.startsWith(`${preferred}-`));
  if (exact) return exact;
  const tier = ["flash", "mini", "haiku", "sonar"].find((word) => preferred.includes(word));
  const stable = (name: string) => !/preview|exp/i.test(name);
  return models.find((name) => tier && name.includes(tier) && stable(name)) ?? models.find((name) => tier && name.includes(tier)) ?? models.find(stable) ?? models[0]!;
}
