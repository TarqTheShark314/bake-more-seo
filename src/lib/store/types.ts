import type { AgentTrace } from "@/lib/audits/agent";
import type { RetrievalObservation, RetrievalPromptState, RetrievalStep } from "@/lib/aeo/site-retrieval";
import type { RenderState } from "@/lib/audits/types";
import type { AuditClaimInput, AuditClaimResult } from "@/lib/audits/claim";
import type { CrawlCheckpoint } from "@/lib/audits/checkpoint";
import type { EndpointId, SpendEndpoint } from "@/lib/cache/ttl";

export type SpendStatus = "ok" | "aborted-after-send" | "failed" | "cached-hit";
export type SpendFlag = "duplicate" | "aborted-after-send" | "retry-rebuy" | "intentional";
import type { SpendSummary } from "@/lib/cost/money";
import type { ResultMeta } from "@/lib/dataforseo/types";
import type {
  AsanaExportRecord,
  AuditCoverage,
  AuditIssue,
  AuditIssueStatus,
  AuditMode,
  AuditRun,
  AuditRunDraft,
  CmsFix,
  CmsFixStatus,
  StoredAuditIssue,
} from "@/lib/audits/types";
import type { AeoResultLike, MentionSnapshotLike } from "@/lib/aeo/types";
import type { ContentBrief, ContentBriefJob, ContentBriefJobContext, ContentDraftScore } from "@/lib/content/types";
import type { MonthlyReportSnapshot } from "@/lib/reports/monthly";
import type { RankDevice, RankResultLike } from "@/lib/ranks/types";

export type Project = {
  id: string;
  name: string;
  primaryDomain: string;
  competitorDomains: string[];
  monthlyApiBudgetUsd: number | null;
  crawlPageCap: number;
  cmsProvider: "wordpress" | "shopify" | "webflow" | null;
  locationCode: number;
  languageCode: string;
  devices: RankDevice[];
  rankCompetitorDomains: string[];
  systemKey: string | null;
  gscProperty: string | null;
  seedKeywords: string[];
  businessSummary: string | null;
  hasPhysicalLocation: boolean;
  physicalAddress: string | null;
  physicalCity: string | null;
  /** Saved phrases for this client's brand. Empty means derive from the name and domain. */
  brandTerms?: string[];
  /** Saved competitor brand phrases. Empty means derive from competitor domains. */
  competitorBrandTerms?: string[];
  createdAt: Date;
  updatedAt: Date;
};

export type ProjectDraft = {
  name: string;
  primaryDomain: string;
  competitorDomains: string[];
  monthlyApiBudgetUsd: number | null;
  crawlPageCap?: number;
  cmsProvider?: "wordpress" | "shopify" | "webflow" | null;
  locationCode?: number;
  languageCode?: string;
  devices?: RankDevice[];
  rankCompetitorDomains?: string[];
  gscProperty?: string | null;
  seedKeywords?: string[];
  businessSummary?: string | null;
  hasPhysicalLocation?: boolean;
  physicalAddress?: string | null;
  physicalCity?: string | null;
  brandTerms?: string[];
  competitorBrandTerms?: string[];
};

export type CacheEntry = {
  id: string;
  projectId: string;
  endpoint: EndpointId;
  paramsHash: string;
  params: unknown;
  rawPayload: unknown;
  rows: unknown[];
  meta: ResultMeta;
  costUsd: number;
  source: "live" | "mock";
  fetchedAt: Date;
  expiresAt: Date;
};

export type SpendEntry = {
  id: string;
  projectId: string;
  endpoint: SpendEndpoint;
  cacheHit: boolean;
  stale: boolean;
  budgetBlocked: boolean;
  costUsd: number | null;
  estimatedCostUsd: number;
  /** Unknown means the provider omitted a dollar amount. costUsd is null. */
  costState?: "measured" | "unknown" | "reserved";
  source: "live" | "mock" | "cache";
  error: string | null;
  provider?: string | null;
  paramsHash?: string | null;
  status?: SpendStatus | null;
  runId?: string | null;
  flag?: SpendFlag | null;
  createdAt: Date;
};

