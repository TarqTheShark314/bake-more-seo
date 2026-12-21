import { after } from "next/server";
import { AEO_ENGINES } from "@/lib/aeo/types";
import { runProjectAeoCheck } from "@/lib/aeo/run";
import { AUDIT_FUNCTION_MAX_DURATION_SECONDS } from "@/lib/audits/constants";
import { auditNeedsAnotherPass } from "@/lib/audits/progress";
import { prepareSiteAudit, runSiteAudit } from "@/lib/audits/run";
import { AuditError, type AuditRun } from "@/lib/audits/types";
import { roundUsd } from "@/lib/cost/money";
import type { DataForSeoClient } from "@/lib/dataforseo/client";
import type { DataForSeoConfig } from "@/lib/dataforseo/config";
import { LIMITS, clampLimit } from "@/lib/dataforseo/tasks";
import { VendorError } from "@/lib/dataforseo/types";
import { DomainError, normalizeDomain, parseBacklinkTarget } from "@/lib/domains";
import { parseMarket, type Market } from "@/lib/markets";
import { parseCrawlPageCap } from "@/lib/projects/validation";
import { runBacklinkCheck } from "@/lib/research/backlinks";
import { runDomainOverview } from "@/lib/research/domain";
import { intersectionTargets } from "@/lib/research/intersection";
import { runKeywordGap, selectGapCompetitors } from "@/lib/research/keyword-gap";
import type { QueryOutcome } from "@/lib/research/outcome";
import { runBulkTraffic, runDomainIntersection, runKeywordIdeas, runKeywordOverview, runRankedKeywords, type ResearchContext } from "@/lib/research/service";
import { foreignTargetsFor } from "@/lib/research/tenant";
import { resolveTrafficTargets } from "@/lib/research/traffic";
import { scheduledKeywordPlan } from "@/lib/schedule/plan";
import type { Project, Stores } from "@/lib/store/types";
import { isUuid } from "@/server/runtime";

const PROSPECTS_DOMAIN = "prospects.example";

export type McpContext = {
  env: NodeJS.ProcessEnv;
  now?: Date;
  stores: Stores;
  client: DataForSeoClient;
  config: DataForSeoConfig;
  budgetSource: "live" | "mock";
};

export type ActionStatus = "ok" | "error" | "skipped" | "partial" | "started" | "running" | "completed" | "failed";

export type ActionEnvelope = {
  ok: boolean;
  status: ActionStatus;
  costUsd: number;
  error: string | null;
  summary: string;
};

type PanelSummary = {
  endpoint: string;
  status: "ok" | "error" | "budget_stopped";
  rowCount: number;
  totalCount: number | null;
  cacheHit: boolean;
  budgetBlocked: boolean;
  servedFrom: string;
  dataSource: "live" | "mock" | null;
  costUsd: number;
  error: string | null;
};

function envelope(status: ActionStatus, summary: string, extra?: { costUsd?: number; error?: string | null }): ActionEnvelope {
  const error = extra?.error ?? (status === "error" ? summary : null);
  return {
    ok: status !== "error",
    status,
    costUsd: extra?.costUsd ?? 0,
    error,
    summary,
  };
}

function caught(error: unknown): ActionEnvelope {
  return envelope("error", publicError(error));
}

function publicError(error: unknown): string {
  if (error instanceof DomainError || error instanceof AuditError || error instanceof VendorError) return error.message;
  if (error instanceof Error && error.message && !/bearer|authorization|password|secret/i.test(error.message)) return error.message;
  return "The action failed.";
}

function researchContext(ctx: McpContext): ResearchContext {
  return { stores: ctx.stores, client: ctx.client, budgetSource: ctx.budgetSource, now: ctx.now };
}

function vendorBlocked(ctx: McpContext): string | null {
  return ctx.config.mode === "misconfigured" ? ctx.config.message : null;
}

async function loadProject(ctx: McpContext, projectId: string): Promise<Project | ActionEnvelope> {
  if (!isUuid(projectId)) return envelope("error", "Project not found.");
  const project = await ctx.stores.projects.get(projectId);
  if (!project) return envelope("error", "Project not found.");
  return project;
}

function isEnvelope(value: Project | ActionEnvelope): value is ActionEnvelope {
  return "status" in value && "ok" in value;
}

