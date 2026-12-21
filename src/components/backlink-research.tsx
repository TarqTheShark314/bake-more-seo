"use client";

import { useActionState } from "react";
import { runBacklinkCheckAction, type BacklinkActionState } from "@/app/actions/backlinks";
import { EmptyState } from "@/components/empty-state";
import { MarketFields, RunButton } from "@/components/market-fields";
import { ResultFrame, ResultSection } from "@/components/result-frame";
import { KpiStrip, Stat } from "@/components/stats";
import { BacklinksTable, ReferringDomainsTable } from "@/components/tables";
import { quoteBacklinksForm } from "@/lib/cost/button-quote";
import { LIMITS } from "@/lib/dataforseo/tasks";
import type { BacklinkRow, BacklinkSummaryRow, ReferringDomainRow } from "@/lib/dataforseo/types";
import { formatCount, formatUsd } from "@/lib/format";
import type { QueryOutcome } from "@/lib/research/outcome";

const LINK_RANK_TITLE = "DataForSEO 0–100 — not Semrush Authority Score";

export function BacklinkResearch({
  projectId,
  scope = "project",
  initialTarget,
  initialLimit,
  summary,
  referring,
  links,
}: {
  projectId: string;
  scope?: "project" | "prospect";
  initialTarget: string;
  initialLimit?: number | null;
  summary: QueryOutcome<BacklinkSummaryRow> | null;
  referring: QueryOutcome<ReferringDomainRow> | null;
  links: QueryOutcome<BacklinkRow> | null;
}) {
  const initial: BacklinkActionState = { error: null, target: initialTarget, summary, referring, links };
  const [state, action, pending] = useActionState(runBacklinkCheckAction, initial);
  const started = Boolean(state.summary || state.referring || state.links);
  const row = state.summary?.rows[0];
  const summaryBlocked = Boolean(state.summary && state.summary.error && state.summary.rows.length === 0);

  return (
    <div className="space-y-8">
      <form action={action} className="card space-y-3 p-5">
        <header>
          <h2 className="section-title">Backlinks</h2>
          <p className="lede">Link rank is 0–100 (DataForSEO). Not the same as Semrush Authority Score. Cached 14 days.</p>
        </header>
        <input type="hidden" name="projectId" value={projectId} />
        <label className="block text-sm">
          <span className="label">Domain or page</span>
          <input
            key={state.target}
            name="target"
            defaultValue={state.target}
            className="input max-w-xl font-mono"
            placeholder="example.com or https://example.com/page"
          />
        </label>
        <MarketFields showMarket={false} limitDefault={LIMITS.backlinks.default} limitMax={LIMITS.backlinks.max} initialLimit={initialLimit ?? undefined} />
        <RunButton pending={pending} label="Check backlinks" quote={quoteBacklinksForm} />
        {state.error ? (
          <p role="alert" className="alert alert-error">
            {state.error}
          </p>
        ) : null}
      </form>

      {!started ? (
        <EmptyState
          title="No backlink check yet"
          description={
            scope === "prospect"
              ? "Enter a domain or a page and run the check. Results stay on the Prospects budget."
              : "Enter a domain or a page and run the check. Results stay on this project’s cache."
          }
        />
      ) : (
        <>
          {summaryBlocked ? (
            <p role="alert" className="alert alert-error">
              {state.summary?.error}
            </p>
          ) : row ? (
            <KpiStrip>
              <Stat label="Referring domains" value={formatCount(row.referringDomains)} note={row.referringMainDomains === null ? "Includes subdomains" : `${formatCount(row.referringMainDomains)} root domains, included above`} />
              <Stat label="Backlinks" value={formatCount(row.backlinks)} note={[row.brokenBacklinks == null ? null : `${formatCount(row.brokenBacklinks)} broken`, row.nofollowBacklinks == null ? null : `${formatCount(row.nofollowBacklinks)} nofollow`].filter(Boolean).join(" · ") || undefined} />
              {row.referringIps != null ? <Stat label="Referring IPs" value={formatCount(row.referringIps)} note="Stored summary field" /> : null}
              <Stat label="Link rank" title={LINK_RANK_TITLE} value={formatCount(row.rank)} />
              <Stat label="Spam" title="Backlink spam score" value={formatCount(row.backlinksSpamScore)} note={row.targetSpamScore === null ? undefined : `Page average ${formatCount(row.targetSpamScore)}`} />
            </KpiStrip>
          ) : null}
          {state.summary ? (
            <p className="font-mono text-xs text-muted-foreground">
              Summary call {state.summary.dataSource === "mock" ? "simulated" : "stored"} cost {formatUsd(state.summary.fetchedCostUsd)}. Referring domains and linking pages are separate calls.
            </p>
          ) : null}
          {!row && !summaryBlocked ? (
            <EmptyState title="No summary yet" description="Run the check to load referring domains and backlink counts." />
          ) : null}

          <ResultSection title="Referring domains" lede={referringLede(row, state.referring?.rows.length ?? 0)} outcome={state.referring}>
            <ResultFrame outcome={state.referring} pending={pending} emptyTitle="No referring domains yet" emptyBody="Run the check to list the strongest referring domains.">
              <ReferringDomainsTable rows={state.referring?.rows ?? []} />
            </ResultFrame>
          </ResultSection>

          <ResultSection title="Linking pages" lede={linkingLede(row, state.links?.rows.length ?? 0)} outcome={state.links}>
            <ResultFrame outcome={state.links} pending={pending} emptyTitle="No linking pages yet" emptyBody="Run the check to list pages that link here.">
              <BacklinksTable rows={state.links?.rows ?? []} />
            </ResultFrame>
          </ResultSection>
        </>
      )}
    </div>
  );
}

function referringLede(summary: { referringDomains: number | null; referringMainDomains: number | null } | undefined, shown: number): string {
  if (!summary || summary.referringDomains === null) {
    return `Showing ${shown.toLocaleString("en-US")} referring domains, including subdomains. This is the stored page, not the full profile.`;
  }
  const root = summary.referringMainDomains === null ? "" : ` ${summary.referringMainDomains.toLocaleString("en-US")} of those are root domains.`;
  return `Showing ${shown.toLocaleString("en-US")} of ${summary.referringDomains.toLocaleString("en-US")} referring domains, including subdomains.${root} The row count is the stored page, not every referring domain.`;
}

function linkingLede(summary: { backlinks: number | null } | undefined, shown: number): string {
  const total = summary?.backlinks === null || summary?.backlinks === undefined ? "" : ` The summary counts ${summary.backlinks.toLocaleString("en-US")} backlinks, which is every link, not this list.`;
  return `Showing ${shown.toLocaleString("en-US")} linking pages. A domain can appear more than once.${total}`;
}