export type SpendDraft = Omit<SpendEntry, "id"> & {
  /** Used to flag a second live bill. Not stored. */
  freshnessMs?: number;
  /** Explicit user Refresh. The row is not waste. Not stored except as flag "intentional". */
  intentional?: boolean;
};

export type PaidLockClaim = {
  projectId: string;
  fingerprint: string;
  endpoint: SpendEndpoint;
  estimatedCostUsd: number;
  runId: string | null;
  now: Date;
};

export interface ProjectStore {
  list(): Promise<Project[]>;
  get(id: string): Promise<Project | null>;
  create(draft: ProjectDraft): Promise<Project>;
  update(id: string, draft: ProjectDraft): Promise<Project | null>;
  delete(id: string): Promise<boolean>;
  getBySystemKey(systemKey: string): Promise<Project | null>;
  getByGscProperty(gscProperty: string): Promise<Project | null>;
  insertSystemProject(draft: SystemProjectDraft): Promise<Project>;
}

export interface CacheStore {
  get(projectId: string, endpoint: EndpointId, paramsHash: string): Promise<CacheEntry | null>;
  latest(projectId: string, endpoint: EndpointId): Promise<CacheEntry | null>;
  /** Normalized rows only, newest first. The raw vendor payload is not loaded; use get() for that. */
  list(projectId: string, endpoint: EndpointId, limit: number): Promise<CacheEntry[]>;
  /** Normalized rows only. The raw vendor payload is not loaded. */
  listForProjects(projectIds: readonly string[], endpoints: readonly EndpointId[]): Promise<CacheEntry[]>;
  /** Newest normalized rows for one endpoint and target, across projects. */
  listByTarget(endpoint: EndpointId, target: string, limit: number): Promise<CacheEntry[]>;
  upsert(entry: Omit<CacheEntry, "id"> & { id?: string }): Promise<CacheEntry>;
}

export type SpendReservation =
  | { ok: true; id: string }
  | { ok: false; reason: string };

export interface SpendStore {
  record(entry: SpendDraft): Promise<SpendEntry>;
  /** Insert the estimate only when the month still has room. Counts toward monthSpend until settled or released. */
  reserve(input: { entry: SpendDraft; monthlyBudgetUsd: number | null; monthStart: Date }): Promise<SpendReservation>;
  settle(
    id: string,
    patch: {
      costUsd: number | null;
      costState: "measured" | "unknown";
      error: string | null;
      paramsHash?: string | null;
      status?: SpendStatus | null;
      provider?: string | null;
      runId?: string | null;
      freshnessMs?: number;
      intentional?: boolean;
      /** Shrinks a batch hold to the calls whose own rows were not written. */
      estimatedCostUsd?: number;
    },
  ): Promise<void>;
  /** Moves a still-reserved hold forward so a long run does not age out of the in-flight window. */
  touchReservation(id: string, at: Date): Promise<void>;
  release(id: string): Promise<void>;
  list(projectId: string, limit: number): Promise<SpendEntry[]>;
  /** Every live fingerprint sent or settled since `since`. Not capped. */
  billedFingerprints(projectId: string, since: Date): Promise<string[]>;
  monthSpend(projectId: string, monthStart: Date, source: "live" | "mock"): Promise<number>;
  summarizeByProject(monthStart: Date): Promise<Map<string, SpendSummary>>;
  latestCreatedAtByProject(): Promise<Map<string, Date>>;
  monthBudgetStops(monthStart: Date, projectIds?: readonly string[]): Promise<number>;
  findBilled(projectId: string, fingerprint: string, since: Date, options?: { includeReserved?: boolean }): Promise<SpendEntry | null>;
  claimLock(claim: PaidLockClaim): Promise<{ ok: true; acquiredAt: Date } | { ok: false }>;
  releaseLock(projectId: string, fingerprint: string, acquiredAt: Date): Promise<void>;
  /**
   * Drops a lock older than the in-flight window.
   * A reserved spend row for that fingerprint is settled as aborted-after-send.
   * A lock with no spend row becomes one unconfirmed aborted-after-send row, so a send that
   * left before the ledger write is not bought again.
   */
  expireStaleLock(claim: PaidLockClaim): Promise<void>;
  wasteForProject(projectId: string, monthStart: Date): Promise<number>;
  wasteByProject(monthStart: Date): Promise<Map<string, number>>;
  /** Eastern-month totals from the whole ledger, not a truncated list. */
  monthTotals(projectId: string, monthStart: Date): Promise<{ liveUsd: number; unconfirmedUsd: number; reservedUsd: number; wastedUsd: number; cacheHits: number; providers: Array<{ provider: string; liveUsd: number }> }>;
}

