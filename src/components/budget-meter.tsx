import Link from "next/link";
import { formatUsd } from "@/lib/format";
import type { SpendSummary } from "@/lib/cost/money";

export function BudgetMeter({
  projectId,
  budgetUsd,
  summary,
  activeSource: _activeSource,
}: {
  projectId: string;
  budgetUsd: number | null;
  summary: SpendSummary;
  activeSource: "live" | "mock";
}) {
  const spent = summary.liveSpendUsd;
  const simulated = summary.mockSpendUsd;
  const ratio = budgetUsd && budgetUsd > 0 ? Math.min(spent / budgetUsd, 1) : 0;
  const over = budgetUsd !== null && spent > budgetUsd;
  const percent = budgetUsd ? Math.round(ratio * 100) : 0;
  return (
    <div className="card p-4">
      <div className="flex items-baseline justify-between gap-3">
        <p className="text-[13px] text-muted-foreground">Live spend this month{simulated > 0 ? ` · simulated ${formatUsd(simulated)} is not included` : ""}</p>
        <p className="num text-foreground">
          {formatUsd(spent)}
          {budgetUsd !== null ? <span className="text-muted-foreground"> / {formatUsd(budgetUsd, 2)}</span> : <span className="text-muted-foreground"> · no cap</span>}
        </p>
      </div>
      <div
        className={`meter mt-3 ${over ? "is-over" : ""}`}
        role={budgetUsd !== null ? "progressbar" : undefined}
        aria-valuemin={budgetUsd !== null ? 0 : undefined}
        aria-valuemax={budgetUsd ?? undefined}
        aria-valuenow={budgetUsd !== null ? spent : undefined}
        aria-label="Live spend this month"
      >
        <span style={{ width: budgetUsd ? `${percent}%` : "0%" }} />
      </div>
      {budgetUsd === null ? (
        <p className="mt-2 text-[13px] text-foreground">No monthly budget is set, so live calls are uncapped. Add one on the edit page.</p>
      ) : null}
      <p className="mt-2 text-xs text-muted-foreground">
        {summary.avoidedSpendUsd > 0 ? <span className="win-dot" aria-hidden /> : null}
        {summary.cacheHits} cache hit{summary.cacheHits === 1 ? "" : "s"} · avoided about {formatUsd(summary.avoidedSpendUsd)}
      </p>
      {(summary.unconfirmedUsd ?? 0) > 0 ? (
        <p className="mt-2 text-xs text-muted-foreground">Possibly billed (unconfirmed) {formatUsd(summary.unconfirmedUsd ?? 0)}. Not in the confirmed total, and not a match to the vendor balance. Still flagged on the spend page.</p>
      ) : null}
      <p className="mt-2 text-xs">
        <Link href={`/projects/${projectId}/spend`} className="link">
          View spend ledger
        </Link>
      </p>
    </div>
  );
}
