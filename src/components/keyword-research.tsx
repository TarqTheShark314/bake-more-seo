"use client";

import { classifyQueryBrand, defaultCompetitorBrandTerms, defaultOwnBrandTerms } from "@/lib/gsc/brand";
import { useEffect, useRef, useState } from "react";
import { useActionState } from "react";
import { useRouter } from "next/navigation";
import { runIdeasAction, runOverviewAction, runRankedAction, runTopPagesAction } from "@/app/actions/research";
import { EmptyState } from "@/components/empty-state";
import { GscConnectPrompt, GscRefreshButton } from "@/components/gsc-connect";
import type { GscOauthView } from "@/lib/gsc/oauth";
import { isSeededDemoSnapshot } from "@/lib/gsc/demo";
import { MarketFields, RunButton } from "@/components/market-fields";
import { NicheKeywordList } from "@/components/off-niche";
import { PagedRows } from "@/components/paged-rows";
import { ResultFrame } from "@/components/result-frame";
import { KeywordTable, RankedTable, RelevantPagesTable } from "@/components/tables";
import type { KeywordMetricRow, RankedKeywordRow, RelevantPageRow } from "@/lib/dataforseo/types";
import { formatCount, formatDecimal, formatPercent } from "@/lib/format";
import { gscPeriodWindowLabel } from "@/lib/gsc/freshness";
import {
  GSC_QUICK_WIN_DEFAULTS,
  describeQuickWin,
  estimatedAdditionalClicks,
  gscCtrEstimateNote,
  gscQuickWinTables,
  pagePath,
  type GscQuickWinTable,
  type QuickWinAdvice,
} from "@/lib/gsc/quick-wins";
import { projectNiche, textOverlapsNiche, type ProjectNiche } from "@/lib/projects/niche";
import type { QueryOutcome } from "@/lib/research/outcome";
import type { GscSnapshotRow } from "@/lib/store/types";
import { quoteIdeasForm, quoteOverviewForm, quotePagesForm, quoteRankedForm } from "@/lib/cost/button-quote";
import { LIMITS } from "@/lib/dataforseo/tasks";
import { ideasSortLineage, phraseMatchedIdeas, storedKeywordQuery } from "@/lib/research/query-form";

export function KeywordResearch({
  projectId,
  domain,
  competitors,
  ranked,
  overview,
  ideas,
  gscProperty,
  gscPeriod,
  gscRows,
  gscTables,
  seedKeywords,
  businessSummary,
  catalogPhrases = [],
  keywordPlanNote,
  gscOauth,
  gscSync,
  projectName = "",
  brandTerms = [],
  competitorBrandTerms = [],
}: {
  projectId: string;
  domain: string;
  competitors: string[];
  ranked: QueryOutcome<RankedKeywordRow> | null;
  overview: QueryOutcome<KeywordMetricRow> | null;
  ideas: QueryOutcome<KeywordMetricRow> | null;
  gscProperty: string | null;
  gscPeriod: string | null;
  gscRows: GscSnapshotRow[];
  gscTables?: GscQuickWinTable[];
  seedKeywords: string[];
  businessSummary: string | null;
  catalogPhrases?: readonly string[];
  keywordPlanNote: string | null;
  gscOauth?: GscOauthView;
  gscSync?: GscPanelSync;
  projectName?: string;
  brandTerms?: string[];
  competitorBrandTerms?: string[];
}) {
  const niche = projectNiche({ seedKeywords, businessSummary, catalogPhrases });
  return (
    <div className="space-y-10">
      {keywordPlanNote ? <p className="alert alert-note">{keywordPlanNote}</p> : null}
      <RankedPanel projectId={projectId} domain={domain} competitors={competitors} initial={ranked} niche={niche} />
      <OverviewPanel projectId={projectId} initial={overview} niche={niche} seedKeywords={seedKeywords} />
      <IdeasPanel projectId={projectId} initial={ideas} niche={niche} seedKeywords={seedKeywords} />
      <TopPagesPanel projectId={projectId} initial={null} />
      <QuickWinsPanel
        projectId={projectId}
        gscProperty={gscProperty}
        gscPeriod={gscPeriod}
        gscRows={gscRows}
        gscTables={gscTables}
        oauth={gscOauth}
        sync={gscSync}
        niche={niche}
        projectName={projectName}
        primaryDomain={domain}
        competitorDomains={competitors}
        brandTerms={brandTerms}
        competitorBrandTerms={competitorBrandTerms}
        seedKeywords={seedKeywords}
        businessSummary={businessSummary}
      />
    </div>
  );
}