export type AuditIssueInsert = AuditIssue & { runId: string };

export type CmsFixDraft = Omit<CmsFix, "id" | "createdAt">;

export type CmsFixPatch = Partial<
  Pick<CmsFix, "status" | "preview" | "connectorMode" | "published" | "wrote" | "externalId" | "error" | "approvedAt" | "appliedAt">
>;

export type AuditRunPatch = {
  status: Extract<AuditRun["status"], "completed" | "failed">;
  pagesCrawled: number;
  issueCount: number;
  error: string | null;
  finishedAt: Date;
  coverage?: AuditCoverage;
  /** Omit to leave the stored set alone. Null means the run has no fetched-page record. */
  fetchedUrls?: string[] | null;
};

export type RenderViewport = "desktop" | "mobile" | "both";

export type RenderSettings = {
  optIn: boolean;
  viewport: RenderViewport;
  /** False when migration 0028 is not applied. Defaults are still safe to use. */
  stored: boolean;
};

export type RenderPageRow = {
  url: string;
  renderState: RenderState;
  detail: string | null;
};

export type SiteRetrievalRow = {
  id: string;
  projectId: string;
  runId: string;
  promptText: string;
  methodId: string;
  state: RetrievalPromptState;
  trace: { steps: RetrievalStep[]; note: string | null };
  createdAt: Date;
};

export type PageCapture = {
  id: string;
  projectId: string;
  runId: string;
  documentKey: string;
  source: "raw" | "rendered";
  profile: string;
  requestedUrl: string;
  finalUrl: string;
  status: number;
  contentType: string;
  body: string;
  bodyBytes: number;
  storedBytes: number;
  truncated: boolean;
  sha256: string;
  blockedRequests: Array<{ url: string; reason: string }>;
  createdAt: Date;
};

export type PageCaptureDraft = Omit<PageCapture, "id" | "projectId" | "runId" | "createdAt">;

