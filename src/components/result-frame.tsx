import { EmptyState } from "@/components/empty-state";
import { describeParams } from "@/lib/research/describe";
import { formatTimestamp, formatUsd } from "@/lib/format";
import type { QueryOutcome } from "@/lib/research/outcome";
import { describeQueryStatus, outcomeEmptyCopy, outcomeShowsRows, queryStatusBadgeClass } from "@/lib/research/status";

export function QueryStatusLine({ outcome }: { outcome: QueryOutcome<unknown> }) {
  const status = describeQueryStatus(outcome);
  return (
    <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
      <span className={queryStatusBadgeClass(status.kind)}>{status.label}</span>
      {outcome.dataSource === "mock" && status.kind !== "mock" ? <span>Simulated</span> : null}
      {outcome.dataSource === "live" ? <span>Live data</span> : null}
      {outcome.snapshotNote ? <span>{outcome.snapshotNote}</span> : null}
      {outcome.fetchedAt ? (
        <>
          <span>Fetched {formatTimestamp(outcome.fetchedAt)}</span>
          <span>Expires {formatTimestamp(outcome.expiresAt)}</span>
        </>
      ) : (
        <span>No stored snapshot</span>
      )}
      {outcome.estimatedCostUsd > 0 ? <span>Estimate {formatUsd(outcome.estimatedCostUsd)}</span> : null}
      {outcome.fetchedAt ? <span>Actual {formatUsd(outcome.fetchedCostUsd)}</span> : null}
      {outcome.recorded ? <span>This run {formatUsd(outcome.costUsd)}</span> : null}
    </div>
  );
}

/** Card chrome only when rows exist, so an empty ResultFrame is not a card inside a card. */
export function ResultSection({
  title,
  lede,
  outcome,
  children,
}: {
  title?: string;
  lede?: string;
  outcome: QueryOutcome<unknown> | null;
  children: React.ReactNode;
}) {
  const hasRows = outcomeShowsRows(outcome);
  if (!hasRows) return children;
  return (
    <section className="card space-y-3 p-5">
      {title ? <h2 className="section-title">{title}</h2> : null}
      {lede ? <p className="lede">{lede}</p> : null}
      {children}
    </section>
  );
}

export function ResultFrame({
  outcome,
  pending,
  emptyTitle,
  emptyBody,
  children,
}: {
  outcome: QueryOutcome<unknown> | null;
  pending: boolean;
  emptyTitle: string;
  emptyBody: string;
  children: React.ReactNode;
}) {
  const hasRows = outcomeShowsRows(outcome);
  const empty = outcomeEmptyCopy(hasRows || !outcome ? outcome : { ...outcome, rows: [] }, { title: emptyTitle, body: emptyBody });
  return (
    <div aria-busy={pending} className="space-y-3">
      {pending ? (
        <p role="status" className="alert alert-info">
          Working… a cache miss calls the vendor once. This does not retry a failed paid call.
        </p>
      ) : null}
      {outcome?.error ? (
        <p role="alert" className="alert alert-error">
          {outcome.stale && hasRows ? `Showing the last good result. ${outcome.error}` : outcome.error}
        </p>
      ) : null}
      {outcome && outcome.stale && !outcome.error ? (
        <p role="status" className="alert alert-note">
          This result is older than its refresh window (expires {formatTimestamp(outcome.expiresAt)}). Run again for a fresh pull.
        </p>
      ) : null}
      {outcome ? <QueryStatusLine outcome={outcome} /> : null}
      {outcome ? <p className="text-[13px] text-muted-foreground">{describeParams(outcome.params)}</p> : null}
      {hasRows ? (
        children
      ) : !pending && empty ? (
        <EmptyState title={empty.title} description={empty.body} />
      ) : null}
      {outcome?.meta.totalCount !== null && outcome?.meta.totalCount !== undefined && hasRows ? (
        <p className="text-xs text-muted-foreground">
          Showing {outcome.rows.length.toLocaleString("en-US")}
          {outcome.meta.totalCount > outcome.rows.length ? ` of ${outcome.meta.totalCount.toLocaleString("en-US")}` : ""} rows.
        </p>
      ) : null}
    </div>
  );
}