function RankedPanel({
  projectId,
  domain,
  competitors,
  initial,
  niche,
}: {
  projectId: string;
  domain: string;
  competitors: string[];
  initial: QueryOutcome<RankedKeywordRow> | null;
  niche: ProjectNiche;
}) {
  const [state, action, pending] = useActionState(runRankedAction, initial);
  const stored = storedKeywordQuery(initial?.params);
  const [positionMode, setPositionMode] = useState("any");
  const hasRows = Boolean(state && state.rows.length > 0);
  const frame = (
    <ResultFrame outcome={state} pending={pending} emptyTitle="No ranked keywords yet" emptyBody="Run the query to fetch or reuse a cached snapshot.">
      <NicheKeywordList rows={state?.rows ?? []} niche={niche} noun="keyword" defaultHidden={false} render={(rows) => <RankedTable rows={rows} />} />
    </ResultFrame>
  );
  return (
    <>
    <section className="card space-y-3 p-5">
      <header>
        <h2 className="section-title">Keywords {domain} ranks for</h2>
        <p className="lede">Organic ranked keywords for this project’s primary domain. Cached for 14 days.</p>
      </header>
      <form action={action} className="space-y-3">
        <input type="hidden" name="projectId" value={projectId} />
        <label className="block text-sm">
          <span className="label">Domain</span>
          <select name="rankedDomain" defaultValue={domain} className="select w-auto min-w-56">
            <option value={domain}>{domain}</option>
            {competitors.map((competitor) => (
              <option key={competitor} value={competitor}>
                {competitor}
              </option>
            ))}
          </select>
        </label>
        <p className="text-[13px] text-muted-foreground">A non-empty Other domain is used instead of the menu.</p>
        <label className="block text-sm">
          <span className="label">Other domain</span>
          <input name="otherDomain" placeholder="example.com" className="input max-w-md font-mono" />
        </label>
        <label className="block text-sm">
          <span className="label">Position</span>
          <select name="positionMode" value={positionMode} onChange={(event) => setPositionMode(event.target.value)} className="select w-auto min-w-32">
            <option value="any">Any</option>
            <option value="4-20">4–20</option>
            <option value="custom">Custom</option>
          </select>
        </label>
        {positionMode === "custom" ? (
          <div className="flex flex-wrap gap-3">
            <label className="text-sm">
              <span className="label">Minimum</span>
              <input name="positionMin" type="number" min={1} max={100} className="input w-28 font-mono" />
            </label>
            <label className="text-sm">
              <span className="label">Maximum</span>
              <input name="positionMax" type="number" min={1} max={100} className="input w-28 font-mono" />
            </label>
          </div>
        ) : null}
        <MarketFields
          limitDefault={LIMITS.ranked.default}
          limitMax={LIMITS.ranked.max}
          initialLimit={stored.limit ?? undefined}
          initialMarket={stored.marketKey ?? undefined}
        />
        <RunButton pending={pending} label="Run ranked keywords" quote={quoteRankedForm} />
      </form>
      {hasRows ? frame : null}
    </section>
    {hasRows ? null : frame}
    </>
  );
}

