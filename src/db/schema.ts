import { sql } from "drizzle-orm";
import { boolean, index, integer, jsonb, numeric, pgTable, primaryKey, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import type { MentionCompetitor } from "@/lib/aeo/types";
import type { ContentBriefJobContext, ContentFaqItem, ContentOutlineItem, ContentRivalCard, ContentScoreBreakdown } from "@/lib/content/types";
import type { HelperProposal, HelperTurnStatus } from "@/lib/helper/types";
import type { MonthlyReportSnapshot } from "@/lib/reports/monthly";
import type { RankDevice } from "@/lib/ranks/types";

export const projects = pgTable("projects", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  primaryDomain: text("primary_domain").notNull(),
  competitorDomains: jsonb("competitor_domains").$type<string[]>().notNull().default([]),
  monthlyApiBudgetUsd: numeric("monthly_api_budget_usd", { precision: 12, scale: 2 }),
  crawlPageCap: integer("crawl_page_cap").notNull().default(50),
  cmsProvider: text("cms_provider"),
  locationCode: integer("location_code").notNull().default(2840),
  languageCode: text("language_code").notNull().default("en"),
  devices: jsonb("devices").$type<RankDevice[]>().notNull().default(["desktop", "mobile"]),
  rankCompetitorDomains: jsonb("rank_competitor_domains").$type<string[]>().notNull().default([]),
  systemKey: text("system_key"),
  gscProperty: text("gsc_property"),
  seedKeywords: text("seed_keywords").array().notNull().default(sql`'{}'::text[]`),
  businessSummary: text("business_summary"),
  hasPhysicalLocation: boolean("has_physical_location").notNull().default(false),
  physicalAddress: text("physical_address"),
  physicalCity: text("physical_city"),
  brandTerms: text("brand_terms").array().notNull().default(sql`'{}'::text[]`),
  competitorBrandTerms: text("competitor_brand_terms").array().notNull().default(sql`'{}'::text[]`),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [uniqueIndex("projects_system_key").on(table.systemKey), uniqueIndex("projects_gsc_property").on(table.gscProperty)]);

export const gscQuerySnapshots = pgTable(
  "gsc_query_snapshots",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    period: text("period").notNull(),
    query: text("query").notNull(),
    page: text("page"),
    clicks: integer("clicks").notNull(),
    impressions: integer("impressions").notNull(),
    ctr: numeric("ctr", { precision: 8, scale: 6 }).notNull(),
    position: numeric("position", { precision: 8, scale: 2 }).notNull(),
    source: text("source").$type<"demo" | "live" | "manual">().notNull().default("manual"),
  },
  (table) => [uniqueIndex("gsc_query_snapshots_identity").on(table.projectId, table.period, table.query, sql`coalesce(${table.page}, '')`)],
);

/** refresh_token stores AES-256-GCM ciphertext. Never write or log the plaintext. */
export const gscConnections = pgTable("gsc_connections", {
  projectId: uuid("project_id")
    .primaryKey()
    .references(() => projects.id, { onDelete: "cascade" }),
  refreshToken: text("refresh_token").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  lastSyncAt: timestamp("last_sync_at", { withTimezone: true }),
  lastSyncStatus: text("last_sync_status").$type<"ok" | "empty" | "error" | "loading">(),
  lastSyncError: text("last_sync_error"),
});

