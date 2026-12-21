import { requireUser } from "@/lib/auth/guard";
import { notFound } from "next/navigation";
import { AuditDiffPanel, type AuditDiffRunOption } from "@/components/audit-diff";
import { AuditWorkspace, type AuditExportRow, type AuditFixRow, type AuditIssueRow, type AuditRunRow } from "@/components/audit-workspace";
import { AUDIT_ORDER_ERROR, compareAuditRuns, earlierRunStartedFirst, resolveFetchedUrls, type AuditDiffIssue } from "@/lib/audits/diff";
import { RenderCoveragePanel } from "@/components/render-coverage";
import { SiteRetrievalPanel } from "@/components/site-retrieval-panel";
import { isPassingCheck, latestReadableRun, projectSiteHealth } from "@/lib/audits/health";
import { runPagespeedAction } from "@/app/actions/pagespeed";
import { formatVital, isPagespeedLoad, pagespeedGate } from "@/lib/audits/pagespeed";
import { formatSyncedAtEt } from "@/lib/gsc/freshness";
import { assessVisibleContinuation } from "@/lib/audits/continue";
import { resolveAuditMode } from "@/lib/audits/mode";
import { buildIssueView, type IssueQuery } from "@/lib/audits/issue-view";
import { fixableField, type CmsFixField, type CmsProvider, type StoredAuditIssue } from "@/lib/audits/types";
import { loadProject, getWorkspaceRuntime } from "@/server/loaders";
import { isUuid } from "@/server/runtime";

export const metadata = { title: "Site audit" };

// Literal so the Next.js segment config picks it up. Keep in step with AUDIT_FUNCTION_MAX_DURATION_SECONDS.
// Server Actions on this page inherit it. Hobby kills the function at 300s. A chunk stops around 200s, saves, and the next invocation continues.
export const maxDuration = 300;