function OverviewPanel({
  projectId,
  initial,
  niche,
  seedKeywords,
}: {
  projectId: string;
  initial: QueryOutcome<KeywordMetricRow> | null;
  niche: ProjectNiche;
  seedKeywords: string[];
}) {
  const [state, action, pending] = useActionState(runOverviewAction, initial);
  const stored = storedKeywordQuery(initial?.params);
  const [keywords, setKeywords] = useState((stored.keywords ?? seedKeywords).join("\n"));
  const hasRows = Boolean(state && state.rows.length > 0);
  const frame = (
    <ResultFrame outcome={state} pending={pending} emptyTitle="No lookup yet" emptyBody="Enter keywords and run the lookup.">
      <NicheKeywordList rows={state?.rows ?? []} niche={niche} noun="keyword" render={(rows) => <KeywordTable rows={rows} />} />
    </ResultFrame>
  );
  return (
    <>
    <section className="card space-y-3 p-5">
      <header>
        <h2 className="section-title">Keyword lookup</h2>
        <p className="lede">
          Volume is Google Ads search volume from DataForSEO (`keyword_info.search_volume`). Close variants can share one volume because clickstream adjustment is off. Difficulty is DataForSEO&apos;s 0–100 score: a blank means the field was absent, and 0 is a zero the provider returned. Cached for 30 days. Up to {LIMITS.overviewKeywords.max} keywords.
        </p>
      </header>
      <form action={action} className="space-y-3">
        <input type="hidden" name="projectId" value={projectId} />
        <label className="block text-sm">
          <span className="label">Keywords</span>
          <textarea
            name="keywords"
            required
            rows={4}
            value={keywords}
            onChange={(event) => setKeywords(event.target.value)}
            placeholder={"one keyword per line"}
            className="input"
          />
        </label>
        <MarketFields initialMarket={stored.marketKey ?? undefined} />
        <RunButton pending={pending} label="Look up keywords" quote={quoteOverviewForm} />
      </form>
      {hasRows ? frame : null}
    </section>
    {hasRows ? null : frame}
    </>
  );
}

function IdeasPanel({
  projectId,
  initial,
  niche,
  seedKeywords,
}: {
  projectId: string;
  initial: QueryOutcome<KeywordMetricRow> | null;
  niche: ProjectNiche;
  seedKeywords: string[];
}) {
  const [state, action, pending] = useActionState(runIdeasAction, initial);
  const stored = storedKeywordQuery(initial?.params);
  const [keywords, setKeywords] = useState((stored.keywords ?? seedKeywords).join("\n"));
  const lineage = ideasSortLineage(state?.params);
  const seeds = storedKeywordQuery(state?.params).keywords ?? seedKeywords;
  const phrase = phraseMatchedIdeas(state?.rows ?? [], seeds, lineage);
  const hasRows = phrase.rows.length > 0;
  const frame = (
    <ResultFrame outcome={state} pending={pending} emptyTitle="No ideas yet" emptyBody="Add a seed keyword and run ideas.">
      {phrase.dropped > 0 ? (
        <p className="alert alert-note">
          {phrase.dropped} saved {phrase.dropped === 1 ? "idea was" : "ideas were"} outside phrase match for the stored seeds, so {phrase.dropped === 1 ? "it is" : "they are"} hidden. A new run stores phrase match.
        </p>
      ) : null}
      <NicheKeywordList rows={phrase.rows} niche={niche} noun="idea" render={(rows) => <KeywordTable rows={rows} />} />
    </ResultFrame>
  );
  return (
    <>
    <section className="card space-y-3 p-5">
      <header>
        <h2 className="section-title">Keyword ideas</h2>
        <p className="lede">
          A new run uses phrase match and DataForSEO relevance order. A volume sort is not used, because it fills the row limit with the broadest head terms. Cached for 30 days. The box reopens the seeds from the result below.
        </p>
        {ideasSortLineage(initial?.params) === "other" ? (
          <p className="alert alert-note">This saved result does not record phrase match and relevance sorting. The rows are the stored query, not a later sort.</p>
        ) : null}
      </header>
      <form action={action} className="space-y-3">
        <input type="hidden" name="projectId" value={projectId} />
        <label className="block text-sm">
          <span className="label">Seed keywords</span>
          <textarea
            name="keywords"
            required
            rows={3}
            value={keywords}
            onChange={(event) => setKeywords(event.target.value)}
            placeholder={"cabin rentals"}
            className="input"
          />
        </label>
        <MarketFields
          limitDefault={LIMITS.ideas.default}
          limitMax={LIMITS.ideas.max}
          initialLimit={stored.limit ?? undefined}
          initialMarket={stored.marketKey ?? undefined}
        />
        <RunButton pending={pending} label="Find ideas" quote={quoteIdeasForm} />
      </form>
      {hasRows ? frame : null}
    </section>
    {hasRows ? null : frame}
    </>
  );
}