function resolveMarket(project: Project, raw: string | undefined): Market | ActionEnvelope {
  if (raw !== undefined && raw.trim() !== "") {
    const market = parseMarket(raw.trim());
    if (!market) return envelope("error", "Choose a market.");
    return market;
  }
  const saved = parseMarket(`${project.locationCode}:${project.languageCode}`);
  if (!saved) return envelope("error", "Choose a market.");
  return saved;
}

function isMarket(value: Market | ActionEnvelope): value is Market {
  return "locationCode" in value && "languageCode" in value && !("status" in value);
}

function summarizePanel(outcome: QueryOutcome<unknown>): PanelSummary {
  return {
    endpoint: outcome.endpoint,
    status: outcome.budgetBlocked ? "budget_stopped" : outcome.error ? "error" : "ok",
    rowCount: outcome.rows.length,
    totalCount: outcome.meta.totalCount,
    cacheHit: outcome.cacheHit,
    budgetBlocked: outcome.budgetBlocked,
    servedFrom: outcome.servedFrom,
    dataSource: outcome.dataSource,
    costUsd: outcome.costUsd,
    error: outcome.error,
  };
}

function rollup(panels: PanelSummary[]): { status: ActionStatus; costUsd: number; error: string | null } {
  const costUsd = roundUsd(panels.reduce((sum, panel) => sum + panel.costUsd, 0));
  const bad = panels.filter((panel) => panel.status !== "ok");
  if (bad.length === 0) return { status: "ok", costUsd, error: null };
  const error = bad[0]?.error ?? "The lookup failed.";
  if (bad.length === panels.length) return { status: "error", costUsd, error };
  return { status: "partial", costUsd, error };
}

export async function listProjects(ctx: McpContext): Promise<ActionEnvelope & { count: number; projects: Array<Record<string, unknown>> }> {
  const projects = await ctx.stores.projects.list();
  const rows = projects.map((project) => ({
    projectId: project.id,
    name: project.name,
    primaryDomain: project.primaryDomain,
    competitorDomains: project.competitorDomains,
    locationCode: project.locationCode,
    languageCode: project.languageCode,
    seedKeywords: project.seedKeywords,
    systemKey: project.systemKey,
    monthlyApiBudgetUsd: project.monthlyApiBudgetUsd,
    crawlPageCap: project.crawlPageCap,
  }));
  return {
    ...envelope("ok", `Listed ${rows.length} project${rows.length === 1 ? "" : "s"}.`, { costUsd: 0 }),
    count: rows.length,
    projects: rows,
  };
}

export async function runProjectAudit(
  ctx: McpContext,
  input: { projectId: string; pageCap?: number | string },
): Promise<ActionEnvelope & { auditRunId?: string; projectId?: string }> {
  try {
    const loaded = await loadProject(ctx, input.projectId);
    if (isEnvelope(loaded)) return loaded;
    let project = loaded;
    if (input.pageCap !== undefined && String(input.pageCap).trim() !== "") {
      const pageCap = parseCrawlPageCap(String(input.pageCap));
      if (pageCap !== project.crawlPageCap && project.systemKey === null) {
        const updated = await ctx.stores.projects.update(project.id, {
          name: project.name,
          primaryDomain: project.primaryDomain,
          competitorDomains: project.competitorDomains,
          monthlyApiBudgetUsd: project.monthlyApiBudgetUsd,
          crawlPageCap: pageCap,
          cmsProvider: project.cmsProvider,
          gscProperty: project.gscProperty,
          seedKeywords: project.seedKeywords,
          businessSummary: project.businessSummary,
          locationCode: project.locationCode,
          languageCode: project.languageCode,
        });
        if (!updated) return envelope("error", "Project not found.");
        project = updated;
      } else {
        project = { ...project, crawlPageCap: pageCap };
      }
    }
    // Same ceiling as /api/schedule/audits. The crawl stops one save buffer before this.
    const budgetMs = AUDIT_FUNCTION_MAX_DURATION_SECONDS * 1000;
    const prepared = await prepareSiteAudit({
      project,
      stores: ctx.stores,
      env: ctx.env,
      pageCap: project.crawlPageCap,
      budgetMs,
      now: ctx.now,
    });
    if (prepared.alreadyRunning) {
      return {
        ...envelope(
          "running",
          `An audit is already running. Check status with get_site_audit_status or open /projects/${project.id}/audit`,
          { costUsd: 0 },
        ),
        auditRunId: prepared.run.id,
        projectId: project.id,
      };
    }
    const auditRunId = prepared.run.id;
    after(async () => {
      try {
        await runSiteAudit({
          project,
          stores: ctx.stores,
          env: ctx.env,
          pageCap: project.crawlPageCap,
          budgetMs,
          now: ctx.now,
          existingRun: prepared.run,
        });
      } catch {
        // runSiteAudit writes the failure onto this audit_runs row.
      }
    });
    return {
      ...envelope(
        "started",
        `Audit started; check status with get_site_audit_status or open /projects/${project.id}/audit`,
        { costUsd: 0 },
      ),
      auditRunId,
      projectId: project.id,
    };
  } catch (error) {
    return caught(error);
  }
}

