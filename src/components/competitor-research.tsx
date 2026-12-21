"use client";

import Link from "next/link";
import { useActionState, useState } from "react";
import { runKeywordGapAction, saveKeywordGapAction, type GapActionState } from "@/app/actions/keyword-gap";
import { runOverlapAction } from "@/app/actions/research";
import { MarketFields, RunButton } from "@/components/market-fields";
import { NicheKeywordList } from "@/components/off-niche";
import { PagedRows } from "@/components/paged-rows";
import { ResultFrame } from "@/components/result-frame";
import { GapTable, IntersectionTable, TrafficTable } from "@/components/tables";
import type { IntersectionRow, TrafficRow } from "@/lib/dataforseo/types";
import { projectNiche, type ProjectNiche } from "@/lib/projects/niche";
import type { QueryOutcome } from "@/lib/research/outcome";
import { quoteGapForm, quoteOverlapForm } from "@/lib/cost/button-quote";
import { LIMITS } from "@/lib/dataforseo/tasks";

export function CompetitorResearch({
  projectId,
  primary,
  competitors,
  overlap,
  gap,
  checkedCompetitors,
  gapScopeNote = null,
  legacyGap = null,
  traffic,
  trafficScopeNote = null,
  trafficNote = null,
  seedKeywords = [],
  businessSummary = null,
  catalogPhrases = [],
}: {
  projectId: string;
  primary: string;
  competitors: string[];
  overlap: QueryOutcome<IntersectionRow> | null;
  gap: GapActionState;
  checkedCompetitors?: string[];
  gapScopeNote?: string | null;
  legacyGap?: { note: string; runId: string; createdAt: string } | null;
  traffic: QueryOutcome<TrafficRow> | null;
  trafficScopeNote?: string | null;
  trafficNote?: string | null;
  seedKeywords?: string[];
  businessSummary?: string | null;
  catalogPhrases?: readonly string[];
}) {
  const niche = projectNiche({ seedKeywords, businessSummary, catalogPhrases });
  return (
    <div className="space-y-10">
      <TrafficPanel projectId={projectId} primary={primary} initial={traffic} scopeNote={trafficScopeNote} note={trafficNote} />
      <OverlapPanel projectId={projectId} primary={primary} competitors={competitors} initial={overlap} niche={niche} />
      <GapPanel projectId={projectId} primary={primary} competitors={competitors} initial={gap} niche={niche} checkedCompetitors={checkedCompetitors} scopeNote={gapScopeNote} legacy={legacyGap} />
    </div>
  );
}

function CompetitorSelect({ competitors }: { competitors: string[] }) {
  const [competitor, setCompetitor] = useState(competitors[0] ?? "");
  return (
    <label className="text-sm">
      <span className="label">Competitor</span>
      <select
        name="competitor"
        value={competitor}
        onChange={(event) => setCompetitor(event.target.value)}
        className="select w-auto min-w-48"
      >
        {competitors.map((domain) => (
          <option key={domain} value={domain}>
            {domain}
          </option>
        ))}
      </select>
    </label>
  );
}

function TrafficPanel({ projectId, primary, initial, scopeNote, note }: { projectId: string; primary: string; initial: QueryOutcome<TrafficRow> | null; scopeNote?: string | null; note?: string | null }) {
  const hasRows = Boolean(initial && initial.rows.length > 0);
  return (
    <section className="card space-y-3 p-5">
      <header>
        <h2 className="section-title">Compare traffic</h2>
        <p className="lede">Estimated organic and paid traffic for the primary domain and every saved competitor. Cached for 14 days.</p>
      </header>
      <Link href={`/projects/${projectId}/traffic`} className="btn btn-secondary">
        Open Traffic
      </Link>
      {hasRows ? (
        <ResultFrame outcome={initial} pending={false} emptyTitle="No traffic compare yet" emptyBody="Open Traffic to estimate this domain and saved competitors.">
          {scopeNote ? <p className="text-sm">{scopeNote}</p> : null}
          <TrafficTable rows={initial?.rows ?? []} primary={primary} />
        </ResultFrame>
      ) : (
        <>
          {initial?.error ? (
            <p role="alert" className="alert alert-error">
              {initial.error}
            </p>
          ) : null}
          <p className="text-[13px] text-muted-foreground">
            {note ?? "No traffic compare yet. Open Traffic to estimate this domain and saved competitors."}
          </p>
        </>
      )}
    </section>
  );
}