export const keywordGapRuns = pgTable("keyword_gap_runs", {
  id: uuid("id").primaryKey().defaultRandom(),
  projectId: uuid("project_id")
    .notNull()
    .references(() => projects.id, { onDelete: "cascade" }),
  competitors: jsonb("competitors").$type<string[]>().notNull(),
  locationCode: integer("location_code").notNull(),
  languageCode: text("language_code").notNull(),
  limit: integer("limit").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const keywordGapItems = pgTable(
  "keyword_gap_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    runId: uuid("run_id")
      .notNull()
      .references(() => keywordGapRuns.id, { onDelete: "cascade" }),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    list: text("list").notNull(),
    keyword: text("keyword").notNull(),
    searchVolume: integer("search_volume"),
    keywordDifficulty: numeric("keyword_difficulty", { precision: 8, scale: 2 }),
    intent: text("intent"),
    ourPosition: integer("our_position"),
    bestCompetitor: text("best_competitor").notNull(),
    bestCompetitorPosition: integer("best_competitor_position"),
    competitors: jsonb("competitors").$type<Array<{ domain: string; position: number | null; url: string | null }>>().notNull(),
    score: numeric("score", { precision: 14, scale: 4 }),
  },
  (table) => [uniqueIndex("keyword_gap_items_identity").on(table.runId, table.list, sql`lower(${table.keyword})`)],
);

export const contentBriefs = pgTable(
  "content_briefs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
    keyword: text("keyword").notNull(),
    locationCode: integer("location_code").notNull(),
    languageCode: text("language_code").notNull(),
    device: text("device").$type<"desktop">().notNull(),
    status: text("status").$type<"complete" | "incomplete">().notNull(),
    incompleteReason: text("incomplete_reason").$type<"thin_sources" | "llm_failed" | "llm_failed_and_thin_sources" | null>(),
    wordCountTarget: integer("word_count_target").notNull(),
    fleschTarget: integer("flesch_target").notNull(),
    relatedKeywords: jsonb("related_keywords").$type<string[]>().notNull(),
    outline: jsonb("outline").$type<ContentOutlineItem[]>().notNull(),
    paa: jsonb("paa").$type<string[]>().notNull(),
    entities: jsonb("entities").$type<string[]>().notNull(),
    faq: jsonb("faq").$type<ContentFaqItem[]>().notNull(),
    schemaSuggestion: text("schema_suggestion").$type<"FAQPage" | "none">().notNull(),
    rivals: jsonb("rivals").$type<ContentRivalCard[]>().notNull(),
    titleTip: text("title_tip").notNull(),
    metaTip: text("meta_tip").notNull(),
    llmError: text("llm_error"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("content_briefs_project_created").on(table.projectId, table.createdAt)],
);

export const contentBriefJobs = pgTable(
  "content_brief_jobs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
    status: text("status").$type<"pending" | "done" | "error">().notNull(),
    keyword: text("keyword").notNull(),
    locationCode: integer("location_code").notNull(),
    languageCode: text("language_code").notNull(),
    serpNote: text("serp_note"),
    context: jsonb("context").$type<ContentBriefJobContext>().notNull(),
    briefId: uuid("brief_id").references(() => contentBriefs.id, { onDelete: "set null" }),
    error: text("error"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("content_brief_jobs_project_created").on(table.projectId, table.createdAt)],
);

export const contentDraftScores = pgTable(
  "content_draft_scores",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
    briefId: uuid("brief_id").notNull().references(() => contentBriefs.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    metaDescription: text("meta_description").notNull(),
    draftText: text("draft_text").notNull(),
    draftChars: integer("draft_chars").notNull(),
    draftTruncated: boolean("draft_truncated").notNull(),
    overall: integer("overall").notNull(),
    seoScore: integer("seo_score").notNull(),
    readabilityScore: integer("readability_score").notNull(),
    stuffing: boolean("stuffing").notNull(),
    stuffingTerm: text("stuffing_term"),
    breakdown: jsonb("breakdown").$type<ContentScoreBreakdown>().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("content_draft_scores_brief_created").on(table.briefId, table.createdAt)],
);

export const apiCache = pgTable(
  "api_cache",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    endpoint: text("endpoint").notNull(),
    paramsHash: text("params_hash").notNull(),
    params: jsonb("params").notNull(),
    rawPayload: jsonb("raw_payload").notNull(),
    normalizedRows: jsonb("normalized_rows").notNull(),
    normalizedMeta: jsonb("normalized_meta").notNull(),
    costUsd: numeric("cost_usd", { precision: 12, scale: 6 }).notNull(),
    source: text("source").notNull(),
    fetchedAt: timestamp("fetched_at", { withTimezone: true }).notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  },
  (table) => [
    uniqueIndex("api_cache_project_endpoint_hash").on(table.projectId, table.endpoint, table.paramsHash),
    index("api_cache_project_endpoint_fetched").on(table.projectId, table.endpoint, table.fetchedAt),
  ],
);

