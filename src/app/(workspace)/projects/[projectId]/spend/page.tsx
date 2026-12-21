import Link from "next/link";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth/guard";
import { EmptyState } from "@/components/empty-state";
import { PageHeader } from "@/components/page-header";
import { KpiStrip, Stat } from "@/components/stats";
import { endpointLabel, etMonthStart } from "@/lib/cache/ttl";
import { flagLabel, SPEND_WASTE_ALERT_USD } from "@/lib/cost/ledger";
import { spendActualKind } from "@/lib/cost/money";
import { formatTimestamp, formatUsd } from "@/lib/format";
import { getWorkspaceRuntime, loadProject } from "@/server/loaders";
import { isUuid } from "@/server/runtime";

export const metadata = { title: "Spend" };

function actualCostLabel(row: { costUsd: number | null; costState?: string; status?: string | null; error: string | null; cacheHit: boolean }): string {
  const kind = spendActualKind(row);
  if (kind === "amount" && row.costUsd != null) return formatUsd(row.costUsd);
  if (kind === "zero") return formatUsd(0);
  if (kind === "may-have-been-billed") return "possibly billed (unconfirmed)";
  if (kind === "unknown") return "estimated, cost not returned";
  return "—";
}

export default async function ProjectSpendPage({
  params,
  searchParams,
}: {
  params: Promise<{ projectId: string }>;
  searchParams: Promise<{ period?: string }>;
}) {
  await requireUser();
  const { projectId } = await params;
  const query = await searchParams;
  if (!isUuid(projectId)) notFound();
  const project = await loadProject(projectId);
  if (!project) notFound();
  const runtime = await getWorkspaceRuntime();
  const month = etMonthStart(new Date());
  const period = query.period === "all" ? "all" : "month";
  const [rows, totals] = await Promise.all([
    runtime.stores.spend.list(projectId, 200),
    runtime.stores.spend.monthTotals(projectId, month),
  ]);
  const visible = period === "all" ? rows : rows.filter((row) => row.createdAt.getTime() >= month.getTime());
  const providers = totals.providers;

  return (
    <div className="space-y-4">
      <PageHeader
        kicker={`${project.name} / Spend`}
        title="Spend"
        description={`Ledger for ${project.primaryDomain}. Simulated rows stay out of the live total and out of flagged waste. An in-app alert fires when flagged live waste this month reaches ${formatUsd(SPEND_WASTE_ALERT_USD)}.`}
        actions={
          <p className="flex gap-3 text-sm">
            <Link href={`/projects/${project.id}/spend`} className={period === "month" ? "link font-medium" : "link"}>
              This month
            </Link>
            <Link href={`/projects/${project.id}/spend?period=all`} className={period === "all" ? "link font-medium" : "link"}>
              Recent
            </Link>
          </p>
        }
      />
      <KpiStrip>
        <Stat label="Live" value={formatUsd(totals.liveUsd)} note="Confirmed measured charges for the Eastern month. This is not a reconciliation to the DataForSEO invoice. Failed calls that never left are $0." />
        <Stat label="Possibly billed (unconfirmed)" value={formatUsd(totals.unconfirmedUsd)} note="Aborted after send, no measured cost. Not in the confirmed total. Still flagged." />
        <Stat label="Reserved" value={formatUsd(totals.reservedUsd)} note="In flight. Estimated, not billed. The budget guard still holds unconfirmed estimates." />
        <Stat label="Flagged waste" value={formatUsd(totals.wastedUsd)} note="Abort, retry, and unsettled sends" />
        <Stat label="Cache hits" value={String(totals.cacheHits)} note="Eastern month" />
      </KpiStrip>
      {providers.length === 0 ? (
        <p className="text-sm text-muted-foreground">No live provider charges in this period.</p>
      ) : (
        <div className="table-wrap">
          <table className="data-table min-w-[28rem]">
            <thead>
              <tr>
                <th scope="col">Provider</th>
                <th scope="col" className="num">Live</th>
              </tr>
            </thead>
            <tbody>
              {providers.map((row) => (
                <tr key={row.provider}>
                  <td className="font-mono text-xs">{row.provider}</td>
                  <td className="num">{formatUsd(row.liveUsd)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {visible.length === 0 ? (
        <EmptyState title="No spend rows" description="A paid call or a cache hit writes a row here. Seeding does not call the API." />
      ) : (
        <div className="table-wrap">
          <table className="data-table min-w-[64rem]">
            <thead>
              <tr>
                <th scope="col">When</th>
                <th scope="col">Provider</th>
                <th scope="col">Action</th>
                <th scope="col">Status</th>
                <th scope="col">Cost state</th>
                <th scope="col">Flag</th>
                <th scope="col" className="num">Estimated</th>
                <th scope="col" className="num">Actual</th>
                <th scope="col">Error</th>
                <th scope="col">Run</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((row) => {
                const flagged = row.source === "live" && row.flag;
                return (
                  <tr key={row.id} className={flagged ? "text-destructive" : undefined}>
                    <td className="font-mono text-xs">{formatTimestamp(row.createdAt.toISOString())}</td>
                    <td className="font-mono text-xs">{row.provider ?? "dataforseo"}</td>
                    <td>{endpointLabel(row.endpoint)}</td>
                    <td className="font-mono text-xs">{row.status ?? (row.cacheHit ? "cached-hit" : row.error ? "failed" : "ok")}</td>
                    <td className="font-mono text-xs">{row.costState}</td>
                    <td>{row.flag ? flagLabel(row.flag) : ""}</td>
                    <td className="num">{formatUsd(row.estimatedCostUsd)}</td>
                    <td className="num">{actualCostLabel(row)}</td>
                    <td className="max-w-xs truncate text-xs">{row.error ?? ""}</td>
                    <td className="font-mono text-xs">{row.runId ?? ""}</td>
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