function OverlapPanel({
  projectId,
  primary,
  competitors,
  initial,
  niche,
}: {
  projectId: string;
  primary: string;
  competitors: string[];
  initial: QueryOutcome<IntersectionRow> | null;
  niche: ProjectNiche;
}) {
  const [state, action, pending] = useActionState(runOverlapAction, initial);
  const hasRows = Boolean(state && state.rows.length > 0);
  const frame = (
    <ResultFrame outcome={state} pending={pending} emptyTitle="No overlap yet" emptyBody="Choose a competitor and run overlap.">
      <NicheKeywordList
        rows={state?.rows ?? []}
        niche={niche}
        noun="keyword"
        defaultHidden={false}
        render={(rows) => <IntersectionTable rows={rows} primaryLabel={primary} competitorLabel="Competitor" showCompetitor />}
      />
    </ResultFrame>
  );
  return (
    <>
      <section className="card space-y-3 p-5">
        <header>
          <h2 className="section-title">Keyword overlap</h2>
          <p className="lede">Keywords both domains rank for. Cached for 14 days.</p>
        </header>
        <form action={action} className="space-y-3">
          <input type="hidden" name="projectId" value={projectId} />
          <div className="flex flex-wrap items-end gap-3">
            <CompetitorSelect competitors={competitors} />
            <MarketFields limitDefault={LIMITS.intersection.default} limitMax={LIMITS.intersection.max} />
          </div>
          <RunButton pending={pending} label="Find overlap" quote={quoteOverlapForm} />
        </form>
        {hasRows ? frame : null}
      </section>
      {hasRows ? null : frame}
    </>
  );
}

function GapPanel({
  projectId,
  primary,
  competitors,
  initial,
  niche,
  checkedCompetitors,
  scopeNote = null,
  legacy = null,
}: {
  projectId: string;
  primary: string;
  competitors: string[];
  initial: GapActionState;
  niche: ProjectNiche;
  checkedCompetitors?: string[];
  scopeNote?: string | null;
  legacy?: { note: string; runId: string; createdAt: string } | null;
}) {
  const [state, action, pending] = useActionState(async (prev: GapActionState, formData: FormData) => {
    if (formData.get("intent") === "save") return saveKeywordGapAction(prev, formData);
    return runKeywordGapAction(prev, formData);
  }, initial);
  const [tab, setTab] = useState<"missing" | "weak">("missing");
  const visible = tab === "missing" ? state.missing : state.weak;
  const hasRows = Boolean(visible && visible.rows.length > 0);
  const frame = (
    <ResultFrame
      outcome={visible}
      pending={pending}
      emptyTitle={legacy && !initial.missing && !initial.weak ? "No gap for the checked competitors" : tab === "missing" ? "No missing keywords yet" : "No weak keywords yet"}
      emptyBody={legacy && !initial.missing && !initial.weak ? "A saved gap that does not match the competitors checked above is kept below." : "Choose one to three saved competitors and run the keyword gap."}
    >
      <NicheKeywordList
        rows={visible?.rows ?? []}
        niche={niche}
        noun="keyword"
        defaultHidden={false}
        render={(rows) => (
          <PagedRows rows={rows} pageSize={50}>
            {(page) => <GapTable rows={page} />}
          </PagedRows>
        )}
      />
    </ResultFrame>
  );
  return (
    <>
      <section className="card space-y-3 p-5">
        <header>
          <h2 className="section-title">Keyword gap</h2>
          <p className="lede">
            Missing keywords the saved competitors rank for, and weak spots where {primary} ranks worse. Score is volume divided by keyword difficulty, and difficulty below 1 counts as 1.
          </p>
        </header>
        <form action={action} className="space-y-3">
          <input type="hidden" name="projectId" value={projectId} />
          <fieldset className="space-y-2">
            <legend className="label">Competitors</legend>
            {competitors.map((domain) => (
              <label key={domain} className="flex items-center gap-2 text-sm">
                <input type="checkbox" name="competitors" value={domain} defaultChecked={(checkedCompetitors ?? [competitors[0]]).includes(domain)} />
                <span className="font-mono text-xs">{domain}</span>
              </label>
            ))}
          </fieldset>
          <MarketFields limitDefault={LIMITS.intersection.default} limitMax={LIMITS.intersection.max} />
          <div className="flex flex-wrap gap-2">
            <RunButton pending={pending} name="intent" value="run" label="Run keyword gap" quote={quoteGapForm} />
            <button type="submit" name="intent" value="save" disabled={pending} className="btn btn-secondary">
              Save gap
            </button>
          </div>
        </form>
        <div className="flex gap-2" role="group" aria-label="Gap list">
          <button type="button" className="btn btn-secondary" aria-pressed={tab === "missing"} onClick={() => setTab("missing")}>
            Missing
          </button>
          <button type="button" className="btn btn-secondary" aria-pressed={tab === "weak"} onClick={() => setTab("weak")}>
            Weak
          </button>
        </div>
        {state.error && hasRows && visible && !visible.error ? (
          <p role="alert" className="alert alert-error">
            {state.error}
          </p>
        ) : null}
        {hasRows ? frame : null}
        {scopeNote ? <p className="text-sm">{scopeNote}</p> : null}
        {legacy ? (
          <p className="alert alert-note">
            {legacy.note} Saved {legacy.createdAt.slice(0, 16)} UTC.{" "}
            <a className="link" href={`/api/projects/${projectId}/keyword-gap/${legacy.runId}`}>
              Export that saved gap
            </a>
          </p>
        ) : null}
        {state.runId ? (
          <a className="btn btn-secondary" href={`/api/projects/${projectId}/keyword-gap/${state.runId}`}>
            Export CSV
          </a>
        ) : (
          <button type="button" className="btn btn-secondary" disabled aria-disabled="true">
            Export CSV
          </button>
        )}
      </section>
      {hasRows ? null : frame}
    </>
  );
}