export const apiSpend = pgTable(
  "api_spend",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    endpoint: text("endpoint").notNull(),
    cacheHit: boolean("cache_hit").notNull(),
    stale: boolean("stale").notNull().default(false),
    budgetBlocked: boolean("budget_blocked").notNull().default(false),
    costUsd: numeric("cost_usd", { precision: 12, scale: 6 }),
    costState: text("cost_state").notNull().default("measured"),
    estimatedCostUsd: numeric("estimated_cost_usd", { precision: 12, scale: 6 }).notNull(),
    source: text("source").notNull(),
    error: text("error"),
    provider: text("provider"),
    paramsHash: text("params_hash"),
    status: text("status"),
    runId: text("run_id"),
    flag: text("flag"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("api_spend_project_created").on(table.projectId, table.createdAt),
    index("api_spend_project_fingerprint").on(table.projectId, table.paramsHash, table.createdAt),
  ],
);

export const paidCallLocks = pgTable(
  "paid_call_locks",
  {
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    fingerprint: text("fingerprint").notNull(),
    endpoint: text("endpoint").notNull(),
    estimatedCostUsd: numeric("estimated_cost_usd", { precision: 12, scale: 6 }).notNull(),
    runId: text("run_id"),
    acquiredAt: timestamp("acquired_at", { withTimezone: true }).notNull(),
  },
  (table) => [primaryKey({ columns: [table.projectId, table.fingerprint] })],
);

export const auditRuns = pgTable(
  "audit_runs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    status: text("status").notNull(),
    mode: text("mode").notNull(),
    pageCap: integer("page_cap").notNull(),
    pagesCrawled: integer("pages_crawled").notNull().default(0),
    issueCount: integer("issue_count").notNull().default(0),
    error: text("error"),
    coverage: text("coverage").notNull().default("complete"),
    passIndex: integer("pass_index").notNull().default(1),
    continuesFrom: uuid("continues_from"),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    fetchedUrls: jsonb("fetched_urls").$type<string[] | null>(),
  },
  (table) => [index("audit_runs_project_started").on(table.projectId, table.startedAt)],
);

