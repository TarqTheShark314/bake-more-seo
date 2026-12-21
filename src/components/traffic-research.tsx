"use client";

import { useActionState } from "react";
import { runTrafficLookupAction, type TrafficActionState } from "@/app/actions/traffic";
import { MarketFields, RunButton } from "@/components/market-fields";
import { ResultFrame, ResultSection } from "@/components/result-frame";
import { KpiStrip, Stat } from "@/components/stats";
import { TrafficTable } from "@/components/tables";
import type { TrafficRow } from "@/lib/dataforseo/types";
import { quoteTrafficForm } from "@/lib/cost/button-quote";
import { formatCount, formatDecimal } from "@/lib/format";
import type { QueryOutcome } from "@/lib/research/outcome";

export function TrafficResearch({
  projectId,
  mode,
  primary,
  competitors,
  marketKey,
  includeCompetitors,
  extraDomain,
  prospectDomain,
  compareDomain,
  outcome,
  legacy = null,
  legacyNote = null,
  scopeNote = null,
}: {
  projectId: string;
  mode: "project" | "prospect";
  primary: string;
  competitors: string[];
  marketKey: string;
  includeCompetitors: boolean;
  extraDomain: string;
  prospectDomain: string;
  compareDomain: string;
  outcome: QueryOutcome<TrafficRow> | null;
  legacy?: QueryOutcome<TrafficRow> | null;
  legacyNote?: string | null;
  scopeNote?: string | null;
}) {
  const initial: TrafficActionState = {
    error: null,
    targets: outcome?.rows.map((row) => row.target) ?? [],
    includeCompetitors,
    extraDomain,
    prospectDomain,
    compareDomain,
    outcome,
  };
  const [state, action, pending] = useActionState(runTrafficLookupAction, initial);
  const focus = mode === "project" ? primary : state.prospectDomain;
  const focusRow = state.outcome?.rows.find((row) => row.target === focus) ?? state.outcome?.rows[0];

  return (
    <div className="space-y-8">
      <form action={action} className="card space-y-3 p-5">
        <header>
          <h2 className="section-title">Traffic</h2>
          <p className="lede">
            {mode === "project"
              ? "Estimated organic and paid search traffic for this domain. Include saved competitors, or add one more domain. Cached for 14 days."
              : "Estimated organic and paid search traffic for a domain you type. Add a second domain to compare. Cached for 14 days on the Prospects budget."}
          </p>
        </header>
        <input type="hidden" name="projectId" value={projectId} />
        <input type="hidden" name="scope" value={mode} />
        {mode === "prospect" ? (
          <div className="flex flex-wrap gap-3">
            <label className="block text-sm">
              <span className="label">Domain</span>
              <input key={`prospect-${state.prospectDomain}`} name="prospectDomain" defaultValue={state.prospectDomain} className="input w-72 font-mono" placeholder="example.com" />
            </label>
            <label className="block text-sm">
              <span className="label">Compare with</span>
              <input key={`compare-${state.compareDomain}`} name="compareDomain" defaultValue={state.compareDomain} className="input w-72 font-mono" placeholder="optional" />
            </label>
          </div>
        ) : (
          <div className="space-y-3">
            {competitors.length > 0 ? (
              <label className="flex items-center gap-2 text-sm">
                <input key={String(state.includeCompetitors)} type="checkbox" name="includeCompetitors" defaultChecked={state.includeCompetitors} />
                Include saved competitors
              </label>
            ) : (
              <p className="text-[13px] text-muted-foreground">No competitors are saved on this project. The estimate uses the primary domain.</p>
            )}
            <label className="block text-sm">
              <span className="label">Another domain</span>
              <input key={state.extraDomain} name="extraDomain" defaultValue={state.extraDomain} className="input w-72 font-mono" placeholder="optional" />
            </label>
          </div>
        )}
        <MarketFields initialMarket={marketKey} />
        <RunButton pending={pending} label="Estimate traffic" quote={(form) => quoteTrafficForm(form, { mode, primary, competitors })} />
        {state.error ? (
          <p role="alert" className="alert alert-error">
            {state.error}
          </p>
        ) : null}
      </form>

      {focusRow ? (
        <KpiStrip>
          <Stat label="Est. organic" value={formatDecimal(focusRow.organicEtv, 0)} note={focusRow.target} />
          <Stat label="Organic keywords" value={formatCount(focusRow.organicCount)} />
          <Stat label="Est. paid" value={formatDecimal(focusRow.paidEtv, 0)} />
          <Stat label="Paid keywords" value={formatCount(focusRow.paidCount)} />
        </KpiStrip>
      ) : null}

      {legacy && legacyNote ? (
        <section className="card space-y-3 p-5">
          <h2 className="section-title">Saved comparison</h2>
          <p className="alert alert-note">{legacyNote} It is not the current competitor set. Opening this page does not run a new estimate.</p>
          <p className="font-mono text-xs text-muted-foreground">Fetched {legacy.fetchedAt ?? "—"} · {legacy.dataSource === "mock" ? "simulated" : legacy.dataSource ?? "stored"}</p>
          <TrafficTable rows={legacy.rows} primary={mode === "project" ? primary : ""} foreignDomains={legacy.rows.map((row) => row.target).filter((target) => target !== primary && !competitors.includes(target))} />
        </section>
      ) : null}
      <ResultSection title="Results" outcome={state.outcome}>
        <ResultFrame
          outcome={state.outcome}
          pending={pending}
          emptyTitle={legacy ? "No estimate for the current competitors" : "No traffic estimate yet"}
          emptyBody={legacy ? "A saved estimate is kept above. It is not the current competitor set." : "Run the estimate to see organic and paid traffic."}
        >
          {scopeNote ? <p className="text-sm">{scopeNote}</p> : null}
          <TrafficTable rows={state.outcome?.rows ?? []} primary={mode === "project" ? primary : ""} />
        </ResultFrame>
      </ResultSection>
    </div>
  );
}
