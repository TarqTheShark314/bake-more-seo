import Link from "next/link";
import { getWorkspaceRuntime } from "@/server/loaders";
import { EmptyState } from "@/components/empty-state";
import { PageHeader } from "@/components/page-header";
import { SeverityCounts } from "@/components/severity-counts";
import { KpiStrip, Stat } from "@/components/stats";
import { formatPercent, formatTimestamp, formatUsd } from "@/lib/format";
import { resolveDataForSeoConfig } from "@/lib/dataforseo/config";
import { loadPortfolio } from "@/lib/reports/load";


export const metadata = { title: "Reports" };

export default async function ReportsPage() {
  const runtime = await getWorkspaceRuntime();
  const config = resolveDataForSeoConfig(process.env);
  const activeSource = config.mode === "live" ? "live" : "mock";
  const portfolio = await loadPortfolio(runtime.stores, new Date(), activeSource);
  const highIssues = portfolio.rows.reduce((sum, row) => sum + row.counts.bySeverity.high, 0);

  return (
    <div className="space-y-4">
      <PageHeader
        kicker="Portfolio"
        title="Client reports"
        description="Latest research activity, audit issues, and this month's API spend. Scheduled refreshes are cache-first and stay inside each project budget."
      />
      <KpiStrip>
        <Stat label="Projects" value={String(portfolio.account.projects)} note="Client projects only. Prospects is not in this count or the spend total." />
        <Stat
          label="Live spend"
          value={formatUsd(portfolio.account.liveSpendUsd, 2)}
          note={portfolio.account.mockSpendUsd > 0 ? `Simulated ${formatUsd(portfolio.account.mockSpendUsd, 2)} is not included` : `${formatPercent(portfolio.account.budgetUtilization)} of capped budgets`}
        />
        <Stat label="Cache hit rate" value={formatPercent(portfolio.account.cacheHitRate)} note={`${portfolio.account.cacheHits} hits this month`} />
        <Stat label="High audit issues" value={String(highIssues)} note="Latest completed crawl on each project" />
      </KpiStrip>
      {portfolio.prospects ? (
        <p className="text-sm text-muted-foreground">
          Prospects is not in the totals above: live {formatUsd(portfolio.prospects.liveSpendUsd)} · simulated {formatUsd(portfolio.prospects.mockSpendUsd)} · cap {portfolio.prospects.budgetUsd === null ? "none" : formatUsd(portfolio.prospects.budgetUsd, 2)}.
        </p>
      ) : null}
      <p className="lede">
        Open issues are counted on the latest crawl. High-severity rows in the table include every status.{" "}
        <Link href="/spend" className="link">
          Account spend
        </Link>
      </p>
      {portfolio.rows.length === 0 ? (
        <EmptyState
          title="No projects yet"
          description="Seed the portfolio or create a project. Seeding does not call DataForSEO."
          action={{ href: "/projects/new", label: "Create a project" }}
        />
      ) : (
        <div className="table-wrap">
          <table className="data-table min-w-[56rem]">
            <thead>
              <tr>
                <th scope="col">Client</th>
                <th scope="col" className="num">Spend</th>
                <th scope="col" className="num">Budget</th>
                <th scope="col">Audit issues</th>
                <th scope="col">Last research</th>
                <th scope="col">Last audit</th>
              </tr>
            </thead>
            <tbody>
              {portfolio.rows.map((row) => {
                const spent = row.summary.liveSpendUsd;
                return (
                  <tr key={row.project.id}>
                    <td>
                      <Link href={`/projects/${row.project.id}/report`} className="link font-medium">
                        {row.project.name}
                      </Link>
                      <span className="mt-0.5 block font-mono text-xs text-muted-foreground">{row.project.primaryDomain}</span>
                    </td>
                    <td className="num">{formatUsd(spent)}</td>
                    <td className="num">{formatPercent(row.utilization)}</td>
                    <td>
                      <SeverityCounts counts={row.counts} />
                      {row.audit ? <span className="mt-1 block text-xs text-muted-foreground">{row.counts.byStatus.open} open</span> : null}
                    </td>
                    <td className="font-mono text-xs">{formatTimestamp(row.lastResearchAt?.toISOString() ?? null)}</td>
                    <td className="font-mono text-xs">{formatTimestamp(row.audit?.finishedAt?.toISOString() ?? null)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