function TopPagesPanel({ projectId, initial }: { projectId: string; initial: QueryOutcome<RelevantPageRow> | null }) {
  const [state, action, pending] = useActionState(runTopPagesAction, initial);
  const hasRows = Boolean(state && state.rows.length > 0);
  const frame = (
    <ResultFrame outcome={state} pending={pending} emptyTitle="No pages yet" emptyBody="Run the query to list organic pages for the primary domain.">
      <PagedRows rows={state?.rows ?? []} pageSize={50}>
        {(page) => <RelevantPagesTable rows={page} />}
      </PagedRows>
    </ResultFrame>
  );
  return (
    <>
      <section className="card space-y-3 p-5">
        <header>
          <h2 className="section-title">Top pages</h2>
          <p className="lede">Organic pages for the primary domain. Cached for 14 days.</p>
        </header>
        <form action={action} className="space-y-3">
          <input type="hidden" name="projectId" value={projectId} />
          <MarketFields limitDefault={LIMITS.pages.default} limitMax={LIMITS.pages.max} />
          <RunButton pending={pending} label="Run top pages" quote={quotePagesForm} />
        </form>
        {hasRows ? frame : null}
      </section>
      {hasRows ? null : frame}
    </>
  );
}

const GSC_SETUP: GscOauthView = {
  ready: false,
  missing: ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "GSC_TOKEN_ENCRYPTION_KEY"],
  redirectHint: "/api/gsc/callback",
};

export type GscPanelSync = {
  live: boolean;
  status: "ok" | "empty" | "error" | "loading" | null;
  message: string | null;
  canRefresh: boolean;
  hasSnapshot: boolean;
  syncedLabel?: string | null;
  syncedStale?: boolean;
};

function queryKeys(rows: readonly { query: string }[]): Set<string> {
  return new Set(rows.map((row) => row.query.trim().toLowerCase()));
}

/** Queries present in `rows` and absent from `kept`. Counts a query once. */
function queriesOnlyIn(rows: readonly { query: string }[], kept: readonly { query: string }[]): Set<string> {
  const stay = queryKeys(kept);
  return new Set([...queryKeys(rows)].filter((query) => !stay.has(query)));
}