export const auditCheckpoints = pgTable("audit_checkpoints", {
  runId: uuid("run_id")
    .primaryKey()
    .references(() => auditRuns.id, { onDelete: "cascade" }),
  projectId: uuid("project_id")
    .notNull()
    .references(() => projects.id, { onDelete: "cascade" }),
  payload: jsonb("payload").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const auditPageCaptures = pgTable(
  "audit_page_captures",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    runId: uuid("run_id")
      .notNull()
      .references(() => auditRuns.id, { onDelete: "cascade" }),
    documentKey: text("document_key").notNull(),
    source: text("source").notNull(),
    profile: text("profile").notNull().default(""),
    requestedUrl: text("requested_url").notNull(),
    finalUrl: text("final_url").notNull(),
    status: integer("status").notNull(),
    contentType: text("content_type").notNull().default(""),
    body: text("body").notNull().default(""),
    bodyBytes: integer("body_bytes").notNull(),
    storedBytes: integer("stored_bytes").notNull(),
    truncated: boolean("truncated").notNull().default(false),
    sha256: text("sha256").notNull(),
    blockedRequests: jsonb("blocked_requests").$type<Array<{ url: string; reason: string }>>().notNull().default([]),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [uniqueIndex("audit_page_captures_slot").on(table.runId, table.documentKey, table.source, table.profile)],
);

export const aeoAgentRuns = pgTable(
  "aeo_agent_runs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    runId: uuid("run_id")
      .notNull()
      .references(() => auditRuns.id, { onDelete: "cascade" }),
    question: text("question").notNull(),
    outcome: text("outcome").notNull(),
    trace: jsonb("trace").$type<Record<string, unknown>>().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [uniqueIndex("aeo_agent_runs_question").on(table.runId, table.question)],
);

export const auditAiProbes = pgTable(
  "audit_ai_probes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    runId: uuid("run_id")
      .notNull()
      .references(() => auditRuns.id, { onDelete: "cascade" }),
    token: text("token").notNull(),
    outcome: text("outcome").notNull(),
    status: integer("status"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [uniqueIndex("audit_ai_probes_token").on(table.runId, table.token)],
);

export const projectRenderSettings = pgTable("project_render_settings", {
  projectId: uuid("project_id")
    .primaryKey()
    .references(() => projects.id, { onDelete: "cascade" }),
  optIn: boolean("opt_in").notNull().default(false),
  viewport: text("viewport").notNull().default("desktop"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const auditRenderPages = pgTable(
  "audit_render_pages",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    runId: uuid("run_id")
      .notNull()
      .references(() => auditRuns.id, { onDelete: "cascade" }),
    url: text("url").notNull(),
    renderState: text("render_state").notNull(),
    detail: text("detail"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [uniqueIndex("audit_render_pages_run_url").on(table.runId, table.url)],
);

export const aeoSiteRetrievals = pgTable(
  "aeo_site_retrievals",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    runId: uuid("run_id")
      .notNull()
      .references(() => auditRuns.id, { onDelete: "cascade" }),
    promptText: text("prompt_text").notNull(),
    methodId: text("method_id").notNull(),
    state: text("state").notNull(),
    trace: jsonb("trace").$type<Record<string, unknown>>().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("aeo_site_retrievals_project_run").on(table.projectId, table.runId)],
);

export const auditIssues = pgTable(
  "audit_issues",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    runId: uuid("run_id")
      .notNull()
      .references(() => auditRuns.id, { onDelete: "cascade" }),
    url: text("url").notNull(),
    category: text("category").notNull(),
    severity: text("severity").notNull(),
    code: text("code").notNull(),
    message: text("message").notNull(),
    evidence: text("evidence").notNull().default(""),
    priority: integer("priority").notNull(),
    status: text("status").notNull().default("open"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("audit_issues_project_run").on(table.projectId, table.runId),
    index("audit_issues_project_status").on(table.projectId, table.status),
  ],
);

export const cmsFixes = pgTable(
  "cms_fixes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    issueId: uuid("issue_id")
      .notNull()
      .references(() => auditIssues.id, { onDelete: "cascade" }),
    provider: text("provider").notNull(),
    field: text("field").notNull(),
    proposedValue: text("proposed_value").notNull(),
    preview: text("preview").notNull(),
    status: text("status").notNull(),
    connectorMode: text("connector_mode").notNull(),
    published: boolean("published").notNull().default(false),
    wrote: boolean("wrote").notNull().default(false),
    externalId: text("external_id"),
    error: text("error"),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    appliedAt: timestamp("applied_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("cms_fixes_project").on(table.projectId, table.createdAt)],
);

export const asanaExports = pgTable(
  "asana_exports",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    issueId: uuid("issue_id")
      .notNull()
      .references(() => auditIssues.id, { onDelete: "cascade" }),
    mode: text("mode").notNull(),
    taskGid: text("task_gid").notNull(),
    taskUrl: text("task_url"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("asana_exports_project").on(table.projectId, table.createdAt)],
);

export const trackedKeywords = pgTable(
  "tracked_keywords",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    keyword: text("keyword").notNull(),
    locationCode: integer("location_code").notNull(),
    device: text("device").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("tracked_keywords_identity").on(table.projectId, table.keyword, table.locationCode, table.device),
    index("tracked_keywords_project").on(table.projectId),
  ],
);

export const rankChecks = pgTable(
  "rank_checks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    status: text("status").notNull(),
    mode: text("mode").notNull(),
    keywordCount: integer("keyword_count").notNull().default(0),
    costUsd: numeric("cost_usd", { precision: 12, scale: 6 }).notNull().default("0"),
    error: text("error"),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
  },
  (table) => [index("rank_checks_project_started").on(table.projectId, table.startedAt)],
);

export const rankResults = pgTable(
  "rank_results",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    checkId: uuid("check_id")
      .notNull()
      .references(() => rankChecks.id, { onDelete: "cascade" }),
    trackedKeywordId: uuid("tracked_keyword_id").references(() => trackedKeywords.id, { onDelete: "set null" }),
    keyword: text("keyword").notNull(),
    locationCode: integer("location_code").notNull(),
    device: text("device").notNull(),
    domain: text("domain").notNull(),
    role: text("role").notNull(),
    rank: integer("rank"),
    url: text("url"),
    organicCount: integer("organic_count"),
    serpTop: jsonb("serp_top").$type<Array<{ rank: number | null; domain: string | null; url: string | null; fromWeb?: boolean }>>().notNull().default([]),
    aio: boolean("aio").notNull().default(false),
    snippet: boolean("snippet").notNull().default(false),
    localPack: boolean("local_pack").notNull().default(false),
    paa: boolean("paa").notNull().default(false),
    aioCitedUrl: text("aio_cited_url"),
  },
  (table) => [index("rank_results_project_check").on(table.projectId, table.checkId)],
);

export const aeoPrompts = pgTable(
  "aeo_prompts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    text: text("text").notNull(),
    intent: text("intent"),
    active: boolean("active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("aeo_prompts_project_text").on(table.projectId, sql`lower(${table.text})`),
    index("aeo_prompts_project").on(table.projectId, table.createdAt),
  ],
);

export const aeoChecks = pgTable(
  "aeo_checks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    status: text("status").notNull(),
    mode: text("mode").notNull(),
    promptCount: integer("prompt_count").notNull().default(0),
    costUsd: numeric("cost_usd", { precision: 12, scale: 6 }).notNull().default("0"),
    error: text("error"),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
  },
  (table) => [index("aeo_checks_project_started").on(table.projectId, table.startedAt)],
);

export const aeoResults = pgTable(
  "aeo_results",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    checkId: uuid("check_id")
      .notNull()
      .references(() => aeoChecks.id, { onDelete: "cascade" }),
    promptId: uuid("prompt_id").references(() => aeoPrompts.id, { onDelete: "set null" }),
    prompt: text("prompt").notNull(),
    engine: text("engine").notNull(),
    origin: text("origin").notNull(),
    mentioned: boolean("mentioned").notNull(),
    citedUrl: text("cited_url"),
    /** Every source the answer cited, in order. cited_url stays the primary (own domain first). */
    citedUrls: jsonb("cited_urls").$type<string[]>().notNull().default([]),
    rankInAnswer: integer("rank_in_answer"),
    competitorsNamed: jsonb("competitors_named").$type<string[]>().notNull().default([]),
    excerpt: text("excerpt"),
  },
  (table) => [
    uniqueIndex("aeo_results_check_prompt_engine").on(table.checkId, sql`lower(${table.prompt})`, table.engine),
    index("aeo_results_project_check").on(table.projectId, table.checkId),
  ],
);

export const aeoEngineClaims = pgTable(
  "aeo_engine_claims",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    checkId: uuid("check_id").references(() => aeoChecks.id, { onDelete: "cascade" }),
    promptKey: text("prompt_key").notNull(),
    engine: text("engine").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("aeo_engine_claims_project_prompt_engine").on(table.projectId, table.promptKey, table.engine),
    index("aeo_engine_claims_check_id").on(table.checkId),
  ],
);

export const aeoMentionSnapshots = pgTable(
  "aeo_mention_snapshots",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    checkId: uuid("check_id")
      .notNull()
      .references(() => aeoChecks.id, { onDelete: "cascade" }),
    engine: text("engine").notNull(),
    origin: text("origin").notNull(),
    mentionCount: integer("mention_count").notNull(),
    competitors: jsonb("competitors").$type<MentionCompetitor[]>().notNull().default([]),
  },
  (table) => [uniqueIndex("aeo_snapshots_check_engine").on(table.checkId, table.engine)],
);