export interface AuditStore {
  createRun(draft: AuditRunDraft): Promise<AuditRun>;
  /**
   * Atomically busy-out, resume an expired chunk, or insert the next run.
   * Two callers cannot both receive a ready claim for the same project.
   */
  claimAuditRun(input: AuditClaimInput): Promise<AuditClaimResult>;
  finishRun(projectId: string, runId: string, patch: AuditRunPatch): Promise<AuditRun | null>;
  latestRun(projectId: string): Promise<AuditRun | null>;
  latestCompleted(projectId: string): Promise<AuditRun | null>;
  /** Newest first. No crawled URL list (fetchedUrls); call getRun for one run that needs it. */
  listRuns(projectId: string, limit: number): Promise<Array<Omit<AuditRun, "fetchedUrls">>>;
  getRun(projectId: string, runId: string): Promise<AuditRun | null>;
  insertIssues(projectId: string, issues: AuditIssueInsert[]): Promise<StoredAuditIssue[]>;
  listIssues(projectId: string, runId: string): Promise<StoredAuditIssue[]>;
  completedRunsForProjects(projectIds: readonly string[]): Promise<AuditRunHead[]>;
  issueFlagsForRuns(runIds: readonly string[]): Promise<AuditIssueFlag[]>;
  getIssue(projectId: string, issueId: string): Promise<StoredAuditIssue | null>;
  setIssueStatus(projectId: string, issueId: string, status: AuditIssueStatus, updatedAt: Date): Promise<StoredAuditIssue | null>;
  createFix(draft: CmsFixDraft): Promise<CmsFix>;
  listFixes(projectId: string): Promise<CmsFix[]>;
  getFix(projectId: string, fixId: string): Promise<CmsFix | null>;
  updateFix(projectId: string, fixId: string, patch: CmsFixPatch): Promise<CmsFix | null>;
  recordExport(draft: Omit<AsanaExportRecord, "id">): Promise<AsanaExportRecord>;
  listExports(projectId: string): Promise<AsanaExportRecord[]>;
  saveCaptures(projectId: string, runId: string, rows: PageCaptureDraft[]): Promise<PageCapture[]>;
  listCaptures(projectId: string, runId: string): Promise<PageCapture[]>;
  saveAgentTraces(projectId: string, runId: string, traces: AgentTrace[]): Promise<void>;
  listAgentTraces(projectId: string, runId: string): Promise<AgentTrace[]>;
  saveProbes(projectId: string, runId: string, probes: Array<{ token: string; outcome: string; status: number | null }>): Promise<void>;
  listProbes(projectId: string, runId: string): Promise<Array<{ token: string; outcome: string; status: number | null }>>;
  getRenderSettings(projectId: string): Promise<RenderSettings>;
  saveRenderSettings(projectId: string, settings: { optIn: boolean; viewport: RenderViewport }): Promise<{ ok: true } | { ok: false; error: string }>;
  saveRenderPages(projectId: string, runId: string, rows: RenderPageRow[]): Promise<void>;
  listRenderPages(projectId: string, runId: string): Promise<{ available: boolean; rows: RenderPageRow[] }>;
  saveSiteRetrievals(projectId: string, runId: string, observation: RetrievalObservation): Promise<void>;
  listSiteRetrievals(projectId: string, runId: string): Promise<{ available: boolean; rows: SiteRetrievalRow[] }>;
  saveCheckpoint(projectId: string, runId: string, checkpoint: CrawlCheckpoint): Promise<void>;
  getCheckpoint(projectId: string, runId: string): Promise<CrawlCheckpoint | null>;
  deleteCheckpoint(projectId: string, runId: string): Promise<void>;
  /** Drops every saved queue for the project. Used when coverage is complete. */
  deleteProjectCheckpoints(projectId: string): Promise<void>;
}

export type TrackedKeyword = {
  id: string;
  projectId: string;
  keyword: string;
  locationCode: number;
  device: RankDevice;
  createdAt: Date;
};

export type TrackedKeywordDraft = Omit<TrackedKeyword, "id" | "createdAt">;

export type RankCheck = {
  id: string;
  projectId: string;
  status: "running" | "completed" | "failed";
  mode: "mock" | "live";
  keywordCount: number;
  costUsd: number;
  error: string | null;
  startedAt: Date;
  finishedAt: Date | null;
};

export type RankCheckDraft = {
  projectId: string;
  mode: "mock" | "live";
  startedAt: Date;
};

export type RankCheckPatch = {
  status: "completed" | "failed";
  keywordCount: number;
  costUsd: number;
  error: string | null;
  finishedAt: Date;
};

export type RankResult = RankResultLike & {
  id: string;
  projectId: string;
  checkId: string;
  trackedKeywordId: string | null;
};

export type RankResultDraft = Omit<RankResult, "id">;