export async function getSiteAuditStatus(
  ctx: McpContext,
  input: { projectId: string; auditRunId?: string },
): Promise<
  ActionEnvelope & {
    auditRunId?: string;
    projectId?: string;
    startedAt?: string;
    finishedAt?: string | null;
    pagesCrawled?: number;
    issueCount?: number;
    coverage?: AuditRun["coverage"];
    passIndex?: number;
    note?: string | null;
    needsAnotherPass?: boolean;
  }
> {
  try {
    const loaded = await loadProject(ctx, input.projectId);
    if (isEnvelope(loaded)) return loaded;
    const requested = input.auditRunId?.trim() ?? "";
    const run = requested
      ? isUuid(requested)
        ? await ctx.stores.audits.getRun(loaded.id, requested)
        : null
      : await ctx.stores.audits.latestRun(loaded.id);
    if (!run) return envelope("error", requested ? "Audit run not found." : "No audit run for this project.");
    const needsAnotherPass = auditNeedsAnotherPass(run);
    const note = run.error;
    const failed = run.status === "failed";
    return {
      ...envelope(failed ? "failed" : run.status === "running" ? "running" : "completed", describeAuditRun(run, needsAnotherPass), {
        costUsd: 0,
        error: failed ? (note ?? "Audit failed.") : null,
      }),
      ok: !failed,
      status: run.status,
      auditRunId: run.id,
      projectId: loaded.id,
      startedAt: run.startedAt.toISOString(),
      finishedAt: run.finishedAt ? run.finishedAt.toISOString() : null,
      pagesCrawled: run.pagesCrawled,
      issueCount: run.issueCount,
      coverage: run.coverage,
      passIndex: run.passIndex,
      note,
      needsAnotherPass,
    };
  } catch (error) {
    return caught(error);
  }
}

function describeAuditRun(run: AuditRun, needsAnotherPass: boolean): string {
  if (run.status === "failed") return run.error ?? "Audit failed.";
  if (run.status === "running") {
    return `Audit running. ${run.pagesCrawled} pages so far. Check again with get_site_audit_status or open /projects/${run.projectId}/audit.`;
  }
  const pass = needsAnotherPass ? " Another pass will continue this crawl." : "";
  const note = run.error ? ` ${run.error}` : "";
  return `Audit ${run.coverage}. ${run.pagesCrawled} pages, ${run.issueCount} issues.${pass}${note}`;
}

export async function refreshDomainResearch(
  ctx: McpContext,
  input: { projectId: string; target?: string; market?: string; refresh?: boolean },
): Promise<ActionEnvelope & { target?: string; panels?: Record<string, PanelSummary> }> {
  try {
    const blocked = vendorBlocked(ctx);
    if (blocked) return envelope("error", blocked);
    const loaded = await loadProject(ctx, input.projectId);
    if (isEnvelope(loaded)) return loaded;
    const market = resolveMarket(loaded, input.market);
    if (!isMarket(market)) return market;
    const target = input.target?.trim() ? normalizeDomain(input.target) : loaded.primaryDomain;
    if (target === PROSPECTS_DOMAIN) return envelope("error", "Enter a real domain. Prospects is not a site.");
    const result = await runDomainOverview(researchContext(ctx), {
      projectId: loaded.id,
      target,
      market,
      refresh: input.refresh === true,
    });
    const panels = {
      overview: summarizePanel(result.overview),
      history: summarizePanel(result.history),
      pages: summarizePanel(result.pages),
      keywords: summarizePanel(result.keywords),
    };
    const rolled = rollup(Object.values(panels));
    const summary = `Domain research for ${target}: ${panels.keywords.rowCount} ranked keywords, ${panels.pages.rowCount} pages. Spend $${rolled.costUsd}.`;
    return { ...envelope(rolled.status, summary, rolled), target, panels };
  } catch (error) {
    return caught(error);
  }
}

