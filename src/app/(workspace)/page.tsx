import Link from "next/link";
import { Suspense } from "react";
import { EmptyState } from "@/components/empty-state";
import { PageHeader } from "@/components/page-header";
import { PickProjectNudge } from "@/components/pick-project-nudge";
import { PortfolioDashboard } from "@/components/portfolio-dashboard";
import { ProjectDirectory } from "@/components/project-directory";
import { loadPortfolio } from "@/lib/portfolio/load";
import { averageSiteHealth, formatSiteHealth } from "@/lib/portfolio/metrics";
import { KpiStrip, Stat } from "@/components/stats";
import { formatPercent, formatUsd } from "@/lib/format";
import { resolveDataForSeoConfig } from "@/lib/dataforseo/config";
import { clientProjects } from "@/lib/projects/system";
import { rollupAccount } from "@/lib/reports/account";
import { loadMonthRollup, getWorkspaceRuntime } from "@/server/loaders";


export default async function HomePage() {
  const runtime = await getWorkspaceRuntime();
  const config = resolveDataForSeoConfig(process.env);
  const [listed, rollup] = await Promise.all([runtime.stores.projects.list(), loadMonthRollup()]);
  const projects = clientProjects(listed);
  const portfolio = await loadPortfolio(runtime.stores, projects);
  const active = config.mode === "live" ? "live" : "mock";
  const account = rollupAccount(projects, rollup, active);
  const lookups = account.cacheHits + account.vendorCalls;
  const siteHealth = averageSiteHealth(portfolio.map((row) => row.siteHealth.value));
  const unaudited = portfolio.filter((row) => row.siteHealth.value === null).length;

  return (
    <div className="space-y-4">
      <Suspense fallback={null}>
        <PickProjectNudge />
      </Suspense>
      <PageHeader
        title="Projects"
        description="One primary domain per client or own brand. Research and site audits stay on that project. API spend is counted against its monthly budget. Audits do not call DataForSEO."
        actions={
          <>
            <Link href="/prospects" className="btn btn-secondary">
              Prospects
            </Link>
            <Link href="/projects/import" className="btn btn-secondary">
              Import client pack
            </Link>
            <Link href="/projects/new" className="btn btn-primary">
              New project
            </Link>
          </>
        }
      />
      <KpiStrip>
        <Stat label="Projects" value={String(account.projects)} note="One primary domain each" />
        <Stat
          label="Site Health"
          value={formatSiteHealth(siteHealth)}
          note={siteHealth === null ? "Not audited" : unaudited > 0 ? `${unaudited} unaudited left out` : "Audited projects only"}
        />
        <Stat
          label="Live spend"
          value={formatUsd(account.liveSpendUsd, 2)}
          note={account.mockSpendUsd > 0 ? `Simulated ${formatUsd(account.mockSpendUsd, 2)} is not included` : account.budgetUsd > 0 ? `of ${formatUsd(account.budgetUsd, 2)} capped budgets` : "No capped budgets"}
        />
        <Stat
          label="Budget used"
          value={formatPercent(account.budgetUtilization)}
          note={account.uncappedProjects === 0 ? "Capped projects only" : `${account.uncappedProjects} uncapped left out`}
        />
        <Stat
          label="Cache hit rate"
          value={formatPercent(account.cacheHitRate)}
          note={lookups === 0 ? "No lookups this month" : `${account.cacheHits} hits this month`}
          win={account.avoidedSpendUsd > 0}
        />
      </KpiStrip>
      {portfolio.length > 0 ? (
        <PortfolioDashboard
          rows={portfolio}
          ledger={Object.fromEntries(
            projects.map((project) => {
              const summary = rollup.get(project.id);
              const spent = summary?.liveSpendUsd ?? 0;
              return [
                project.id,
                {
                  spent: formatUsd(spent, 2),
                  budget: project.monthlyApiBudgetUsd === null ? "No cap" : formatUsd(project.monthlyApiBudgetUsd, 2),
                },
              ];
            }),
          )}
        />
      ) : null}
      {projects.length === 0 ? (
        <EmptyState
          title="No projects yet"
          description="Create a project, or run the seed script for a demo that does not call the API."
          action={{ href: "/projects/new", label: "Create a project" }}
        />
      ) : (
        <ProjectDirectory
          rows={projects.map((project) => {
            const summary = rollup.get(project.id);
            const spent = summary?.liveSpendUsd ?? 0;
            return {
              id: project.id,
              name: project.name,
              primaryDomain: project.primaryDomain,
              competitors:
                project.competitorDomains.length === 0
                  ? "None"
                  : `${project.competitorDomains.length} competitor${project.competitorDomains.length === 1 ? "" : "s"}`,
              spent: formatUsd(spent, 2),
              budget: project.monthlyApiBudgetUsd === null ? "No cap" : formatUsd(project.monthlyApiBudgetUsd, 2),
            };
          })}
        />
      )}
    </div>
  );
}
