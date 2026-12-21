import { requireUser } from "@/lib/auth/guard";
import Link from "next/link";
import { notFound } from "next/navigation";
import { OverviewGscSection } from "@/components/gsc-connect";
import { KpiStrip, Stat } from "@/components/stats";
import { endpointLabel } from "@/lib/cache/ttl";
import { resolveDataForSeoConfig } from "@/lib/dataforseo/config";
import { auditPagesNote } from "@/lib/audits/progress";
import { formatPercent, formatTimestamp, formatUsd } from "@/lib/format";
import { gscSyncLabel } from "@/lib/gsc/freshness";
import { gscOauthView } from "@/lib/gsc/oauth";
import { marketLabel } from "@/lib/markets";
import { loadProjectDataHealth } from "@/lib/projects/data-health";
import { projectUtilization } from "@/lib/reports/account";
import { isPassingCheck, latestReadableRun, projectSiteHealth } from "@/lib/audits/health";
import { formatSiteHealth } from "@/lib/portfolio/metrics";
import { countIssues } from "@/lib/schedule/audits";
import { EMPTY_SUMMARY, loadMonthRollup, loadProject, getWorkspaceRuntime } from "@/server/loaders";
import { isUuid } from "@/server/runtime";

export async function generateMetadata({ params }: { params: Promise<{ projectId: string }> }) {
  await requireUser();
  const { projectId } = await params;
  if (!isUuid(projectId)) return { title: "Project" };
  const project = await loadProject(projectId);
  return { title: project?.name ?? "Project" };
}

