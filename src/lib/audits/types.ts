/**
 * Owned site-audit issue.
 *
 * Phase A introduced the identity of an issue (project, URL, category,
 * severity, rule code, message). Phase B extends that same type with the
 * evidence, priority, and workflow status the dashboard and exporters need.
 * Do not add backlink storage or a SERP rank-tracking farm in this module.
 */
export type AuditCategory = "technical" | "on_page" | "aeo";
export type AuditSeverity = "high" | "medium" | "low";
export type AuditIssueStatus = "open" | "resolved" | "ignored";
export type AuditRunStatus = "running" | "completed" | "failed";
export type AuditCoverage = "complete" | "partial";
export type RenderState = "raw" | "rendered" | "render_failed" | "not_needed";
export type AuditMode = "mock" | "live";
export type CmsProvider = "wordpress" | "shopify" | "webflow";
export type CmsFixField = "title" | "meta_description";
export type CmsFixStatus = "draft" | "approved" | "applied" | "failed";

export type AuditIssue = {
  projectId: string;
  url: string;
  category: AuditCategory;
  severity: AuditSeverity;
  code: string;
  message: string;
  evidence: string;
  priority: number;
  status: AuditIssueStatus;
};

export type StoredAuditIssue = AuditIssue & {
  id: string;
  runId: string;
  createdAt: Date;
  updatedAt: Date;
};

export type AuditFinding = Omit<AuditIssue, "projectId" | "priority" | "status">;

export type AuditRun = {
  id: string;
  projectId: string;
  status: AuditRunStatus;
  mode: AuditMode;
  pageCap: number;
  pagesCrawled: number;
  issueCount: number;
  /** Complete when the queue is exhausted or the page cap is met. Partial when the time budget stopped the pass. */
  coverage: AuditCoverage;
  /** 1-based pass number inside one crawl. A continuation increments this. */
  passIndex: number;
  /** Previous partial run this pass resumed, when this run is a continuation. */
  continuesFrom: string | null;
  error: string | null;
  startedAt: Date;
  finishedAt: Date | null;
  /**
   * URLs this run fetched and could score.
   * Null on rows saved before the column existed. Those rows cannot prove a page was fetched.
   */
  fetchedUrls: string[] | null;
};

export type AuditRunDraft = {
  projectId: string;
  mode: AuditMode;
  pageCap: number;
  startedAt: Date;
  passIndex?: number;
  continuesFrom?: string | null;
};

export type CmsFix = {
  id: string;
  projectId: string;
  issueId: string;
  provider: CmsProvider;
  field: CmsFixField;
  proposedValue: string;
  preview: string;
  status: CmsFixStatus;
  connectorMode: "mock" | "live";
  published: boolean;
  wrote: boolean;
  externalId: string | null;
  error: string | null;
  approvedAt: Date | null;
  appliedAt: Date | null;
  createdAt: Date;
};

export type AsanaExportRecord = {
  id: string;
  projectId: string;
  issueId: string;
  mode: "live" | "stub";
  taskGid: string;
  taskUrl: string | null;
  createdAt: Date;
};

export type CrawlHit = {
  requestedUrl: string;
  finalUrl: string;
  status: number;
  redirectChain: string[];
  /** HTTP status of each hop in redirectChain (301, 302, …). */
  redirectStatuses: number[];
  headers: Record<string, string>;
  body: string;
  contentType: string;
  offHost: boolean;
  jsRendered: boolean;
  jsRenderFailed: boolean;
  /** raw: HTTP HTML kept, browser not used. rendered: checks use rendered HTML. render_failed: the browser failed. not_needed: the page did not need a browser. */
  renderState?: RenderState;
  renderReason?: string | null;
  fromSitemap: boolean;
  fetchFailed: boolean;
  error: string | null;
  /**
   * True when HTTP 429 or 503 survived the retry budget.
   * Scored as fetch_rate_limited, not as a broken page.
   */
  rateLimited?: boolean;
  /** HTTP body kept when a render replaces `body`. Checkpoint storage drops it. */
  rawBody?: string;
  renderProfile?: "desktop" | "mobile" | "";
  renderedPages?: Array<{ profile: "desktop" | "mobile"; html: string }>;
};

export type ParsedPage = {
  requestedUrl: string;
  finalUrl: string;
  status: number;
  redirectChain: string[];
  contentType: string;
  offHost: boolean;
  jsRendered: boolean;
  jsRenderFailed: boolean;
  fromSitemap: boolean;
  fetchFailed: boolean;
  error: string | null;
  https: boolean;
  html: boolean;
  title: string | null;
  metaDescription: string | null;
  canonical: string | null;
  /** href of rel=prev, when the page declares one. */
  relPrev?: string | null;
  /** href of rel=next, when the page declares one. */
  relNext?: string | null;
  noindex: boolean;
  h1: string[];
  h2: string[];
  wordCount: number;
  leadWords: number;
  imagesMissingAlt: number;
  orderedSteps: number;
  internalLinks: string[];
  /** Off-site http(s) links, assets excluded. Older checkpoints may omit this. */
  externalLinks?: string[];
  /** Absolute http:// URLs linked from the page. */
  httpLinks: string[];
  /** Visible text characters used for the text-to-HTML ratio. */
  textCharacters: number;
  /** Raw response body length. */
  htmlCharacters: number;
  /** True when the response sent Strict-Transport-Security. */
  hsts: boolean;
  /** Present when this pass read response headers. Undefined on older checkpoints. */
  lastModified?: string | null;
  hasMain?: boolean;
  hasArticle?: boolean;
  genericAnchors?: string[];
  jsonLd: Array<{ error: string | null; parsed: unknown }>;
};

/** Rules an operator can draft a title or meta description for. */
export const FIXABLE_FIELDS: Record<string, CmsFixField> = {
  missing_title: "title",
  title_too_short: "title",
  title_too_long: "title",
  duplicate_title: "title",
  missing_meta_description: "meta_description",
  meta_description_length: "meta_description",
  duplicate_meta_description: "meta_description",
};

export function fixableField(code: string): CmsFixField | null {
  return FIXABLE_FIELDS[code] ?? null;
}

export class AuditError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AuditError";
  }
}