export type AuditRunHead = {
  id: string;
  projectId: string;
  status: AuditRun["status"];
  pagesCrawled: number;
  pageCap: number;
  coverage: string;
  startedAt: Date;
};

export type AuditIssueFlag = {
  projectId: string;
  runId: string;
  code: string;
  severity: "high" | "medium" | "low";
  status: string;
};

export interface RankStore {
  listKeywords(projectId: string): Promise<TrackedKeyword[]>;
  replaceKeywords(projectId: string, rows: TrackedKeywordDraft[]): Promise<TrackedKeyword[]>;
  createCheck(draft: RankCheckDraft): Promise<RankCheck>;
  /**
   * Claim a same-week resume so a second run does not buy those keywords while this one is in flight.
   * Does not change started_at. A running check is claimed only when that start is older than guardMs.
   */
  markRunning(projectId: string, checkId: string, now: Date, guardMs?: number): Promise<RankCheck | null>;
  finishCheck(projectId: string, checkId: string, patch: RankCheckPatch): Promise<RankCheck | null>;
  /**
   * Atomically mark this week's HTTP 402 checks that stored no rows.
   * A second caller updates nothing. This is the one-shot claim.
   */
  claim402Retry(projectId: string, weekStart: Date, weekEnd: Date, mark: string): Promise<RankCheck[]>;
  latestCompleted(projectId: string): Promise<RankCheck | null>;
  previousCompleted(projectId: string, before: Date): Promise<RankCheck | null>;
  listChecks(projectId: string, limit: number): Promise<RankCheck[]>;
  insertResults(projectId: string, rows: RankResultDraft[]): Promise<RankResult[]>;
  listResults(projectId: string, checkId: string): Promise<RankResult[]>;
  completedChecksForProjects(projectIds: readonly string[]): Promise<RankCheck[]>;
  resultsForChecks(checkIds: readonly string[]): Promise<RankResult[]>;
}

export type AeoIntent = "informational" | "commercial" | "transactional" | "navigational";
export type AeoPromptDraft = { text: string; intent: AeoIntent | null; active: boolean };
export type AeoPrompt = AeoPromptDraft & { id: string; projectId: string; createdAt: Date };

export type AeoCheck = {
  id: string;
  projectId: string;
  status: "running" | "completed" | "failed";
  mode: "mock" | "live";
  promptCount: number;
  costUsd: number;
  error: string | null;
  startedAt: Date;
  finishedAt: Date | null;
};
export type AeoCheckDraft = { projectId: string; mode: "mock" | "live"; startedAt: Date };
export type AeoCheckPatch = {
  status: "completed" | "failed";
  promptCount: number;
  costUsd: number;
  error: string | null;
  finishedAt: Date;
};
export type AeoResult = AeoResultLike & { id: string; projectId: string; checkId: string; promptId: string | null };
export type AeoResultDraft = Omit<AeoResult, "id">;
export type AeoMentionSnapshot = MentionSnapshotLike & { id: string; projectId: string; checkId: string };
export type AeoMentionSnapshotDraft = Omit<AeoMentionSnapshot, "id">;