export default async function AuditPage({
  params,
  searchParams,
}: {
  params: Promise<{ projectId: string }>;
  searchParams: Promise<IssueQuery>;
}) {
  await requireUser();
  const { projectId } = await params;
  const query = await searchParams;
  if (!isUuid(projectId)) notFound();
  const project = await loadProject(projectId);
  if (!project) notFound();
  const runtime = await getWorkspaceRuntime();
  const [runs, fixes, exports] = await Promise.all([
    runtime.stores.audits.listRuns(projectId, 40),
    runtime.stores.audits.listFixes(projectId),
    runtime.stores.audits.listExports(projectId),
  ]);
  const completedRuns = runs.filter((run) => run.status === "completed");
  const completeRuns = completedRuns.filter((run) => run.coverage === "complete");
  // A crawl in progress saves partial passes with no findings. Keep showing the last complete crawl until it finishes.
  const completed = latestReadableRun(runs);
  const pickedCurrent = query.current && completeRuns.some((run) => run.id === query.current) ? query.current : completeRuns[0]?.id ?? null;
  const pickedBaseline =
    query.baseline && completeRuns.some((run) => run.id === query.baseline) && query.baseline !== pickedCurrent
      ? query.baseline
      : completeRuns.find((run) => run.id !== pickedCurrent)?.id ?? null;
  const issues = completed ? (await runtime.stores.audits.listIssues(projectId, completed.id)).filter((issue) => !isPassingCheck(issue)) : [];
  const assessed = await assessVisibleContinuation({ project, stores: runtime.stores, env: process.env });
  const continuation = assessed.decision.paused ? "paused" : assessed.decision.poll ? "poll" : "off";
  const [renderPages, retrieval, renderSettings, prompts] = await Promise.all([
    completed ? runtime.stores.audits.listRenderPages(projectId, completed.id) : Promise.resolve({ available: true, rows: [] }),
    completed ? runtime.stores.audits.listSiteRetrievals(projectId, completed.id) : Promise.resolve({ available: true, rows: [] }),
    runtime.stores.audits.getRenderSettings(projectId),
    runtime.stores.aeo.listPrompts(projectId),
  ]);
  const activePrompts = prompts.filter((prompt) => prompt.active).length;

  const issueRows: AuditIssueRow[] = issues.map((issue) => ({
    id: issue.id,
    url: issue.url,
    path: pathOf(issue.url),
    category: issue.category,
    severity: issue.severity,
    code: issue.code,
    message: issue.message,
    evidence: issue.evidence,
    priority: issue.priority,
    status: issue.status,
    fixableField: fixableField(issue.code) as CmsFixField | null,
  }));
  const fixRows: AuditFixRow[] = fixes.map((fix) => ({
    id: fix.id,
    issueId: fix.issueId,
    provider: fix.provider,
    field: fix.field,
    proposedValue: fix.proposedValue,
    preview: fix.preview,
    status: fix.status,
    published: fix.published,
    wrote: fix.wrote,
    connectorMode: fix.connectorMode,
    error: fix.error,
  }));
  const exportRows: AuditExportRow[] = exports.map((item) => ({
    issueId: item.issueId,
    mode: item.mode,
    taskGid: item.taskGid,
    taskUrl: item.taskUrl,
    createdAt: item.createdAt.toISOString(),
  }));
  const runRows: AuditRunRow[] = runs.map((run) => ({
    id: run.id,
    status: run.status,
    mode: run.mode,
    pageCap: run.pageCap,
    pagesCrawled: run.pagesCrawled,
    coverage: run.coverage,
    passIndex: run.passIndex,
    issueCount: run.issueCount,
    error: run.error,
    startedAt: run.startedAt.toISOString(),
    finishedAt: run.finishedAt?.toISOString() ?? null,
  }));

  const diffRuns: AuditDiffRunOption[] = completeRuns.map((run) => ({
    id: run.id,
    coverage: run.coverage,
    pagesCrawled: run.pagesCrawled,
    pageCap: run.pageCap,
    issueCount: run.issueCount,
    startedAt: run.startedAt.toISOString(),
  }));
  let diff = null;
  let emptyReason: string | null = null;
  if (!pickedBaseline || !pickedCurrent) {
    emptyReason = "A diff needs two complete crawls. Partial crawls are left out of this comparison.";
  } else {
    const baseline = completedRuns.find((run) => run.id === pickedBaseline);
    const current = completedRuns.find((run) => run.id === pickedCurrent);
    if (baseline && current && !earlierRunStartedFirst(baseline.startedAt, current.startedAt)) {
      emptyReason = AUDIT_ORDER_ERROR;
    } else if (baseline && current) {
      const [before, after, currentCheckpoint, currentFull] = await Promise.all([
        runtime.stores.audits.listIssues(projectId, baseline.id),
        runtime.stores.audits.listIssues(projectId, current.id),
        runtime.stores.audits.getCheckpoint(projectId, current.id),
        // Run history leaves out each crawl's URL list; load it for the one run being compared.
        runtime.stores.audits.getRun(projectId, current.id),
      ]);
      diff = compareAuditRuns({
        baseline: { coverage: baseline.coverage, issues: before.map(diffIssue) },
        current: {
          coverage: current.coverage,
          issues: after.map(diffIssue),
          fetchedUrls: resolveFetchedUrls({ fetchedUrls: currentFull?.fetchedUrls ?? null }, currentCheckpoint),
        },
      });
    }
  }

  const pagespeed = pagespeedGate(process.env);
  const stored = pagespeed.state === "ready" ? await runtime.stores.cache.latest(project.id, "pagespeed.origin") : null;
  const vitals = stored && isPagespeedLoad(stored.rows[0]) ? stored.rows[0] : null;
  const countsKnown = completed?.coverage === "complete";
  const count = (code: string) => (countsKnown ? issues.filter((issue) => issue.code === code && issue.status === "open").length : null);
  const crawler = issues.find((issue) => issue.code === "ai_crawler_blocked");
  const countText = (code: string) => {
    const value = count(code);
    return value === null ? "unknown" : String(value);
  };

  const { view, rows } = buildIssueView(issueRows, query);

  return (
    <div className="space-y-4">
      <AuditWorkspace
        projectId={project.id}
        pageCap={project.crawlPageCap}
        cmsProvider={project.cmsProvider as CmsProvider | null}
        runs={runRows}
        issues={rows}
        issueView={view}
        fixes={fixRows}
        exports={exportRows}
        publishEnabled={process.env.CMS_ALLOW_PUBLISH === "1"}
        auditMode={resolveAuditMode(process.env, project.primaryDomain)}
        rateLimitedPages={issues.filter((issue) => issue.code === "fetch_rate_limited").length}
        siteHealth={completed?.coverage === "complete" ? projectSiteHealth({ pagesCrawled: completed.pagesCrawled, pageCap: completed.pageCap, issues }) : null}
        continuation={continuation}
      />
      <AuditDiffPanel
        projectId={project.id}
        runs={diffRuns}
        baselineId={pickedBaseline}
        currentId={pickedCurrent}
        diff={diff}
        emptyReason={emptyReason}
      />
      <section className="card space-y-2 p-4">
        <h2 className="section-title">AI search checks</h2>
        <p className="text-sm">{vitals?.reason ?? pagespeed.reason}</p>
        {vitals?.state === "ready" ? (
          <ul className="space-y-1 text-sm">
            <li>Lab LCP: {formatVital(vitals.lab.lcp)}</li>
            <li>{vitals.lab.inpName === "Max potential FID" ? "Max potential FID" : "Lab INP"}: {formatVital(vitals.lab.inp)}</li>
            <li>Lab CLS: {formatVital(vitals.lab.cls)}</li>
            <li>Field LCP: {formatVital(vitals.crux.lcp)}</li>
            <li>Field INP: {formatVital(vitals.crux.inp)}</li>
            <li>Field CLS: {formatVital(vitals.crux.cls)}</li>
          </ul>
        ) : (
          <p className="text-sm">Core Web Vitals are not measured until PageSpeed is run. Numbers are for the mobile strategy.</p>
        )}
        {pagespeed.state === "ready" ? (
          <form action={runPagespeedAction}>
            <input type="hidden" name="projectId" value={project.id} />
            <button type="submit" className="btn btn-secondary">Run PageSpeed</button>
          </form>
        ) : null}
        {stored ? <p className="text-xs text-muted-foreground">Stored {formatSyncedAtEt(stored.fetchedAt)}</p> : null}
        {completed ? (
          <ul className="space-y-1 text-sm">
            <li>Short pages: {countText("ai_page_short")}</li>
            <li>Missing Last-Modified: {countText("ai_last_modified_missing")}</li>
            <li>No main or article: {countText("ai_semantic_html")}</li>
            <li>Generic anchors: {countText("ai_generic_anchor")}</li>
            <li>Single inbound link: {countText("single_internal_link")}</li>
            <li>{crawler ? crawler.evidence : countsKnown ? "No crawled URL is blocked for the AI crawlers we check." : "This crawl is partial, so AI crawler counts are unknown."}</li>
          </ul>
        ) : (
          <p className="text-sm">No completed crawl is stored, so these counts are unknown.</p>
        )}
      </section>
      <RenderCoveragePanel
        projectId={project.id}
        coverage={completed?.coverage ?? null}
        pages={renderPages.rows}
        available={renderPages.available}
        settings={renderSettings}
      />
      <SiteRetrievalPanel
        rows={retrieval.rows}
        available={retrieval.available}
        activePrompts={activePrompts}
        coverage={completed?.coverage ?? null}
        hasCrawl={Boolean(completed)}
      />
    </div>
  );
}

function diffIssue(issue: StoredAuditIssue): AuditDiffIssue {
  return {
    url: issue.url,
    code: issue.code,
    category: issue.category,
    severity: issue.severity,
    message: issue.message,
    evidence: issue.evidence,
    status: issue.status,
    priority: issue.priority,
  };
}

function pathOf(url: string): string {
  try {
    const parsed = new URL(url);
    return `${parsed.pathname}${parsed.search}` || "/";
  } catch {
    return url;
  }
}