export function QuickWinsPanel({
  projectId,
  gscProperty,
  gscPeriod,
  gscRows,
  gscTables,
  oauth = GSC_SETUP,
  hideConnect = false,
  sync,
  niche = null,
  projectName = "",
  primaryDomain = "",
  competitorDomains = [],
  brandTerms = [],
  competitorBrandTerms = [],
  seedKeywords = [],
  businessSummary = null,
}: {
  projectId: string;
  gscProperty: string | null;
  gscPeriod: string | null;
  gscRows: GscSnapshotRow[];
  gscTables?: GscQuickWinTable[];
  oauth?: GscOauthView;
  hideConnect?: boolean;
  sync?: GscPanelSync;
  niche?: ProjectNiche | null;
  projectName?: string;
  primaryDomain?: string;
  competitorDomains?: string[];
  brandTerms?: string[];
  competitorBrandTerms?: string[];
  seedKeywords?: readonly string[];
  businessSummary?: string | null;
}) {
  const [showCompetitorBrand, setShowCompetitorBrand] = useState(false);
  const [showOffNiche, setShowOffNiche] = useState(false);
  const live = sync?.live === true;
  const ownTerms = brandTerms.length > 0 ? brandTerms : defaultOwnBrandTerms(projectName, primaryDomain);
  const competitorTerms =
    competitorBrandTerms.length > 0
      ? competitorBrandTerms
      : defaultCompetitorBrandTerms(competitorDomains, { seedKeywords, businessSummary });
  const sourceTables = [...(gscTables ?? gscQuickWinTables(gscRows))].sort((a, b) => b.period.localeCompare(a.period));
  const periodTables = sourceTables.map((table) => {
    const measured = (live ? table.rows.filter((row) => !isSeededDemoSnapshot(row)) : table.rows).map((row) => ({
      ...row,
      brandClass: classifyQueryBrand(row.query, ownTerms, competitorTerms),
    }));
    const onNiche = niche ? measured.filter((row) => textOverlapsNiche(row.query, niche)) : measured;
    const taggedRows = showOffNiche ? measured : onNiche;
    const visibleRows = showCompetitorBrand ? taggedRows : taggedRows.filter((row) => row.brandClass !== "competitor");
    return { period: table.period, measured, onNiche, taggedRows, visibleRows };
  });
  const newest = periodTables[0] ?? null;
  const olderTables = periodTables.slice(1).filter((table) => table.visibleRows.length > 0);
  const taggedRows = newest?.taggedRows ?? [];
  const visibleRows = newest?.visibleRows ?? [];
  const offNicheCount = queriesOnlyIn(newest?.measured ?? [], newest?.onNiche ?? []).size;
  const hiddenCompetitor = queriesOnlyIn(taggedRows, visibleRows).size;
  const hasRows = gscProperty !== null && visibleRows.length > 0;
  const hasSnapshot = sync ? sync.hasSnapshot : gscPeriod !== null;
  const connectHref = `/api/gsc/connect?projectId=${projectId}`;
  const connectLabel = sync?.canRefresh ? "Reconnect Search Console" : "Connect Search Console";
  const errorBanner =
    live && sync?.status === "error" ? (
      <div className="space-y-2">
        <p role="alert" className="alert alert-error">
          {sync.message ?? "Search Console did not return data. Connect again."}
        </p>
        <a href={connectHref} className="btn btn-secondary">
          {connectLabel}
        </a>
      </div>
    ) : null;
  const empty =
    hideConnect && gscProperty === null ? null : gscProperty === null ? (
      <GscConnectPrompt projectId={projectId} oauth={oauth} />
    ) : live && sync?.status === "loading" ? (
      <GscLoadingState projectId={projectId} />
    ) : live && sync?.status === "error" && !hasRows ? null : live && !hasSnapshot ? (
      <EmptyState
        title="Search Console returned no queries"
        description="Google returned no queries for the last full month or the recent window, so there is no saved Search Console data to score. Reconnect if this account should see the site."
        action={{ href: connectHref, label: connectLabel }}
      />
    ) : !hasSnapshot ? (
      <EmptyState
        title="No Search Console snapshot yet"
        description={`${gscProperty} is saved. Quick wins are calculated from Search Console rows already stored for this property. None are stored yet.`}
      />
    ) : visibleRows.length === 0 && offNicheCount > 0 ? (
      <div className="space-y-3">
        <EmptyState
          title="Quick wins are off-niche"
          description={`${offNicheCount} ${offNicheCount === 1 ? "query is" : "queries are"} outside the seeds, summary, and crawled product names.`}
        />
        <button type="button" className="btn btn-secondary" onClick={() => setShowOffNiche(true)}>
          Show off-niche
        </button>
      </div>
    ) : visibleRows.length === 0 ? (
      <EmptyState
        title="No queries in positions 4–20"
        description={
          live
            ? `The latest Search Console snapshot has no queries in positions ${GSC_QUICK_WIN_DEFAULTS.minPosition}–${GSC_QUICK_WIN_DEFAULTS.maxPosition} with at least ${GSC_QUICK_WIN_DEFAULTS.minImpressions} impressions. Saved rows outside that window are not estimated.`
            : `The latest snapshot is saved. It has no queries in positions ${GSC_QUICK_WIN_DEFAULTS.minPosition}–${GSC_QUICK_WIN_DEFAULTS.maxPosition} with at least ${GSC_QUICK_WIN_DEFAULTS.minImpressions} impressions.`
        }
        action={live ? { href: connectHref, label: connectLabel } : undefined}
      />
    ) : null;
  return (
    <>
      <section id="quick-wins" className="card space-y-3 p-5">
        <header className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 className="section-title">Quick wins</h2>
            <p className="lede">
              {gscProperty
                ? `Search Console · ${gscPeriod ? gscPeriodWindowLabel(gscPeriod) : sync?.status === "loading" ? "loading" : "no snapshot"} · ${gscProperty}`
                : "Positions 4–20 come from a Search Console property."}
            </p>
            {gscProperty ? (
              <p className="lede">
                {`Queries and pages in positions ${GSC_QUICK_WIN_DEFAULTS.minPosition}–${GSC_QUICK_WIN_DEFAULTS.maxPosition} with at least ${GSC_QUICK_WIN_DEFAULTS.minImpressions} impressions, sorted by estimated extra clicks.`}
              </p>
            ) : null}
            {sync?.syncedLabel ? (
              <p className={sync.syncedStale ? "alert alert-note mt-2" : "text-sm font-medium"}>{sync.syncedLabel}</p>
            ) : null}
            {taggedRows.some((row) => row.brandClass === "competitor") ? (
              <label className="mt-2 flex items-center gap-2 text-sm">
                <input type="checkbox" checked={showCompetitorBrand} onChange={(event) => setShowCompetitorBrand(event.target.checked)} />
                Show competitor brand queries{hiddenCompetitor > 0 ? ` (${hiddenCompetitor} hidden)` : ""}
              </label>
            ) : null}
          </div>
          <div className="flex flex-wrap gap-2">
            {sync?.canRefresh ? <GscRefreshButton projectId={projectId} /> : null}
            {gscProperty && oauth.ready ? (
              <a href={connectHref} className="btn btn-secondary">
                Pick a different property
              </a>
            ) : null}
          </div>
        </header>
        {errorBanner}
        {hasRows ? (
          <>
            {offNicheCount > 0 ? (
              <p className="alert alert-note">
                {offNicheCount} {offNicheCount === 1 ? "query is" : "queries are"} off-niche.
                <button type="button" className={`chip ml-2 ${showOffNiche ? "" : "chip-on"}`} onClick={() => setShowOffNiche((current) => !current)}>
                  {showOffNiche ? "Hide off-niche" : "Show off-niche"}
                </button>
              </p>
            ) : null}
            {newest ? (
              <div data-period={newest.period} className="space-y-2">
                <PagedRows rows={newest.visibleRows} pageSize={50}>
                  {(page) => <GscQuickWinsTable rows={page} />}
                </PagedRows>
              </div>
            ) : null}
            {olderTables.length > 0 ? (
              <details className="space-y-2">
                <summary className="cursor-pointer text-sm font-semibold">Previous month</summary>
                {olderTables.map((table) => (
                  <div key={table.period} data-period={table.period} className="space-y-2">
                    <h3 className="text-sm font-semibold">{`Search Console · ${gscPeriodWindowLabel(table.period)} · ${gscProperty}`}</h3>
                    <PagedRows rows={table.visibleRows} pageSize={50}>
                      {(page) => <GscQuickWinsTable rows={page} />}
                    </PagedRows>
                  </div>
                ))}
              </details>
            ) : null}
            <p className="lede">{gscCtrEstimateNote()}</p>
          </>
        ) : null}
      </section>
      {hasRows ? null : empty}
    </>
  );
}