export interface AeoStore {
  listPrompts(projectId: string): Promise<AeoPrompt[]>;
  replacePrompts(projectId: string, rows: AeoPromptDraft[]): Promise<AeoPrompt[]>;
  createCheck(draft: AeoCheckDraft): Promise<AeoCheck>;
  finishCheck(projectId: string, checkId: string, patch: AeoCheckPatch): Promise<AeoCheck | null>;
  latestCompleted(projectId: string): Promise<AeoCheck | null>;
  previousCompleted(projectId: string, before: Date): Promise<AeoCheck | null>;
  listChecks(projectId: string, limit: number): Promise<AeoCheck[]>;
  insertResults(projectId: string, rows: AeoResultDraft[]): Promise<AeoResult[]>;
  /** One open purchase per project, prompt, and engine. The loser does not call the provider. A null check id is a surface or research claim kept for the month. */
  claimEngine(projectId: string, checkId: string | null, promptKey: string, engine: string): Promise<"claimed" | "owned" | "blocked">;
  releaseClaims(checkId: string): Promise<void>;
  /** Drop engine claims left by a crashed run. Surface claims (no check id) stay until the month boundary. */
  releaseStaleClaims(projectId: string, before: Date): Promise<void>;
  /** Drop surface and research claims from before this UTC month so the next month can buy. */
  releaseSurfaceClaimsBefore(projectId: string, before: Date): Promise<void>;
  listResults(projectId: string, checkId: string): Promise<AeoResult[]>;
  insertSnapshots(projectId: string, rows: AeoMentionSnapshotDraft[]): Promise<AeoMentionSnapshot[]>;
  updateSnapshots(projectId: string, checkId: string, rows: AeoMentionSnapshotDraft[]): Promise<void>;
  listSnapshots(projectId: string, checkId: string): Promise<AeoMentionSnapshot[]>;
  completedChecksForProjects(projectIds: readonly string[]): Promise<AeoCheck[]>;
  resultsForChecks(checkIds: readonly string[]): Promise<AeoResult[]>;
  snapshotsForChecks(checkIds: readonly string[]): Promise<AeoMentionSnapshot[]>;
  insertSurfaceRuns(projectId: string, rows: AeoSurfaceRunDraft[]): Promise<AeoSurfaceRun[]>;
  listSurfaceRuns(projectId: string, limit: number): Promise<AeoSurfaceRun[]>;
  /** Every saved row of these kinds since monthStart. Not capped at the newest page. */
  listSurfaceRunsSince(projectId: string, since: Date, kinds: readonly AeoSurfaceKind[]): Promise<AeoSurfaceRun[]>;
}

export type AeoSurfaceKind = "ai_mode" | "keyword_volume" | "visibility" | "mention_index" | "prompt_research";
export type AeoSurfaceStatus = "off" | "ok" | "error" | "partial" | "unsupported" | "blocked";
export type AeoSurfaceCostState = "known" | "unknown" | "none" | "reserved";
export type AeoSurfaceRun = {
  id: string;
  projectId: string;
  kind: AeoSurfaceKind;
  status: AeoSurfaceStatus;
  mode: "mock" | "live" | "off";
  target: string;
  costUsd: number | null;
  costState: AeoSurfaceCostState;
  summary: unknown;
  error: string | null;
  createdAt: Date;
};
export type AeoSurfaceRunDraft = Omit<AeoSurfaceRun, "id">;

export type SystemProjectDraft = {
  systemKey: "prospects";
  name: string;
  primaryDomain: string;
  competitorDomains: string[];
  monthlyApiBudgetUsd: number;
  crawlPageCap: number;
  gscProperty: null;
};

export type GscRowSource = "demo" | "live" | "manual";
export type GscSyncStatus = "ok" | "empty" | "error" | "loading";

export type GscSnapshotRow = {
  id: string;
  projectId: string;
  period: string;
  query: string;
  page: string | null;
  clicks: number;
  impressions: number;
  ctr: number;
  position: number;
  source: GscRowSource;
};

export type GscSnapshotDraft = Omit<GscSnapshotRow, "id" | "projectId" | "period" | "source"> & {
  source?: GscRowSource;
};

/** refreshToken is AES-256-GCM ciphertext. Callers must not log it or decrypt it into logs. */
export type GscConnection = {
  projectId: string;
  refreshToken: string;
  updatedAt: Date;
  lastSyncAt: Date | null;
  lastSyncStatus: GscSyncStatus | null;
  lastSyncError: string | null;
};