export async function refreshCompetitorResearch(
  ctx: McpContext,
  input: { projectId: string; competitors?: string[]; market?: string; refresh?: boolean },
): Promise<ActionEnvelope & { competitors?: string[]; overlap?: PanelSummary[]; gap?: { missing: PanelSummary; weak: PanelSummary } }> {
  try {
    const blocked = vendorBlocked(ctx);
    if (blocked) return envelope("error", blocked);
    const loaded = await loadProject(ctx, input.projectId);
    if (isEnvelope(loaded)) return loaded;
    const market = resolveMarket(loaded, input.market);
    if (!isMarket(market)) return market;
    const requested = (input.competitors ?? []).map((domain) => domain.trim()).filter(Boolean);
    let competitors: string[];
    if (requested.length > 0) {
      const selected = selectGapCompetitors(loaded.competitorDomains, requested);
      if (!selected.ok) return envelope("error", selected.message);
      competitors = selected.competitors;
    } else if (loaded.competitorDomains.length === 0) {
      return envelope("error", "Save a competitor on this project before refreshing competitor research.");
    } else {
      competitors = loaded.competitorDomains.slice(0, 3);
    }
    const refresh = input.refresh === true;
    const overlap: PanelSummary[] = [];
    for (const competitor of competitors) {
      const targets = intersectionTargets(loaded.primaryDomain, competitor, true);
      const outcome = await runDomainIntersection(researchContext(ctx), {
        projectId: loaded.id,
        target1: targets.target1,
        target2: targets.target2,
        intersections: true,
        market,
        limit: LIMITS.intersection.default,
        refresh,
      });
      overlap.push(summarizePanel(outcome));
    }
    const gap = await runKeywordGap(researchContext(ctx), {
      projectId: loaded.id,
      primaryDomain: loaded.primaryDomain,
      competitors,
      market,
      limit: LIMITS.intersection.default,
      refresh,
    });
    const gapPanels = { missing: summarizePanel(gap.missing), weak: summarizePanel(gap.weak) };
    const rolled = rollup([...overlap, gapPanels.missing, gapPanels.weak]);
    const omitted = requested.length === 0 && loaded.competitorDomains.length > competitors.length
      ? ` ${loaded.competitorDomains.length - competitors.length} other saved competitor${loaded.competitorDomains.length - competitors.length === 1 ? "" : "s"} left for a follow-up call.`
      : "";
    const summary = `Competitor research for ${competitors.join(", ")}. Overlap rows ${overlap.reduce((sum, panel) => sum + panel.rowCount, 0)}, gap missing ${gapPanels.missing.rowCount}, weak ${gapPanels.weak.rowCount}. Spend $${rolled.costUsd}.${omitted}`;
    const status = gap.error && rolled.status === "ok" ? "error" : rolled.status;
    return {
      ...envelope(status, summary, { costUsd: rolled.costUsd, error: gap.error ?? rolled.error }),
      competitors,
      overlap,
      gap: gapPanels,
    };
  } catch (error) {
    return caught(error);
  }
}

export async function refreshKeywordResearch(
  ctx: McpContext,
  input: { projectId: string; market?: string; refresh?: boolean },
): Promise<
  ActionEnvelope & {
    keywordPlanLabel?: string;
    ranked?: PanelSummary | null;
    ideas?: PanelSummary | null;
    overview?: PanelSummary | null;
  }
