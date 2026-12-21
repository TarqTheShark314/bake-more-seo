import Link from "next/link";
import { getWorkspaceRuntime } from "@/server/loaders";
import { EmptyState } from "@/components/empty-state";
import { PageHeader } from "@/components/page-header";
import { KpiStrip, Stat } from "@/components/stats";
import { etMonthStart } from "@/lib/cache/ttl";
import { SPEND_WASTE_ALERT_USD } from "@/lib/cost/ledger";
import { roundUsd } from "@/lib/cost/money";
import { formatPercent, formatTimestamp, formatUsd } from "@/lib/format";
import { resolveDataForSeoConfig } from "@/lib/dataforseo/config";
import { projectUtilization } from "@/lib/reports/account";
import { loadPortfolio } from "@/lib/reports/load";


export const metadata = { title: "Account spend" };

export default async function AccountSpendPage() {
  const runtime = await getWorkspaceRuntime();
  const config = resolveDataForSeoConfig(process.env);
  const activeSource = config.mode === "live" ? "live" : "mock";
  const portfolio = await loadPortfolio(runtime.stores, new Date(), activeSource);
  const { account } = portfolio;
  const month = etMonthStart(new Date());
  const wasteByProject = await runtime.stores.spend.wasteByProject(month);
  const wastedTotal = roundUsd(portfolio.rows.reduce((sum, row) => sum + (wasteByProject.get(row.project.id) ?? 0), 0));
  const unconfirmedTotal = roundUsd(portfolio.rows.reduce((sum, row) => sum + (row.summary.unconfirmedUsd ?? 0), 0));
  const bySpend = [...portfolio.rows].sort((a, b) => b.summary.liveSpendUsd - a.summary.liveSpendUsd);
  const byWaste = [...portfolio.rows].sort(
    (a, b) => (wasteByProject.get(b.project.id) ?? 0) - (wasteByProject.get(a.project.id) ?? 0) || b.summary.liveSpendUsd - a.summary.liveSpendUsd,
  );

  return (
    <div className="space-y-4">
      <PageHeader
        kicker="Account"
        title="Spend this month"
        description={`Month-to-date ledger for client projects. Prospects has its own budget and is not in these totals. Cache hits cost ${formatUsd(0)}. Simulated spend does not count toward a live budget or toward flagged waste. An in-app alert fires when flagged live waste reaches ${formatUsd(SPEND_WASTE_ALERT_USD)}. Audits are not in this ledger.`}
      />
      <KpiStrip>
        <Stat label="Live API" value={formatUsd(account.liveSpendUsd)} note="Confirmed measured charges. This is not a reconciliation to the DataForSEO invoice. Failed unsent calls are $0." />
        <Stat label="Possibly billed (unconfirmed)" value={formatUsd(unconfirmedTotal)} note="Aborted after send, no measured cost. Not in the confirmed total. Still flagged as waste." />
        <Stat label="Reserved" value={formatUsd(account.reservedUsd)} note="In flight. Estimated, not billed. The budget guard also holds unconfirmed abort estimates." />
        <Stat label="Simulated API" value={formatUsd(account.mockSpendUsd)} note={config.mode === "live" ? "Mock rows only" : "Mock mode is on"} />
        <Stat
          label="Cache hit rate"
          value={formatPercent(account.cacheHitRate)}
          note={`${account.cacheHits} hits · ${account.vendorCalls} vendor calls · avoided ${formatUsd(account.avoidedSpendUsd)}`}
          win={account.avoidedSpendUsd > 0}
        />
        <Stat
          label="Budget used"
          value={formatPercent(account.budgetUtilization)}
          note={`${formatUsd(account.activeSpendUsd, 2)} of ${formatUsd(account.budgetUsd, 2)} capped · ${portfolio.budgetStops} budget stops`}
        />
        <Stat label="Flagged waste" value={formatUsd(wastedTotal)} note="Live abort, retry, and unsettled sends" />
      </KpiStrip>
      {portfolio.prospects ? (
        <p className="text-sm text-muted-foreground">
          Prospects, separate from the totals above: live {formatUsd(portfolio.prospects.liveSpendUsd)} · simulated {formatUsd(portfolio.prospects.mockSpendUsd)} · cap {portfolio.prospects.budgetUsd === null ? "none" : formatUsd(portfolio.prospects.budgetUsd, 2)}.
        </p>
      ) : null}
      <p className="lede">
        Eastern Time month starting {formatTimestamp(month.toISOString())}. {account.uncappedProjects === 0 ? "Every project has a budget." : `${account.uncappedProjects} project${account.uncappedProjects === 1 ? " has" : "s have"} no cap and ${account.uncappedProjects === 1 ? "is" : "are"} left out of the utilization denominator.`}{" "}
        <Link href="/reports" className="link">
          Portfolio report
        </Link>
      </p>
      {portfolio.rows.length === 0 ? (
        <EmptyState
          title="No projects yet"
          description="Create a project to start a monthly DataForSEO ledger. Seeding does not call the API."
          action={{ href: "/projects/new", label: "Create a project" }}
        />
      ) : (
        <>
        <h2 className="section-title">By spend</h2>
        <div className="table-wrap">
          <table className="data-table min-w-[52rem]">
            <thead>
              <tr>
                <th scope="col">Project</th>
                <th scope="col" className="num">Live</th>
                <th scope="col" className="num">Wasted</th>
                <th scope="col" className="num">Simulated</th>
                <th scope="col" className="num">Hits</th>
                <th scope="col" className="num">Vendor</th>
                <th scope="col" className="num">Budget</th>
                <th scope="col" className="num">Used</th>
                <th scope="col">Last research</th>
              </tr>
            </thead>
            <tbody>
              {bySpend.map((row) => {
                const used = projectUtilization(row.project.monthlyApiBudgetUsd, row.summary, activeSource);
                const wasted = wasteByProject.get(row.project.id) ?? 0;
                return (
                  <tr key={row.project.id}>
                    <td>
                      <Link href={`/projects/${row.project.id}/spend`} className="link font-medium">
                        {row.project.name}
                      </Link>
                      <span className="mt-0.5 block font-mono text-xs text-muted-foreground">{row.project.primaryDomain}</span>
                    </td>
                    <td className="num">{formatUsd(row.summary.liveSpendUsd)}</td>
                    <td className={`num ${wasted > 0 ? "text-destructive" : ""}`}>{formatUsd(wasted)}</td>
                    <td className="num">{formatUsd(row.summary.mockSpendUsd)}</td>
                    <td className="num">{row.summary.cacheHits}</td>
                    <td className="num">{row.summary.vendorCalls}</td>
                    <td className="num">{row.project.monthlyApiBudgetUsd === null ? "No cap" : formatUsd(row.project.monthlyApiBudgetUsd, 2)}</td>
                    <td className={`num ${used !== null && used >= 0.8 ? "text-destructive" : ""}`}>{formatPercent(used)}</td>
                    <td className="font-mono text-xs">{formatTimestamp(row.lastResearchAt?.toISOString() ?? null)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <h2 className="section-title">By wasted spend</h2>
        <div className="table-wrap">
          <table className="data-table min-w-[36rem]">
            <thead>
              <tr>
                <th scope="col">Project</th>
                <th scope="col" className="num">Wasted</th>
                <th scope="col" className="num">Live</th>
              </tr>
            </thead>
            <tbody>
              {byWaste.map((row) => {
                const wasted = wasteByProject.get(row.project.id) ?? 0;
                return (
                  <tr key={row.project.id}>
                    <td>
                      <Link href={`/projects/${row.project.id}/spend`} className="link font-medium">
                        {row.project.name}
                      </Link>
                    </td>
                    <td className={`num ${wasted > 0 ? "text-destructive" : ""}`}>{formatUsd(wasted)}</td>
                    <td className="num">{formatUsd(row.summary.liveSpendUsd)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        </>
      )}
    </div>
  );
}