export interface GscStore {
  upsertRows(projectId: string, period: string, rows: GscSnapshotDraft[]): Promise<number>;
  replaceRows(projectId: string, batches: Array<{ period: string; rows: GscSnapshotDraft[] }>): Promise<number>;
  deleteRows(projectId: string, ids?: readonly string[]): Promise<number>;
  listPeriod(projectId: string, period: string): Promise<GscSnapshotRow[]>;
  listProject(projectId: string): Promise<GscSnapshotRow[]>;
  latestPeriod(projectId: string): Promise<string | null>;
  countRows(projectId: string): Promise<number>;
  saveConnection(projectId: string, refreshToken: string, now: Date): Promise<void>;
  getConnection(projectId: string): Promise<GscConnection | null>;
  listConnections(): Promise<GscConnection[]>;
  /** `at` null keeps the stored last successful sync time. */
  saveSync(projectId: string, status: GscSyncStatus, error: string | null, at: Date | null): Promise<void>;
}

export type KeywordGapRun = {
  id: string;
  projectId: string;
  competitors: string[];
  locationCode: number;
  languageCode: string;
  limit: number;
  createdAt: Date;
};

export type KeywordGapItemRow = {
  id: string;
  runId: string;
  projectId: string;
  list: "missing" | "weak";
  keyword: string;
  searchVolume: number | null;
  keywordDifficulty: number | null;
  intent: string | null;
  ourPosition: number | null;
  bestCompetitor: string;
  bestCompetitorPosition: number | null;
  competitors: Array<{ domain: string; position: number | null; url: string | null }>;
  score: number | null;
};

export type KeywordGapItemDraft = Omit<KeywordGapItemRow, "id" | "runId" | "projectId">;

export interface KeywordGapStore {
  insertRun(input: {
    projectId: string;
    competitors: string[];
    locationCode: number;
    languageCode: string;
    limit: number;
    createdAt: Date;
    items: KeywordGapItemDraft[];
  }): Promise<KeywordGapRun & { items: KeywordGapItemRow[] }>;
  latestRun(projectId: string): Promise<(KeywordGapRun & { items: KeywordGapItemRow[] }) | null>;
  listRuns(projectId: string, limit: number): Promise<Array<KeywordGapRun & { items: KeywordGapItemRow[] }>>;
  getRun(projectId: string, runId: string): Promise<(KeywordGapRun & { items: KeywordGapItemRow[] }) | null>;
}

export type ContentBriefDraft = Omit<ContentBrief, "id">;
export type ContentScoreDraft = Omit<ContentDraftScore, "id" | "draftText" | "draftChars" | "draftTruncated"> & { body: string };
export type ContentBriefJobDraft = Omit<ContentBriefJob, "id">;

export type MonthlyReportRecord = {
  id: string;
  projectId: string;
  period: string;
  token: string;
  snapshot: MonthlyReportSnapshot;
  createdAt: Date;
  updatedAt: Date;
  revokedAt: Date | null;
  expiresAt: Date | null;
};

export interface MonthlyReportStore {
  upsert(input: { projectId: string; period: string; snapshot: MonthlyReportSnapshot; now: Date; expiresAt?: Date | null }): Promise<MonthlyReportRecord>;
  getByProjectPeriod(projectId: string, period: string): Promise<MonthlyReportRecord | null>;
  getByToken(token: string, now?: Date): Promise<MonthlyReportRecord | null>;
  revoke(projectId: string, period: string, now: Date): Promise<MonthlyReportRecord | null>;
}

export interface ContentStore {
  insertBrief(input: ContentBriefDraft): Promise<ContentBrief>;
  listBriefs(projectId: string, limit: number): Promise<ContentBrief[]>;
  getBrief(projectId: string, briefId: string): Promise<ContentBrief | null>;
  /** Newest saved brief for this project, keyword, and market. Does not call a vendor. */
  latestBriefForKeyword(projectId: string, keyword: string, locationCode: number, languageCode: string): Promise<ContentBrief | null>;
  insertScore(input: ContentScoreDraft): Promise<ContentDraftScore>;
  listScores(projectId: string, briefId: string, limit: number): Promise<ContentDraftScore[]>;
  insertBriefJob(input: ContentBriefJobDraft): Promise<ContentBriefJob>;
  getBriefJob(id: string): Promise<ContentBriefJob | null>;
  saveBriefJob(job: ContentBriefJob): Promise<ContentBriefJob>;
}