> {
  try {
    const blocked = vendorBlocked(ctx);
    if (blocked) return envelope("error", blocked);
    const loaded = await loadProject(ctx, input.projectId);
    if (isEnvelope(loaded)) return loaded;
    const market = resolveMarket(loaded, input.market);
    if (!isMarket(market)) return market;
    const plan = scheduledKeywordPlan(loaded);
    const refresh = input.refresh === true;
    const panels: PanelSummary[] = [];
    let ranked: PanelSummary | null = null;
    if (loaded.primaryDomain === PROSPECTS_DOMAIN) {
      ranked = null;
    } else {
      const outcome = await runRankedKeywords(researchContext(ctx), {
        projectId: loaded.id,
        target: loaded.primaryDomain,
        market,
        limit: LIMITS.ranked.default,
        refresh,
      });
      ranked = summarizePanel(outcome);
      panels.push(ranked);
    }
    let ideas: PanelSummary | null = null;
    let overview: PanelSummary | null = null;
    if (plan.ideas.length > 0) {
      const ideaOutcome = await runKeywordIdeas(researchContext(ctx), {
        projectId: loaded.id,
        keywords: plan.ideas,
        market,
        limit: LIMITS.ideas.default,
        refresh,
      });
      ideas = summarizePanel(ideaOutcome);
      const overviewOutcome = await runKeywordOverview(researchContext(ctx), {
        projectId: loaded.id,
        keywords: plan.ideas,
        market,
        refresh,
      });
      overview = summarizePanel(overviewOutcome);
      panels.push(ideas, overview);
    }
    if (panels.length === 0) {
      const prospectNote = loaded.primaryDomain === PROSPECTS_DOMAIN ? " Ranked keywords were skipped. Prospects is not a site." : "";
      return {
        ...envelope("skipped", `${plan.label}${prospectNote}`, { costUsd: 0 }),
        keywordPlanLabel: plan.label,
        ranked,
        ideas,
        overview,
      };
    }
    const rolled = rollup(panels);
    const seedNote = plan.source === "skipped" ? ` ${plan.label}` : "";
    const prospectNote = loaded.primaryDomain === PROSPECTS_DOMAIN ? " Ranked keywords were skipped. Prospects is not a site." : "";
    const summary = `Keyword research: ${ranked ? `${ranked.rowCount} ranked` : "ranked skipped"}, ${ideas ? `${ideas.rowCount} ideas` : "ideas skipped"}, ${overview ? `${overview.rowCount} overview rows` : "overview skipped"}. Spend $${rolled.costUsd}.${seedNote}${prospectNote}`;
    return { ...envelope(rolled.status, summary, rolled), keywordPlanLabel: plan.label, ranked, ideas, overview };
  } catch (error) {
    return caught(error);
  }
}

export async function runAeoCheck(ctx: McpContext, input: { projectId: string }): Promise<ActionEnvelope & { mode?: string | null; promptCount?: number; engines?: readonly string[] }> {
  try {
    const loaded = await loadProject(ctx, input.projectId);
    if (isEnvelope(loaded)) return loaded;
    const result = await runProjectAeoCheck({
      project: loaded,
      stores: ctx.stores,
      client: ctx.client,
      env: ctx.env,
      now: ctx.now,
      force: false,
    });
    const engines = AEO_ENGINES;
    if (result.status === "failed") {
      const error = result.error ?? "AEO check failed.";
      return { ...envelope("error", error, { costUsd: result.costUsd, error }), mode: result.mode, promptCount: result.promptCount, engines };
    }
    if (result.status === "skipped" && result.promptCount === 0) {
      const error = "Add an active prompt before running a monthly check.";
      return { ...envelope("error", error, { costUsd: 0, error }), mode: result.mode, promptCount: 0, engines };
    }
    if (result.status === "skipped") {
      const error = "A monthly check already finished within 30 days. This run was skipped, and the results table was left unchanged.";
      return { ...envelope("skipped", error, { costUsd: result.costUsd, error }), ok: false, mode: result.mode, promptCount: result.promptCount, engines };
    }
    const summary = `Monthly check finished for ${engines.join(", ")}. ${result.promptCount} prompt${result.promptCount === 1 ? "" : "s"}. Spend $${result.costUsd}.`;
    return { ...envelope("ok", summary, { costUsd: result.costUsd }), mode: result.mode, promptCount: result.promptCount, engines };
  } catch (error) {
    return caught(error);
  }
}

