"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { generateContentBriefAction, scoreContentDraftAction, type GenerateState, type ScoreState } from "@/app/actions/content";
import { EmptyState } from "@/components/empty-state";
import { OffNicheNote } from "@/components/off-niche";
import { MarketFields } from "@/components/market-fields";
import { KpiStrip, Stat } from "@/components/stats";
import { savedBriefOpenedDate } from "@/lib/content/saved-note";
import { EMPTY_BRIEFS, INCOMPLETE_NOTE } from "@/lib/content/copy";
import { presentSavedRival, rivalWordLabel } from "@/lib/content/display";
import type { AiSearchScore } from "@/lib/content/ai-search";
import { schemaLine, stuffingNote } from "@/lib/content/view";
import type { ContentFaqItem, ContentOutlineItem, ContentRivalCard, ContentScoreBreakdown } from "@/lib/content/types";
import { formatTimestamp } from "@/lib/format";
import { marketLabel } from "@/lib/markets";
import { projectNiche, textOverlapsNiche, type ProjectNiche } from "@/lib/projects/niche";

type BriefRow = { id: string; keyword: string; locationCode: number; languageCode: string; status: "complete" | "incomplete"; createdAt: string };
type OpenBrief = BriefRow & {
  wordCountTarget: number;
  fleschTarget: number;
  relatedKeywords: string[];
  outline: ContentOutlineItem[];
  paa: string[];
  entities: string[];
  faq: ContentFaqItem[];
  schemaSuggestion: "FAQPage" | "none";
  rivals: ContentRivalCard[];
  titleTip: string;
  metaTip: string;
};
type ScoreRow = {
  id: string;
  overall: number;
  seoScore: number;
  readabilityScore: number;
  stuffing: boolean;
  stuffingTerm: string | null;
  breakdown: ContentScoreBreakdown;
  createdAt: string;
};

const emptyGenerate: GenerateState = { error: null, briefId: null, serpNote: null, jobId: null };
const emptyScore: ScoreState = { error: null, scoreId: null };

function checkLabel(ok: boolean): string {
  return ok ? "Pass" : "Fail";
}

const SCORE_CHECKS: { key: keyof ContentScoreBreakdown["checks"]; label: string }[] = [
  { key: "titlePresent", label: "Title present" },
  { key: "titleHasKeyword", label: "Title keyword" },
  { key: "titleLengthInRange", label: "Title length" },
  { key: "metaPresent", label: "Meta present" },
  { key: "metaLengthInRange", label: "Meta length" },
  { key: "metaHasKeyword", label: "Meta keyword" },
];