export type { ContentBriefJobContext };

export type AlertKind = "rank_drop" | "health_drop" | "traffic_drop" | "job_failed" | "gsc_sync" | "rank_incomplete" | "spend_waste";

export type AlertSettings = {
  projectId: string;
  rankDropPositions: number;
  healthDropPoints: number;
  trafficDropPct: number;
  updatedAt: Date;
};

export type Notification = {
  id: string;
  projectId: string;
  kind: AlertKind;
  fingerprint: string;
  title: string;
  body: string;
  createdAt: Date;
  readAt: Date | null;
};

export type NotificationDraft = Omit<Notification, "id" | "createdAt" | "readAt"> & { createdAt?: Date };

export interface AlertStore {
  getSettings(projectId: string): Promise<AlertSettings>;
  saveSettings(settings: Omit<AlertSettings, "updatedAt"> & { updatedAt?: Date }): Promise<AlertSettings>;
  listNotifications(projectIds: readonly string[], limit: number): Promise<Notification[]>;
  listByFingerprints(projectId: string, fingerprints: readonly string[]): Promise<Notification[]>;
  findByFingerprint(projectId: string, fingerprint: string): Promise<Notification | null>;
  insertNotification(draft: NotificationDraft): Promise<Notification | null>;
  updateByFingerprint(projectId: string, fingerprint: string, patch: { title: string; body: string; createdAt: Date; readAt: Date | null }): Promise<Notification | null>;
  deleteByFingerprint(projectId: string, fingerprint: string): Promise<boolean>;
  deleteByFingerprintPrefix(projectId: string, prefix: string): Promise<number>;
  markRead(projectId: string, id: string, readAt: Date): Promise<Notification | null>;
}

export type DisavowDecisionName = "review" | "disavow" | "keep";

export type DisavowDecision = {
  id: string;
  projectId: string;
  domainFrom: string;
  spamScore: number | null;
  decision: DisavowDecisionName;
  updatedAt: Date;
};

export interface DisavowStore {
  list(projectId: string): Promise<DisavowDecision[]>;
  save(input: { projectId: string; domainFrom: string; spamScore: number | null; decision: DisavowDecisionName; updatedAt?: Date }): Promise<DisavowDecision>;
}

export type LocalLocation = {
  id: string;
  projectId: string;
  label: string;
  businessName: string;
  keyword: string;
  address: string;
  phone: string;
  latitude: number;
  longitude: number;
  updatedAt: Date;
};

export type LocalLocationDraft = Omit<LocalLocation, "id" | "updatedAt"> & { id?: string; updatedAt?: Date };

export interface LocalStore {
  isDealership(projectId: string): Promise<boolean>;
  listDealershipIds(): Promise<string[]>;
  markDealership(projectId: string, now?: Date): Promise<void>;
  listLocations(projectId: string): Promise<LocalLocation[]>;
  saveLocation(input: LocalLocationDraft): Promise<LocalLocation>;
  getLocation(projectId: string, id: string): Promise<LocalLocation | null>;
  deleteLocation(projectId: string, id: string): Promise<boolean>;
}

export type Stores = {
  projects: ProjectStore;
  cache: CacheStore;
  spend: SpendStore;
  audits: AuditStore;
  ranks: RankStore;
  aeo: AeoStore;
  gsc: GscStore;
  keywordGaps: KeywordGapStore;
  content: ContentStore;
  monthlyReports: MonthlyReportStore;
  alerts: AlertStore;
  disavow: DisavowStore;
  local: LocalStore;
};

export type { AuditMode, CmsFixStatus };