const GSC_POLL_MS = 3_000;
const GSC_POLL_TRIES = 10;

function useRouterRefresh(): (() => void) | null {
  try {
    const router = useRouter();
    return () => router.refresh();
  } catch {
    return null;
  }
}

function GscLoadingState({ projectId }: { projectId: string }) {
  const refresh = useRouterRefresh();
  const refreshRef = useRef(refresh);
  refreshRef.current = refresh;
  const [gaveUp, setGaveUp] = useState(false);
  useEffect(() => {
    let tries = 0;
    const timer = window.setInterval(() => {
      tries += 1;
      if (tries >= GSC_POLL_TRIES) {
        window.clearInterval(timer);
        setGaveUp(true);
        return;
      }
      refreshRef.current?.();
    }, GSC_POLL_MS);
    return () => window.clearInterval(timer);
  }, []);
  if (gaveUp) {
    return (
      <div className="space-y-2">
        <p className="lede" role="status">
          Search Console is still loading. Use Refresh Search Console to check again.
        </p>
        <GscRefreshButton projectId={projectId} />
      </div>
    );
  }
  return (
    <p className="lede" role="status">
      Loading Search Console data…
    </p>
  );
}

function adviceFor(row: GscSnapshotRow & { advice?: QuickWinAdvice; estimatedAdditionalClicks?: number }): QuickWinAdvice {
  if (row.advice) return row.advice;
  const estimated = row.estimatedAdditionalClicks ?? estimatedAdditionalClicks(row.impressions, row.ctr);
  return describeQuickWin({
    query: row.query,
    page: row.page,
    impressions: row.impressions,
    ctr: row.ctr,
    position: row.position,
    estimatedAdditionalClicks: estimated,
  });
}