export default async function ProjectPage({ params }: { params: Promise<{ projectId: string }> }) {
  await requireUser();
  const { projectId } = await params;
  if (!isUuid(projectId)) notFound();
  const runtime = await getWorkspaceRuntime();
  const auditPromise = runtime.stores.audits.listRuns(projectId, 40).then(latestReadableRun);
  const [project, recent, auditRun, rollup, auditDetail] = await Promise.all([
    loadProject(projectId),
    runtime.stores.spend.list(projectId, 8),
    auditPromise,
    loadMonthRollup(),
    auditPromise.then(async (audit) => {
      if (!audit) return null;
      const issues = (await runtime.stores.audits.listIssues(projectId, audit.id)).filter((issue) => !isPassingCheck(issue));
      return {
        counts: countIssues(issues),
        health: audit.coverage === "complete" ? projectSiteHealth({ pagesCrawled: audit.pagesCrawled, pageCap: audit.pageCap, issues }) : null,
      };
    }),
  ]);
  const openIssues = auditDetail?.counts ?? null;
  const siteHealth = auditDetail?.health ?? null;
  if (!project) notFound();
  const summary = rollup.get(project.id) ?? EMPTY_SUMMARY;
  const config = resolveDataForSeoConfig(process.env);
  const activeSource = config.mode === "live" ? "live" : "mock";
  const spent = summary.liveSpendUsd;
  const simulated = summary.mockSpendUsd;
  const lookups = summary.cacheHits + summary.vendorCalls;
  const utilization = projectUtilization(project.monthlyApiBudgetUsd, summary, activeSource);
  const hasOverviewData = auditRun !== null || recent.length > 0 || lookups > 0 || spent > 0;
  const health = await loadProjectDataHealth(runtime.stores, project);
  const gscConnection = project.gscProperty ? await runtime.stores.gsc.getConnection(project.id) : null;
  const gscPeriods = project.gscProperty
    ? [...new Set((await runtime.stores.gsc.listProject(project.id)).map((row) => row.period))]
    : [];
  const synced = gscSyncLabel({
    lastSuccessAt: gscConnection?.lastSyncAt ?? null,
    status: gscConnection?.lastSyncStatus ?? null,
    storedError: gscConnection?.lastSyncError ?? null,
    periods: gscPeriods,
    now: new Date(),
  });

  return (
    <div className="space-y-4">
      <section className="card p-5">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <h2 className="section-title">Data health</h2>
          {health.some((item) => item.step === "Seed keywords" || item.step === "Business summary" || item.step === "Competitors") ? (
            <Link href={`/projects/${project.id}/edit`} className="btn btn-primary">
              Finish project setup
            </Link>
          ) : null}
        </div>
        {health.length === 0 ? (
          <p className="lede mt-2">Monthly ideas, overview, gap, position tracking, and AEO can run.</p>
        ) : (
          <ul className="mt-3 space-y-2 text-[13px]">
            {health.map((item) => (
              <li key={item.step}>
                <span className="badge badge-medium">Skipped</span>
                <span className="ml-2 font-medium">{item.step}</span>
                <span className="mt-1 block text-muted-foreground">{item.reason}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
      <OverviewGscSection
        projectId={project.id}
        gscProperty={project.gscProperty}
        oauth={gscOauthView(process.env)}
        syncedLabel={synced?.label ?? null}
        syncedStale={synced?.stale ?? false}
      />
      <KpiStrip>
        <Stat
          label="Site Health"
          value={formatSiteHealth(siteHealth?.score ?? null)}
          note={siteHealth === null ? "Not audited" : siteHealth.lowCoverage ? "Low coverage" : "Latest completed crawl"}
        />
        {hasOverviewData ? (
          <>
          <Stat
            label="Live spend"
            value={formatUsd(spent, 2)}
            note={simulated > 0 ? `Simulated ${formatUsd(simulated, 2)} is not included` : project.monthlyApiBudgetUsd === null ? "No cap this month" : `${formatPercent(utilization)} of ${formatUsd(project.monthlyApiBudgetUsd, 2)}`}
          />
          <Stat
            label="Cache hit rate"
            value={formatPercent(lookups === 0 ? null : summary.cacheHits / lookups)}
            note={lookups === 0 ? "No lookups this month" : `${summary.cacheHits} hits · ${summary.vendorCalls} vendor calls`}
            win={summary.avoidedSpendUsd > 0}
          />
          <Stat
            label="Open audit issues"
            value={openIssues === null ? "—" : String(openIssues.byStatus.open)}
            note={auditRun ? auditPagesNote(auditRun, openIssues?.rateLimited ?? 0) : "No completed audit"}
          />
          <Stat label="Recent runs" value={String(recent.length)} note="Latest ledger rows on this project" />
          </>
        ) : null}
      </KpiStrip>
      <div className="grid gap-4 lg:grid-cols-[1.2fr_0.8fr]">
        <section className="card space-y-4 p-5">
          <h2 className="section-title">Jump in</h2>
          <p className="lede">Run keyword, traffic, and backlink checks for this domain. Results stay on this project.</p>
          <div className="flex flex-wrap gap-2">
            <Link href={`/projects/${project.id}/keywords`} className="btn btn-primary">
              Keyword research
            </Link>
            <Link href={`/projects/${project.id}/quick-wins`} className="btn btn-secondary">
              Quick wins
            </Link>
            <Link href={`/projects/${project.id}/traffic`} className="btn btn-secondary">
              Est. traffic
            </Link>
            <Link href={`/projects/${project.id}/backlinks`} className="btn btn-secondary">
              Backlinks
            </Link>
            <Link href={`/projects/${project.id}/competitors`} className="btn btn-secondary">
              Competitor research
            </Link>
            <Link href={`/projects/${project.id}/ranks`} className="btn btn-secondary">
              Position tracking
            </Link>
            <Link href={`/projects/${project.id}/aeo`} className="btn btn-secondary">
              AEO
            </Link>
            <Link href={`/projects/${project.id}/audit`} className="btn btn-ghost">
              Site audit
            </Link>
            <Link href="/prospects" className="btn btn-ghost">
              Prospects
            </Link>
          </div>
          <dl className="grid gap-3 text-[13px] sm:grid-cols-2">
            <div>
              <dt className="text-muted-foreground">Primary domain</dt>
              <dd className="font-mono text-xs">{project.primaryDomain}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Monthly budget</dt>
              <dd className="font-mono text-xs">{project.monthlyApiBudgetUsd === null ? "No cap" : formatUsd(project.monthlyApiBudgetUsd, 2)}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Latest audit</dt>
              <dd>
                {auditRun
                  ? `${auditRun.issueCount} issues · ${auditPagesNote(auditRun, openIssues?.rateLimited ?? 0)}`
                  : "No completed audit yet."}
              </dd>
            </div>
            <div className="sm:col-span-2">
              <dt className="text-muted-foreground">Competitors</dt>
              <dd>{project.competitorDomains.length === 0 ? "None yet. Add them on the edit page." : project.competitorDomains.join(", ")}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Market</dt>
              <dd>
                {marketLabel(project.locationCode, project.languageCode).replace(" · ", ", ")}
                <span className="mt-0.5 block text-xs text-muted-foreground">{project.devices.join(", ")}</span>
              </dd>
            </div>
            <div className="sm:col-span-2">
              <dt className="text-muted-foreground">Seed keywords</dt>
              <dd>{project.seedKeywords.length === 0 ? "None yet." : project.seedKeywords.join(", ")}</dd>
            </div>
            <div className="sm:col-span-2">
              <dt className="text-muted-foreground">Business summary</dt>
              <dd>{project.businessSummary ?? "None yet."}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Rank competitors</dt>
              <dd>{project.rankCompetitorDomains.length === 0 ? "None yet. Add up to 3 on Position tracking." : project.rankCompetitorDomains.join(", ")}</dd>
            </div>
          </dl>
        </section>
        <section className="card p-5">
          <h2 className="section-title">Recent runs</h2>
          {recent.length === 0 ? (
            <p className="lede mt-3">No research runs yet. A run records cost even when the cache answers it.</p>
          ) : (
            <ul className="mt-3 divide-y divide-border text-[13px]">
              {recent.map((entry) => (
                <li key={entry.id} className="flex items-start justify-between gap-3 py-2">
                  <div>
                    <p>{endpointLabel(entry.endpoint)}</p>
                    <p className="text-xs text-muted-foreground">
                      {entry.cacheHit ? "Cache hit" : entry.budgetBlocked ? "Budget stop" : entry.error ? "Failed" : entry.source === "mock" ? "Simulated" : "Live"}
                      {" · "}
                      {formatTimestamp(entry.createdAt.toISOString())}
                    </p>
                  </div>
                  <p className="num">{entry.costState === "unknown" ? "Unknown" : formatUsd(entry.costUsd ?? 0)}</p>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
