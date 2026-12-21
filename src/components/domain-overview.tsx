"use client";

import { useActionState } from "react";
import { runDomainOverviewAction, type DomainActionState } from "@/app/actions/domain";
import { EmptyState } from "@/components/empty-state";
import { MarketFields, RunButton } from "@/components/market-fields";
import { PagedRows } from "@/components/paged-rows";
import { QueryStatusLine, ResultFrame, ResultSection } from "@/components/result-frame";
import { outcomeEmptyCopy } from "@/lib/research/status";
import { KpiStrip, Stat } from "@/components/stats";
import { DomainHistoryTable, RankedTable, RelevantPagesTable } from "@/components/tables";
import type { DomainHistoryRow, DomainOverviewRow, RankedKeywordRow, RelevantPageRow } from "@/lib/dataforseo/types";
import { domainOverviewGuardUsd } from "@/lib/cost/button-quote";
import { formatCount, formatDecimal, formatUsd } from "@/lib/format";
import { historyScopeLabel, top3Count, yearOverYearLabel } from "@/lib/research/domain-display";
import type { QueryOutcome } from "@/lib/research/outcome";

export function DomainOverview({
  projectId,
  scope = "project",
  initialTarget,
  marketKey,
  overview,
  history,
  pages,
  keywords,
}: {
  projectId: string;
  scope?: "project" | "prospect";
  initialTarget: string;
  marketKey: string;
  overview: QueryOutcome<DomainOverviewRow> | null;
  history: QueryOutcome<DomainHistoryRow> | null;
  pages: QueryOutcome<RelevantPageRow> | null;
  keywords: QueryOutcome<RankedKeywordRow> | null;
}) {
  const initial: DomainActionState = { error: null, target: initialTarget, overview, history, pages, keywords };
  const [state, action, pending] = useActionState(runDomainOverviewAction, initial);
  const summary = state.overview?.rows[0];
  const started = Boolean(state.overview || state.history || state.pages || state.keywords);
  const cacheLine = scope === "prospect" ? "Results stay on the Prospects budget." : "Results stay on this project’s cache.";
  const overviewEmpty = outcomeEmptyCopy(state.overview, {
    title: "No domain overview yet",
    body: `Enter a domain and run the lookup. ${cacheLine}`,
  });
  const historyEmpty = outcomeEmptyCopy(state.history, {
    title: "No history for this domain yet",
    body: "Run the domain overview to load at least twelve months, including the same month last year.",
  });

  return (
    <div className="space-y-8">
      <form action={action} className="card space-y-3 p-5">
        <input type="hidden" name="projectId" value={projectId} />
        <label className="block text-sm">
          <span className="label">
            Domain
            {state.target === "rival.example" ? <span className="badge badge-neutral ml-2">Example (simulated)</span> : null}
          </span>
          <input key={state.target} name="target" defaultValue={state.target} className="input max-w-md font-mono" placeholder="example.com" />
        </label>
        <MarketFields initialMarket={marketKey} />
        <RunButton pending={pending} label="Run domain overview" quote={() => domainOverviewGuardUsd()} />
        {state.error ? (
          <p role="alert" className="alert alert-error">
            {state.error}
          </p>
        ) : null}
      </form>

      {state.overview?.error ? (
        <p role="alert" className="alert alert-error">
          {state.overview.rows.length > 0 ? `Showing the last good result. ${state.overview.error}` : state.overview.error}
        </p>
      ) : null}
      {state.overview ? <QueryStatusLine outcome={state.overview} /> : null}
      {!started ? (
        pending ? (
          <p role="status" className="alert alert-info">
            Working… a cache miss calls the vendor once. This does not retry a failed paid call.
          </p>
        ) : overviewEmpty ? (
          <EmptyState title={overviewEmpty.title} description={overviewEmpty.body} />
        ) : null
      ) : (
        <>
          {state.overview && state.overview.rows.length > 0 ? (
            <KpiStrip>
              <Stat label="Organic keywords" value={formatCount(summary?.organicCount)} note="Current overview snapshot" />
              <Stat label="Estimated organic traffic" value={formatDecimal(summary?.organicEtv, 0)} note="Current overview snapshot" />
              {summary?.organicEstimatedCost != null ? (
                <Stat label="Organic traffic cost" value={formatUsd(summary.organicEstimatedCost, 0)} note="DataForSEO estimated paid traffic cost, in USD. Not a Semrush figure." />
              ) : null}
              <Stat label="Top 3" value={formatCount(top3Count(summary))} />
              <Stat label="Positions 4–10" value={formatCount(summary?.organicPos4_10)} />
              <Stat label="Positions 11–20" value={formatCount(summary?.organicPos11_20)} />
            </KpiStrip>
          ) : !pending && overviewEmpty ? (
            <EmptyState title={overviewEmpty.title} description={overviewEmpty.body} />
          ) : null}

          {state.history && state.history.rows.length > 0 ? (
            <section className="card space-y-3 p-5">
              <h2 className="section-title">{historyScopeLabel(state.history.rows)}</h2>
              <p className="text-sm text-muted-foreground">{yearOverYearLabel(state.history.rows)} Each row is that month, not the current overview above.</p>
              {state.history.error ? (
                <p role="alert" className="alert alert-error">
                  {`Showing the last good result. ${state.history.error}`}
                </p>
              ) : null}
              <QueryStatusLine outcome={state.history} />
              <DomainHistoryTable rows={state.history.rows} />
            </section>
          ) : (
            <>
              {state.history?.error ? (
                <p role="alert" className="alert alert-error">
                  {state.history.error}
                </p>
              ) : null}
              {state.history ? <QueryStatusLine outcome={state.history} /> : null}
              {!pending && historyEmpty ? <EmptyState title={historyEmpty.title} description={historyEmpty.body} /> : null}
            </>
          )}

          <ResultSection title="Top pages" outcome={state.pages}>
            <ResultFrame outcome={state.pages} pending={pending} emptyTitle="No pages yet" emptyBody="Run the domain overview to list the top pages.">
              <PagedRows rows={state.pages?.rows ?? []} pageSize={50}>
                {(page) => <RelevantPagesTable rows={page} />}
              </PagedRows>
            </ResultFrame>
          </ResultSection>

          <ResultSection title="Top keywords" outcome={state.keywords}>
            <ResultFrame outcome={state.keywords} pending={pending} emptyTitle="No keywords yet" emptyBody="Run the domain overview to list ranked keywords.">
              <PagedRows rows={state.keywords?.rows ?? []} pageSize={50}>
                {(page) => <RankedTable rows={page} />}
              </PagedRows>
            </ResultFrame>
          </ResultSection>
        </>
      )}
    </div>
  );
}