export const aeoSurfaceRuns = pgTable(
  "aeo_surface_runs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    status: text("status").notNull(),
    mode: text("mode").notNull(),
    target: text("target").notNull().default(""),
    costUsd: numeric("cost_usd", { precision: 12, scale: 6 }),
    costState: text("cost_state").notNull(),
    summary: jsonb("summary").notNull().default({}),
    error: text("error"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("aeo_surface_runs_project_created").on(table.projectId, table.createdAt)],
);

export const alertSettings = pgTable("alert_settings", {
  projectId: uuid("project_id")
    .primaryKey()
    .references(() => projects.id, { onDelete: "cascade" }),
  rankDropPositions: integer("rank_drop_positions").notNull().default(5),
  healthDropPoints: numeric("health_drop_points", { precision: 8, scale: 2 }).notNull().default("5"),
  trafficDropPct: numeric("traffic_drop_pct", { precision: 8, scale: 2 }).notNull().default("20"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const notifications = pgTable(
  "notifications",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    kind: text("kind").$type<"rank_drop" | "health_drop" | "traffic_drop" | "job_failed" | "gsc_sync" | "rank_incomplete" | "spend_waste">().notNull(),
    fingerprint: text("fingerprint").notNull(),
    title: text("title").notNull(),
    body: text("body").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    readAt: timestamp("read_at", { withTimezone: true }),
  },
  (table) => [
    uniqueIndex("notifications_project_fingerprint").on(table.projectId, table.fingerprint),
    index("notifications_project_created").on(table.projectId, table.createdAt),
  ],
);

export const disavowDecisions = pgTable(
  "disavow_decisions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    domainFrom: text("domain_from").notNull(),
    spamScore: integer("spam_score"),
    decision: text("decision").$type<"review" | "disavow" | "keep">().notNull().default("review"),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [uniqueIndex("disavow_decisions_project_domain").on(table.projectId, table.domainFrom)],
);

export const localProfiles = pgTable("local_profiles", {
  projectId: uuid("project_id")
    .primaryKey()
    .references(() => projects.id, { onDelete: "cascade" }),
  kind: text("kind").notNull().default("dealership"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const localLocations = pgTable(
  "local_locations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    label: text("label").notNull(),
    businessName: text("business_name").notNull(),
    keyword: text("keyword").notNull(),
    address: text("address").notNull(),
    phone: text("phone").notNull(),
    latitude: numeric("latitude", { precision: 9, scale: 6 }).notNull(),
    longitude: numeric("longitude", { precision: 9, scale: 6 }).notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("local_locations_project").on(table.projectId)],
);

// Independent of project and content-brief tables so a sibling migration can land in either order.
export const helperTurns = pgTable(
  "helper_turns",
  {
    id: text("id").primaryKey(),
    sessionId: text("session_id").notNull(),
    status: text("status").$type<HelperTurnStatus>().notNull(),
    userMessage: text("user_message").notNull(),
    path: text("path").notNull(),
    projectId: text("project_id"),
    domain: text("domain"),
    proposal: jsonb("proposal").$type<HelperProposal | null>(),
    replyText: text("reply_text"),
    error: text("error"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull(),
  },
  (table) => [index("helper_turns_created_at").on(table.createdAt)],
);

export const monthlyReports = pgTable(
  "monthly_reports",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    period: text("period").notNull(),
    token: text("token").notNull(),
    snapshot: jsonb("snapshot").$type<MonthlyReportSnapshot>().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
  },
  (table) => [uniqueIndex("monthly_reports_project_period").on(table.projectId, table.period), uniqueIndex("monthly_reports_token").on(table.token)],
);

/** Frozen copy of a share link. The live row stays unique on project and period so the previous save path still works. */
export const monthlyReportShares = pgTable(
  "monthly_report_shares",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    period: text("period").notNull(),
    token: text("token").notNull(),
    snapshot: jsonb("snapshot").$type<MonthlyReportSnapshot>().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
  },
  (table) => [uniqueIndex("monthly_report_shares_token").on(table.token)],
);

/** Agency login. Email is stored lowercase. Sessions and magic links store HMAC hashes, never the raw token. */
export const authUsers = pgTable("auth_users", {
  id: uuid("id").primaryKey().defaultRandom(),
  email: text("email").notNull().unique(),
  emailVerifiedAt: timestamp("email_verified_at", { withTimezone: true }),
  passwordHash: text("password_hash"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const authSessions = pgTable(
  "auth_sessions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => authUsers.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull().unique(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("auth_sessions_user").on(table.userId)],
);

export const authEmailTokens = pgTable("auth_email_tokens", {
  id: uuid("id").primaryKey().defaultRandom(),
  email: text("email").notNull(),
  tokenHash: text("token_hash").notNull().unique(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  consumedAt: timestamp("consumed_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const authRateLimits = pgTable("auth_rate_limits", {
  bucket: text("bucket").primaryKey(),
  windowStart: timestamp("window_start", { withTimezone: true }).notNull(),
  attempts: integer("attempts").notNull(),
});

/** Progressive lockout for password sign-in. One row per email mailbox or IP bucket. */
export const authLoginLockouts = pgTable("auth_login_lockouts", {
  bucket: text("bucket").primaryKey(),
  failures: integer("failures").notNull(),
  lockedUntil: timestamp("locked_until", { withTimezone: true }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull(),
});