function pageHref(page: string | null): string | null {
  if (!page) return null;
  try {
    const url = new URL(page);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    return url.toString();
  } catch {
    return null;
  }
}

function GscQuickWinsTable({
  rows,
}: {
  rows: Array<GscSnapshotRow & { advice?: QuickWinAdvice; estimatedAdditionalClicks?: number; brandClass?: "own" | "competitor" | "nonbrand" }>;
}) {
  return (
    <div className="table-wrap">
      <table className="data-table tall min-w-[56rem]">
        <thead>
          <tr>
            <th scope="col">Query</th>
            <th scope="col">Page</th>
            <th scope="col" className="num">Clicks</th>
            <th scope="col" className="num">Impressions</th>
            <th scope="col" className="num">CTR</th>
            <th scope="col" className="num">Avg position</th>
            <th scope="col" className="num">Est. extra clicks</th>
            <th scope="col">Action</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => {
            const advice = adviceFor(row);
            const href = pageHref(row.page);
            const path = pagePath(row.page);
            return (
              <tr key={`${row.id}-${row.query}-${row.page ?? ""}-${index}`}>
                <td>
                  {row.query}
                  {row.brandClass === "own" ? <span className="ml-2 text-xs uppercase tracking-wide">Own brand</span> : null}
                  {row.brandClass === "competitor" ? <span className="ml-2 text-xs uppercase tracking-wide">Competitor brand</span> : null}
                </td>
                <td>
                  {href && path ? (
                    <a className="url" href={href} target="_blank" rel="noreferrer">
                      {path}
                    </a>
                  ) : (
                    "—"
                  )}
                </td>
                <td className="num">{formatCount(row.clicks)}</td>
                <td className="num">{formatCount(row.impressions)}</td>
                <td className="num">{formatPercent(row.ctr)}</td>
                <td className="num">{formatDecimal(row.position, 1)}</td>
                <td className="num">{formatCount(row.estimatedAdditionalClicks ?? estimatedAdditionalClicks(row.impressions, row.ctr))}</td>
                <td>
                  <details className="max-w-sm">
                    <summary className="cursor-pointer">
                      <span className="font-medium">{advice.headline}</span>
                      <span className="ml-2 text-xs uppercase tracking-wide">{advice.priority}</span>
                    </summary>
                    <p className="mt-2 text-sm">{advice.reason}</p>
                    <ul className="mt-2 list-disc space-y-1 pl-4 text-sm">
                      {advice.steps.map((step) => (
                        <li key={step}>{step}</li>
                      ))}
                    </ul>
                    {advice.flags.map((flag) => (
                      <p key={flag} className="mt-2 text-sm">
                        {flag}
                      </p>
                    ))}
                  </details>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
