import { requireUser } from "@/lib/auth/guard";
import Link from "next/link";
import { notFound } from "next/navigation";
import { SeverityCounts } from "@/components/severity-counts";
import { KpiStrip, Stat } from "@/components/stats";
import { TrafficTable } from "@/components/tables";
import { endpointLabel } from "@/lib/cache/ttl";
import { auditPagesNote } from "@/lib/audits/progress";
import { formatPercent, formatTimestamp, formatUsd } from "@/lib/format";
import { hasNicheContext, offNicheLabel, projectNiche, textOverlapsNiche } from "@/lib/projects/niche";
import { resolveDataForSeoConfig } from "@/lib/dataforseo/config";
import type { TrafficRow } from "@/lib/dataforseo/types";
import { loadProjectReport } from "@/lib/reports/load";
import { describeQueryStatus, queryStatusBadgeClass } from "@/lib/research/status";
import { loadProject, getWorkspaceRuntime } from "@/server/loaders";
import { isUuid } from "@/server/runtime";

export const metadata = { title: "Report" };

export default async function ProjectReportPage({ params }: { params: Promise<{ projectId: string }> }) {
  await requireUser();
  const { projectId } = await params;
  if (!isUuid(projectId)) notFound();
  const project = await loadProject(projectId);
  if (!project) notFound();
  const runtime = await getWorkspaceRuntime();
  const config = resolveDataForSeoConfig(process.env);
  const activeSource = config.mode === "live" ? "live" : "mock";
  const report = await loadProjectReport(runtime.stores, project, new Date(), activeSource);
  const spent = report.summary.liveSpendUsd;
  const simulated = report.summary.mockSpendUsd;
  const niche = projectNiche(project);

  return (
    <div className="space-y-4">
      <div>
        <h2 className="section-title">Report</h2>
        <p className="lede mt-1 max-w-2xl">
          Latest cached research, audit issue counts, and spend for this client. The monthly n8n refresh skips calls while these snapshots are inside their TTL.{" "}
          <Link href={`/projects/${project.id}/report/monthly`} className="link">
            Monthly client report
          </Link>
        </p>
      </div>
      <KpiStrip>
        <Stat label="Live spend" value={formatUsd(spent)} note={`${formatPercent(report.utilization)} of this month's budget. Simulated ${formatUsd(simulated)} is not included.`} />
        <Stat label="Cache hits" value={String(report.summary.cacheHits)} note={`Avoided about ${formatUsd(report.summary.avoidedSpendUsd)}`} win={report.summary.avoidedSpendUsd > 0} />
        <Stat compact label="Last research" value={formatTimestamp(report.lastResearchAt?.toISOString() ?? null)} note="Latest ledger row, including cache hits" />
        <Stat compact label="Last audit" value={formatTimestamp(report.audit?.finishedAt?.toISOString() ?? null)} note={report.audit ? auditPagesNote(report.audit, report.counts.rateLimited) : "No completed audit"} />
      </KpiStrip>
      <section className="card p-5">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h3 className="section-title">Audit issues</h3>
            <p className="mt-2 text-[13px] text-muted-foreground">
              <SeverityCounts counts={report.counts} />
              {report.counts.total > 0 ? <span className="ml-2">{report.counts.byStatus.open} open · {report.counts.byStatus.ignored} ignored</span> : null}
            </p>
          </div>
          <Link href={`/projects/${project.id}/audit`} className="link text-[13px]">
            Open audit
          </Link>
        </div>
      </section>
      <section className="space-y-3">
        <h3 className="section-title">Research snapshot</h3>
        <p className="lede">
          The scheduled snapshot uses 1,000-row pages. A short lookup on the Keywords tab does not warm that cache.{" "}
          <Link href={`/projects/${project.id}/keywords`} className="link">
            Keywords
          </Link>
          {" · "}
          <Link href={`/projects/${project.id}/competitors`} className="link">
            Competitors
          </Link>
        </p>
        <div className="grid gap-3 lg:grid-cols-2">
          {report.cards.map((card) => {
            const outcome = card.outcome;
            const status = describeQueryStatus(outcome);
            const fresh = !outcome?.fetchedAt ? null : outcome.stale ? "Stale" : "Fresh";
            const refreshed = report.lastByEndpoint[card.endpoint];
            return (
              <article key={card.label} className="card p-4">
                <div className="flex items-baseline justify-between gap-3">
                  <h4 className="text-sm font-semibold">{card.label}</h4>
                  <span className="flex flex-wrap justify-end gap-1">
                    <span className={queryStatusBadgeClass(status.kind)}>{status.label}</span>
                    {fresh ? <span className={`badge ${fresh === "Fresh" ? "badge-ok" : "badge-medium"}`}>{fresh}</span> : null}
                  </span>
                </div>
                {card.note ? <p className="mt-2 text-sm">{card.note} {card.alignment === "legacy" ? "The rows below are that saved estimate, not the current competitor set." : ""}</p> : null}
                <p className="mt-1 font-mono text-xs text-muted-foreground">
                  {endpointLabel(card.endpoint)} · fetched {formatTimestamp(outcome?.fetchedAt ?? null)}
                  {outcome?.dataSource === "mock" ? " · simulated" : ""}
                  {refreshed ? ` · ledger ${formatTimestamp(refreshed.toISOString())}` : ""}
                </p>
                {card.endpoint === "labs.bulk_traffic_estimation" && outcome && outcome.rows.length > 0 ? (
                  <div className="mt-3">
                    <TrafficTable rows={outcome.rows as TrafficRow[]} primary={project.primaryDomain} />
                  </div>
                ) : status.kind === "empty" ? (
                  <p className="mt-3 text-sm">Empty result. The query finished and stored no rows. Fetched {formatTimestamp(outcome?.fetchedAt ?? null)}.</p>
                ) : status.kind === "failed" || status.kind === "budget-stopped" ? (
                  <p className="mt-3 text-sm">{outcome?.error}</p>
                ) : (
                  <p className="mt-3 text-sm">
                    {outcome?.meta.totalCount !== null && outcome?.meta.totalCount !== undefined ? `${outcome.meta.totalCount.toLocaleString("en-US")} rows in the vendor total. ` : ""}
                    {card.sample.length > 0 ? card.sample.join(", ") : "No rows stored yet."}
                  </p>
                )}
                {outcome?.error && status.kind !== "failed" && status.kind !== "budget-stopped" ? (
                  <p className="mt-2 text-xs text-destructive">{outcome.error}</p>
                ) : null}
                {sampleOffNiche(card.sample, niche) > 0 ? (
                  <p className="mt-2 text-[13px] text-muted-foreground">
                    <span className="badge badge-medium">{offNicheLabel(sampleOffNiche(card.sample, niche), "keyword")}</span> in this sample.
                  </p>
                ) : null}
              </article>
            );
          })}
        </div>
      </section>
    </div>
  );
}

function sampleOffNiche(sample: string[], niche: ReturnType<typeof projectNiche>): number {
  if (!hasNicheContext(niche)) return 0;
  return sample.filter((keyword) => !textOverlapsNiche(keyword, niche)).length;
}