export async function refreshTraffic(
  ctx: McpContext,
  input: {
    projectId: string;
    scope?: "project" | "prospect";
    includeCompetitors?: boolean;
    extraDomain?: string;
    prospectDomain?: string;
    compareDomain?: string;
    market?: string;
    refresh?: boolean;
  },
): Promise<ActionEnvelope & { targets?: string[]; panel?: PanelSummary }> {
  try {
    const blocked = vendorBlocked(ctx);
    if (blocked) return envelope("error", blocked);
    const loaded = await loadProject(ctx, input.projectId);
    if (isEnvelope(loaded)) return loaded;
    const market = resolveMarket(loaded, input.market);
    if (!isMarket(market)) return market;
    const scope = input.scope === "prospect" ? "prospect" : "project";
    const extras: string[] = [];
    if (scope === "prospect") {
      if (!input.prospectDomain?.trim()) throw new DomainError("Enter a domain to estimate.");
      extras.push(normalizeDomain(input.prospectDomain));
      if (input.compareDomain?.trim()) extras.push(normalizeDomain(input.compareDomain));
    } else if (input.extraDomain?.trim()) {
      extras.push(normalizeDomain(input.extraDomain));
    }
    const targets = resolveTrafficTargets({
      mode: scope,
      primaryDomain: loaded.primaryDomain,
      competitorDomains: loaded.competitorDomains,
      includeCompetitors: scope === "project" && input.includeCompetitors === true,
      extraDomains: extras,
    });
    const leaked = await foreignTargetsFor(ctx.stores, loaded.id, targets);
    if (leaked.length > 0) {
      const noun = leaked.length === 1 ? "is another client's site" : "are other clients' sites";
      return envelope("error", `${leaked.join(", ")} ${noun} and is not included in this project's traffic comparison.`);
    }
    const outcome = await runBulkTraffic(researchContext(ctx), {
      projectId: loaded.id,
      targets,
      market,
      refresh: input.refresh === true,
    });
    const panel = summarizePanel(outcome);
    const rolled = rollup([panel]);
    const summary = `Traffic estimate for ${targets.join(", ")}. ${panel.rowCount} row${panel.rowCount === 1 ? "" : "s"}. Spend $${rolled.costUsd}.`;
    return { ...envelope(rolled.status, summary, rolled), targets, panel };
  } catch (error) {
    return caught(error);
  }
}

export async function refreshBacklinks(
  ctx: McpContext,
  input: { projectId: string; target?: string; limit?: number; refresh?: boolean },
): Promise<ActionEnvelope & { target?: string; panels?: { summary: PanelSummary; referring: PanelSummary; links: PanelSummary } }> {
  try {
    const blocked = vendorBlocked(ctx);
    if (blocked) return envelope("error", blocked);
    const loaded = await loadProject(ctx, input.projectId);
    if (isEnvelope(loaded)) return loaded;
    const rawTarget = input.target?.trim() ? input.target : loaded.primaryDomain;
    const parsed = parseBacklinkTarget(rawTarget);
    if (parsed.target === PROSPECTS_DOMAIN || parsed.target.includes("://prospects.example/")) {
      return envelope("error", "Enter a real domain. Prospects is not a site.");
    }
    if ((await foreignTargetsFor(ctx.stores, loaded.id, [parsed.target])).length > 0) {
      return envelope("error", "That domain is another client's primary domain.");
    }
    const limit = input.limit === undefined ? LIMITS.backlinks.default : clampLimit(input.limit, LIMITS.backlinks.max, LIMITS.backlinks.default);
    const result = await runBacklinkCheck(researchContext(ctx), {
      projectId: loaded.id,
      target: parsed.target,
      kind: parsed.kind,
      limit,
      refresh: input.refresh === true,
    });
    const panels = {
      summary: summarizePanel(result.summary),
      referring: summarizePanel(result.referring),
      links: summarizePanel(result.links),
    };
    const rolled = rollup([panels.summary, panels.referring, panels.links]);
    const summary = `Backlinks for ${parsed.target}. ${panels.referring.rowCount} referring domains, ${panels.links.rowCount} links. Spend $${rolled.costUsd}.`;
    return { ...envelope(rolled.status, summary, rolled), target: parsed.target, panels };
  } catch (error) {
    return caught(error);
  }
}