export function ContentBriefWorkspace({
  projectId,
  marketKey,
  briefs,
  selected,
  scores,
  aiSearch = null,
  seedKeywords = [],
  businessSummary = null,
  pendingJobId = null,
  pendingJobError = null,
  explicitOffNiche = false,
  missingBrief = false,
  openedNote = null,
}: {
  projectId: string;
  marketKey: string;
  briefs: BriefRow[];
  selected: OpenBrief | null;
  scores: ScoreRow[];
  aiSearch?: AiSearchScore | null;
  seedKeywords?: string[];
  businessSummary?: string | null;
  pendingJobId?: string | null;
  pendingJobError?: string | null;
  explicitOffNiche?: boolean;
  missingBrief?: boolean;
  openedNote?: string | null;
}) {
  const [generated, generate, generating] = useActionState(generateContentBriefAction, emptyGenerate);
  const [scored, score, scoring] = useActionState(scoreContentDraftAction, emptyScore);
  const [keyword, setKeyword] = useState("");
  const [pollJobId, setPollJobId] = useState<string | null>(pendingJobId);
  const [pollError, setPollError] = useState<string | null>(pendingJobError);
  const settledJob = useRef<string | null>(null);
  const router = useRouter();
  const latest = scores[0] ?? null;
  const niche: ProjectNiche = projectNiche({ seedKeywords, businessSummary });
  const drafting = generating || Boolean(pollJobId);
  const formError = pollError ?? (generating ? null : generated.error);

  useEffect(() => {
    if (generated.briefId) {
      setPollJobId(null);
      return;
    }
    if (generated.jobId && settledJob.current === generated.jobId) return;
    if (generated.error) {
      setPollJobId(null);
      return;
    }
    if (generated.jobId) {
      setPollError(null);
      setPollJobId(generated.jobId);
      if (pendingJobId !== generated.jobId) {
        router.replace(`/projects/${projectId}/content?job=${generated.jobId}`);
      }
      return;
    }
    if (pendingJobError) {
      setPollJobId(null);
      setPollError(pendingJobError);
      return;
    }
    if (pendingJobId) setPollJobId(pendingJobId);
  }, [generated.jobId, generated.error, generated.briefId, pendingJobId, pendingJobError, projectId, router]);

  useEffect(() => {
    if (!generated.briefId) return;
    router.replace(`/projects/${projectId}/content?brief=${generated.briefId}`);
  }, [generated.briefId, projectId, router]);

  useEffect(() => {
    if (!pollJobId) return;
    let stopped = false;
    const started = Date.now();
    async function tick() {
      if (Date.now() - started > 5 * 60 * 1000 + 5_000) {
        if (!stopped) {
          settledJob.current = pollJobId;
          setPollError("Drafting timed out after 5 minutes. Generate the brief again.");
          setPollJobId(null);
        }
        return;
      }
      try {
        const response = await fetch(`/api/content/brief-jobs/${pollJobId}?project=${projectId}`, { cache: "no-store" });
        const payload = (await response.json().catch(() => null)) as { status?: string; briefId?: string | null; error?: string | null } | null;
        if (stopped || !payload) return;
        if (payload.status === "done" && payload.briefId) {
          settledJob.current = pollJobId;
          setPollJobId(null);
          router.replace(`/projects/${projectId}/content?brief=${payload.briefId}`);
          router.refresh();
          return;
        }
        if (payload.status === "error") {
          settledJob.current = pollJobId;
          setPollError(payload.error || "Drafting failed. Generate the brief again.");
          setPollJobId(null);
        }
      } catch {
        // Keep polling until the job settles or the five-minute timeout.
      }
    }
    void tick();
    const timer = window.setInterval(() => void tick(), 2000);
    return () => {
      stopped = true;
      window.clearInterval(timer);
    };
  }, [pollJobId, projectId, router]);

  return (
    <div className="space-y-8">
      <form action={generate} className="card space-y-3 p-4">
        <h2 className="section-title">Generate</h2>
        <input type="hidden" name="projectId" value={projectId} />
        <label className="block text-sm">
          <span className="label">Keyword</span>
          <input
            name="keyword"
            value={keyword}
            onChange={(event) => setKeyword(event.target.value)}
            className="input max-w-md"
            placeholder={seedKeywords[0] ?? "target keyword"}
          />
        </label>
        <OffNicheNote texts={keyword.trim() ? [keyword] : []} niche={niche} noun="keyword" />
        <MarketFields initialMarket={marketKey} />
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" name="refresh" />
          Refresh brief (may cost)
        </label>
        <button type="submit" className="btn btn-primary" disabled={drafting}>{drafting ? "Drafting…" : "Generate"}</button>
        {pollJobId ? <p role="status" className="alert alert-note">Drafting…</p> : null}
        {formError ? <p role="alert" className="alert alert-error">{formError}</p> : null}
        {generated.serpNote && !savedBriefOpenedDate(generated.serpNote) ? <p className="alert alert-note">{generated.serpNote}</p> : null}
      </form>

      <section className="space-y-4">
        <h2 className="section-title">Saved briefs</h2>
        {briefs.length === 0 ? <EmptyState title="No briefs yet" description={EMPTY_BRIEFS} /> : null}
        {briefs.length > 0 ? (
          <ul className="space-y-2">
            {briefs.map((brief) => (
              <li key={brief.id} className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <a href={`/projects/${projectId}/content?brief=${brief.id}`} className="link" aria-current={brief.id === selected?.id ? "page" : undefined}>
                  {brief.keyword}
                </a>
                <span className="text-[13px] text-muted-foreground">{marketLabel(brief.locationCode, brief.languageCode)}</span>
                <span className={brief.status === "complete" ? "badge badge-ok" : "badge badge-neutral"}>{brief.status}</span>
                {!textOverlapsNiche(brief.keyword, niche) ? <span className="badge badge-medium">Off-niche, kept</span> : null}
                <span className="text-[13px] text-muted-foreground">{formatTimestamp(brief.createdAt)}</span>
              </li>
            ))}
          </ul>
        ) : null}
        {missingBrief ? <p className="alert alert-note">That saved brief is not on this project.</p> : null}
        {briefs.length > 0 && !selected && !missingBrief ? <p className="alert alert-note">Saved briefs that do not match the seeds or summary are kept. None is opened as the current brief.</p> : null}
        {selected ? (
          <div className="space-y-4">
            {openedNote ? <p className="alert alert-note">{openedNote}</p> : null}
            {explicitOffNiche ? <p className="alert alert-note">This saved brief does not match the current seeds or summary. It is still stored.</p> : null}
            {selected.status === "incomplete" ? <p className="alert alert-note">{INCOMPLETE_NOTE}</p> : null}
            {selected.relatedKeywords.length > 0 ? (
              <div className="flex flex-wrap gap-2">
                {selected.relatedKeywords.map((term) => (
                  <span key={term} className="badge badge-neutral">{term}</span>
                ))}
              </div>
            ) : null}
            <KpiStrip>
              <Stat compact label="Word count" value={String(selected.wordCountTarget)} />
              <Stat compact label="Flesch" value={String(selected.fleschTarget)} />
            </KpiStrip>
            <div className="card space-y-2 p-4">
              <h3 className="section-title">Outline</h3>
              <ol className="list-decimal space-y-2 pl-5">
                {selected.outline.map((item) => (
                  <li key={item.h2}>
                    <span className="font-medium">{item.h2}</span>
                    {item.h3s.length > 0 ? (
                      <ul className="mt-1 list-disc pl-4 text-[13px] text-muted-foreground">
                        {item.h3s.map((h3) => (
                          <li key={h3}>{h3}</li>
                        ))}
                      </ul>
                    ) : null}
                  </li>
                ))}
              </ol>
            </div>
            <div className="card space-y-3 p-4">
              {selected.paa.length > 0 ? (
                <div className="space-y-2">
                  <p className="kicker">PAA</p>
                  <ul className="list-disc space-y-1 pl-5 text-[13px]">
                    {selected.paa.map((question) => (
                      <li key={question}>{question}</li>
                    ))}
                  </ul>
                </div>
              ) : null}
              {selected.entities.length > 0 ? (
                <div className="space-y-2">
                  <p className="kicker">Entities</p>
                  <div className="flex flex-wrap gap-2">
                    {selected.entities.map((entity) => (
                      <span key={entity} className="badge badge-neutral">{entity}</span>
                    ))}
                  </div>
                </div>
              ) : null}
              <p className="flex flex-wrap items-center gap-2 text-[13px]">
                <span>{schemaLine(selected.schemaSuggestion)}</span>
                {selected.schemaSuggestion === "FAQPage" ? <span className="badge badge-ok">FAQPage</span> : null}
              </p>
            </div>
            <div className="card space-y-3 p-4">
              <h3 className="section-title">FAQ</h3>
              {selected.faq.map((item) => (
                <div key={item.question} className="space-y-1">
                  <p className="font-medium">{item.question}</p>
                  {item.answerAngle ? <p className="lede">{item.answerAngle}</p> : null}
                </div>
              ))}
            </div>
            <div className="card space-y-2 p-4">
              <div className="space-y-1">
                <p className="kicker">Title tip</p>
                <p className="text-[13px]">{selected.titleTip}</p>
              </div>
              <div className="space-y-1">
                <p className="kicker">Meta tip</p>
                <p className="text-[13px]">{selected.metaTip}</p>
              </div>
            </div>
            <div className="grid gap-3 md:grid-cols-2">
              {selected.rivals.map((stored, index) => {
                const rival = presentSavedRival(stored);
                return (
                  <article key={`${rival.url}-${index}`} className="card min-w-0 space-y-2 p-4">
                    <h3 className="font-semibold text-[14px]">{rival.title ?? rival.url}</h3>
                    <p className="truncate-url font-mono text-xs" title={rival.url}>{rival.url}</p>
                    <p className="text-[13px]">{rivalWordLabel(rival)}</p>
                    <span className={rival.fetchStatus === "ok" ? "badge badge-ok" : "badge badge-critical"}>{rival.fetchStatus === "ok" ? "ok" : "fetch-failed"}</span>
                  </article>
                );
              })}
            </div>
          </div>
        ) : null}
      </section>

      <form action={score} className="card space-y-3 p-4">
        <h2 className="section-title">Paste score</h2>
        <input type="hidden" name="projectId" value={projectId} />
        <input type="hidden" name="briefId" value={selected?.id ?? ""} />
        <label className="block text-sm"><span className="label">Title</span><input name="title" className="input max-w-xl" /></label>
        <label className="block text-sm"><span className="label">Meta</span><input name="meta" className="input max-w-xl" /></label>
        <label className="block text-sm"><span className="label">Draft</span><textarea name="body" className="input min-h-40" /></label>
        <button type="submit" className="btn btn-primary" disabled={scoring || !selected}>{scoring ? "Running…" : "Score draft"}</button>
        {scored.error ? <p role="alert" className="alert alert-error">{scored.error}</p> : null}
        {latest ? (
          <div className="space-y-3">
            <KpiStrip>
              <Stat label="Overall" value={String(latest.overall)} win={latest.overall >= 80} />
              <Stat compact label="SEO" value={String(latest.seoScore)} />
              <Stat compact label="Readability" value={String(latest.readabilityScore)} />
            </KpiStrip>
            <div className="meter" aria-hidden>
              <span style={{ width: `${latest.overall}%` }} />
            </div>
            {latest.stuffing && latest.stuffingTerm ? <p className="alert alert-note">{stuffingNote(latest.stuffingTerm)}</p> : null}
            {aiSearch ? (
              <div className="space-y-1 text-sm">
                <p className="font-semibold">
                  AI-search score: {aiSearch.state === "unknown" || (aiSearch.state === "partial" && aiSearch.score === 0) ? aiSearch.state : String(aiSearch.score)}
                  {aiSearch.state === "partial" && aiSearch.score > 0 ? " (partial)" : ""}
                </p>
                {aiSearch.state === "unknown" ? <p>{aiSearch.reason}</p> : null}
                <ul>
                  {aiSearch.checks.map((check) => (
                    <li key={check.id}>
                      {check.label}: {check.state}. {check.reason}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
            {latest.breakdown.covered.length > 0 ? (
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[13px] text-muted-foreground">Covered</span>
                {latest.breakdown.covered.map((term) => (
                  <span key={`covered-${term}`} className="badge badge-ok">{term}</span>
                ))}
              </div>
            ) : null}
            {latest.breakdown.missing.length > 0 ? (
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[13px] text-muted-foreground">Missing</span>
                {latest.breakdown.missing.map((term) => (
                  <span key={`missing-${term}`} className="badge badge-high">{term}</span>
                ))}
              </div>
            ) : null}
            <p className="lede">Flesch {latest.breakdown.draftFlesch ?? "—"} versus {selected?.fleschTarget}. Words {latest.breakdown.draftWords} versus {selected?.wordCountTarget}.</p>
            <ul className="space-y-2">
              {SCORE_CHECKS.map((check) => {
                const ok = latest.breakdown.checks[check.key];
                return (
                  <li key={check.key} className="flex items-center justify-between gap-3">
                    <span className="text-[13px]">{check.label}</span>
                    <span className={ok ? "badge badge-ok" : "badge badge-critical"}>{checkLabel(ok)}</span>
                  </li>
                );
              })}
            </ul>
          </div>
        ) : null}
        {scores.length > 0 ? (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Overall</th>
                  <th>SEO</th>
                  <th>Readability</th>
                  <th>Time</th>
                </tr>
              </thead>
              <tbody>
                {scores.map((scoreRow) => (
                  <tr key={scoreRow.id}>
                    <td className="num">{scoreRow.overall}</td>
                    <td className="num">{scoreRow.seoScore}</td>
                    <td className="num">{scoreRow.readabilityScore}</td>
                    <td>{formatTimestamp(scoreRow.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
      </form>
    </div>
  );
}
