"use client";

import { useActionState, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { runAeoCheckAction, saveAeoPromptsAction, type AeoFormState } from "@/app/actions/aeo";
import { EmptyState } from "@/components/empty-state";
import { OffNicheNote } from "@/components/off-niche";
import { KpiStrip, Stat } from "@/components/stats";
import { enginesCoveringLabel } from "@/lib/aeo/aggregate";
import { AEO_READINESS_CODES, type AeoEngine, type ReadinessRow, type ShareRow } from "@/lib/aeo/types";
import { formatCheckedAt } from "@/lib/format";
import { projectNiche } from "@/lib/projects/niche";
import type { AeoIntent } from "@/lib/store/types";

export type AeoPromptRow = { text: string; intent: AeoIntent | null; active: boolean };

export type AeoPageSnapshot = {
  mentionRatePct: number | null;
  citationRatePct: number | null;
  enginesCovering: number | null;
  enginesMeasured: number;
  enginesUnknown: number;
  measuredSlots: number;
  uncheckedSlots: number;
  checkedEngines: number;
  readinessPct: number | null;
  checkedAt: string;
  mode: "mock" | "live";
  promptCount: number;
  costUsd: number;
  rows: Array<{
    prompt: string;
    engine: AeoEngine;
    origin: "live" | "mock" | "rank_aio" | "error" | "unverified";
    mentioned: boolean;
    citedUrl: string | null;
    rankInAnswer: number | null;
    delta: number | null;
    competitorsNamed: string[];
    note: string | null;
  }>;
  engines: Array<{
    engine: AeoEngine;
    mentionCount: number;
    delta: number | null;
    barPct: number;
    share: ShareRow[];
    origin: "vendor" | "derived" | "unchecked" | "unknown";
  }>;
};

export type AeoReadinessView = { score: number; rows: ReadinessRow[] };

type AeoWorkspaceProps = {
  projectId: string;
  primaryDomain: string;
  prompts: AeoPromptRow[];
  snapshot: AeoPageSnapshot | null;
  readiness: AeoReadinessView | null;
  seedKeywords?: string[];
  businessSummary?: string | null;
  vendorMode?: "live" | "mock";
  setupNote?: string | null;
  checkError?: string | null;
};

const INTENTS: AeoIntent[] = ["informational", "commercial", "transactional", "navigational"];
const MAX_PROMPTS = 40;
const initialForm: AeoFormState = { error: null, message: null };

const ENGINE_LABEL: Record<AeoEngine, string> = {
  chatgpt: "ChatGPT",
  perplexity: "Perplexity",
  gemini: "Gemini",
  google_aio: "Google AIO",
  claude: "Claude",
  grok: "Grok",
};

const ENGINE_MODEL: Partial<Record<AeoEngine, string>> = {
  chatgpt: "gpt-4.1-mini via DataForSEO LLM Responses",
  perplexity: "sonar via DataForSEO LLM Responses",
  gemini: "Gemini Flash (latest available) via DataForSEO LLM Responses",
  claude: "claude-haiku-4-5 via DataForSEO LLM Responses",
};

export function AeoWorkspace({
  projectId,
  primaryDomain,
  prompts,
  snapshot,
  readiness,
  seedKeywords = [],
  businessSummary = null,
  vendorMode = "mock",
  setupNote = null,
  checkError = null,
}: AeoWorkspaceProps) {
  const router = useRouter();
  const [rows, setRows] = useState<AeoPromptRow[]>(prompts);
  const promptKey = JSON.stringify(prompts);
  useEffect(() => {
    setRows(prompts);
  }, [promptKey, prompts]);
  const [form, action, saving] = useActionState(saveAeoPromptsAction, initialForm);
  const [pending, setPending] = useState(false);
  const [runError, setRunError] = useState<string | null>(null);
  const [runMessage, setRunMessage] = useState<string | null>(null);
  const readinessPct = snapshot?.readinessPct ?? readiness?.score ?? null;

  function updateRow(index: number, patch: Partial<AeoPromptRow>) {
    setRows((current) => current.map((row, rowIndex) => (rowIndex === index ? { ...row, ...patch } : row)));
  }

  async function runCheck() {
    setPending(true);
    setRunError(null);
    setRunMessage(null);
    try {
      const result = await runAeoCheckAction(projectId);
      if (result.ok) setRunMessage(result.message);
      else setRunError(result.error);
      router.refresh();
    } catch (error) {
      setRunError(error instanceof Error ? error.message : "AEO check failed.");
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="space-y-4">
      <section className="card space-y-4 p-5">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 className="section-title">Monthly AEO</h2>
            <p className="lede mt-1 max-w-2xl">
              {vendorMode === "live"
                ? `Buyer prompts for ${primaryDomain}. ChatGPT, Perplexity, Gemini, and Claude are DataForSEO LLM Responses. Prompt-level Google AIO is a separate organic SERP when that flag is on. Grok has no DataForSEO LLM Responses endpoint, so a live check records that instead of a simulated answer.`
                : `Buyer prompts for ${primaryDomain}. Mock mode stays on this machine and does not call DataForSEO.`}
            </p>
            <OffNicheNote texts={rows.map((row) => row.text)} niche={projectNiche({ seedKeywords, businessSummary })} noun="prompt" />
          </div>
          <button type="button" className="btn btn-primary" disabled={pending || rows.filter((row) => row.active && row.text.trim()).length === 0} onClick={() => void runCheck()}>
            {pending ? "Checking…" : "Run monthly check"}
          </button>
        </div>
        {rows.filter((row) => row.active && row.text.trim()).length === 0 ? (
          <p className="alert alert-note">
            No prompts yet. A check does not run until this project has at least one prompt.{" "}
            <a className="link" href="#aeo-prompts">Add a prompt</a>
          </p>
        ) : null}
        {setupNote ? <p className="alert alert-note">{setupNote}</p> : null}
        {runError || checkError ? (
          <p role="alert" className="alert alert-error">
            {runError || checkError}
          </p>
        ) : null}
        {runMessage ? <p className="alert alert-info">{runMessage}</p> : null}
        <form id="aeo-prompts" action={action} className="space-y-3">
          <input type="hidden" name="projectId" value={projectId} />
          <input type="hidden" name="prompts" value={JSON.stringify(rows)} />
          <div className="space-y-3">
            {rows.map((row, index) => (
              <div key={index} className="grid gap-3 lg:grid-cols-[1fr_12rem_auto] lg:items-end">
                <label className="block">
                  <span className="label">Prompt {index + 1}</span>
                  <input
                    value={row.text}
                    onChange={(event) => updateRow(index, { text: event.target.value })}
                    className="input"
                    maxLength={500}
                  />
                </label>
                <label className="block">
                  <span className="label">Intent</span>
                  <select
                    value={row.intent ?? ""}
                    onChange={(event) => updateRow(index, { intent: event.target.value === "" ? null : (event.target.value as AeoIntent) })}
                    className="input"
                  >
                    <option value="">{"\u00a0"}</option>
                    {INTENTS.map((intent) => (
                      <option key={intent} value={intent}>
                        {intent}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="inline-flex items-center gap-2 pb-2 text-sm">
                  <input type="checkbox" checked={row.active} onChange={(event) => updateRow(index, { active: event.target.checked })} />
                  Active
                </label>
              </div>
            ))}
          </div>
          {form.error ? (
            <p role="alert" className="alert alert-error">
              {form.error}
            </p>
          ) : null}
          {form.message ? <p className="alert alert-info">{form.message}</p> : null}
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className="btn btn-secondary"
              disabled={rows.length >= MAX_PROMPTS}
              onClick={() => setRows((current) => (current.length >= MAX_PROMPTS ? current : [...current, { text: "", intent: null, active: true }]))}
            >
              Add prompt
            </button>
            <button type="submit" className="btn btn-secondary" disabled={saving}>
              {saving ? "Saving…" : "Save prompts"}
            </button>
          </div>
        </form>
      </section>

      <KpiStrip>
        <Stat
          label="Mention rate"
          value={percentOrDash(snapshot?.mentionRatePct ?? null)}
          note={snapshot ? (snapshot.uncheckedSlots > 0 ? `${snapshot.measuredSlots} checked results. ${snapshot.uncheckedSlots} not checked are excluded.` : `${snapshot.promptCount} active prompts`) : "No completed check"}
        />
        <Stat label="Engines covering the brand" value={snapshot ? enginesCoveringLabel(snapshot) : "—"} note={snapshot && snapshot.enginesUnknown > 0 ? "partial engine coverage" : "of 6 engine names"} />
        <Stat label="AEO readiness" value={percentOrDash(readinessPct)} note={readiness ? "Latest completed audit" : "No completed audit"} />
        <Stat label="Citation rate" value={percentOrDash(snapshot?.citationRatePct ?? null)} note="Own-domain citations" />
      </KpiStrip>
      {snapshot ? (
        <p className="text-xs text-muted-foreground">
          Checked {formatCheckedAt(snapshot.checkedAt)} · {snapshot.mode} · {snapshot.promptCount} prompts · ${snapshot.costUsd.toFixed(2)}
        </p>
      ) : null}

      {snapshot ? (
        <>
          <section className="card overflow-hidden">
            <div className="px-5 pt-5">
              <h2 className="section-title">Prompts vs prior month</h2>
            </div>
            <div className="mt-3 overflow-x-auto">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Prompt</th>
                    <th>Engine</th>
                    <th>Source</th>
                    <th>Mentioned</th>
                    <th>Cited URL</th>
                    <th>Rank</th>
                    <th>Change</th>
                    <th>Competitors</th>
                  </tr>
                </thead>
                <tbody>
                  {snapshot.rows.map((row) => (
                    <tr key={`${row.prompt}-${row.engine}`}>
                      <td>{row.prompt}</td>
                      <td>
                        {ENGINE_LABEL[row.engine]}
                        {ENGINE_MODEL[row.engine] ? <span className="mt-1 block text-xs text-muted-foreground">{ENGINE_MODEL[row.engine]}</span> : null}
                      </td>
                      <td>{sourceLabel(row.origin)}</td>
                      <td>{row.origin === "error" ? "Not checked" : row.mentioned ? "Yes" : "No"}</td>
                      <td className="max-w-xs truncate font-mono text-xs">{row.origin === "error" ? row.note ?? "—" : row.citedUrl ?? "—"}</td>
                      <td className="num">{citationOrderLabel(row.engine, row.rankInAnswer)}</td>
                      <td>{deltaLabel(row.delta)}</td>
                      <td className="max-w-xs truncate text-xs">{row.competitorsNamed.length > 0 ? row.competitorsNamed.join(", ") : "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
          <section className="space-y-3">
            <h2 className="section-title">Mention volume</h2>
            <div className="space-y-3">
              {snapshot.engines.map((engine) => (
                <article key={engine.engine} className="card space-y-3 p-4">
                  <div className="flex items-end justify-between gap-3">
                    <div>
                      <p className="kicker">{ENGINE_LABEL[engine.engine]}</p>
                      {ENGINE_MODEL[engine.engine] ? <p className="text-xs text-muted-foreground">{ENGINE_MODEL[engine.engine]}</p> : null}
                      <p className="mt-1 font-mono text-2xl font-semibold tabular-nums">{engine.origin === "unknown" ? "unknown" : engine.origin === "unchecked" ? "Not checked" : engine.mentionCount}</p>
                    </div>
                    <p className="font-mono text-sm tabular-nums">{mentionDelta(engine.delta)}</p>
                  </div>
                  {engine.origin === "unchecked" ? <p className="text-xs text-muted-foreground">Not a measured mention count.</p> : null}
                  {engine.engine === "google_aio" && engine.origin === "vendor" ? <p className="text-xs text-muted-foreground">Index mention count</p> : null}
                  <div className="mt-2 h-1.5 rounded bg-border">
                    <div className="h-1.5 rounded bg-foreground" style={{ width: `${engine.origin === "unchecked" ? 0 : engine.barPct}%` }} />
                  </div>
                  {engine.origin === "unchecked" ? null : <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                    {engine.share.map((voice) => (
                      <div key={`${engine.engine}-${voice.domain}`}>
                        <p className="kicker">{voice.role === "primary" ? "Your domain" : "Competitor"}</p>
                        <p className="mt-1 truncate font-mono text-xs">{voice.domain}</p>
                        <p className="mt-2 font-mono text-sm font-semibold tabular-nums">{voice.sharePct.toFixed(1)}%</p>
                      </div>
                    ))}
                  </div>}
                </article>
              ))}
            </div>
          </section>
        </>
      ) : (
        <EmptyState
          title={checkError ? "No completed AEO check" : "No AEO check yet"}
          description={
            checkError
              ? "A saved check failed. That is not the same as a check that never ran. This saved error does not validate a later request change."
              : "The monthly check has not run for this project. Save prompts, then run it. The scheduled job does the same thing every 30 days."
          }
        />
      )}

      <section className="space-y-3">
        <h2 className="section-title">Readiness</h2>
        {readiness ? (
          <ul className="card divide-y divide-border">
            {AEO_READINESS_CODES.map((code) => {
              const row = readiness.rows.find((item) => item.code === code);
              if (!row) return null;
              return (
                <li key={code}>
                  <Link href={`/projects/${projectId}/audit`} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 text-sm hover:bg-muted">
                    <span className="font-mono text-xs">{row.code}</span>
                    <span className={row.pass ? "badge badge-win" : "badge badge-neutral"}>{row.pass ? "Pass" : "Fail"}</span>
                    <span className="text-muted-foreground">{row.openCount} open</span>
                    <span className="capitalize text-muted-foreground">{row.worstOpenSeverity ?? "—"}</span>
                  </Link>
                </li>
              );
            })}
          </ul>
        ) : (
          <EmptyState
            title="No audit yet"
            description="Readiness is scored from the latest completed audit."
            action={{ href: `/projects/${projectId}/audit`, label: "Open audit" }}
          />
        )}
      </section>
    </div>
  );
}

export function citationOrderLabel(engine: AeoEngine, rankInAnswer: number | null): string {
  if (engine === "grok" || engine === "google_aio") {
    return rankInAnswer === null ? "—" : `Citation order ${rankInAnswer}`;
  }
  return rankInAnswer === null ? "—" : String(rankInAnswer);
}

function sourceLabel(origin: "live" | "mock" | "rank_aio" | "error" | "unverified"): string {
  if (origin === "live") return "Live response";
  if (origin === "rank_aio") return "Rank check";
  if (origin === "error") return "Not checked";
  if (origin === "unverified") return "Web search was not confirmed";
  return "Simulated";
}

function percentOrDash(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return "—";
  return `${value.toFixed(1)}%`;
}

function deltaLabel(delta: number | null) {
  if (delta === null) return <span className="text-muted-foreground">—</span>;
  if (delta === 0) return <span className="badge badge-neutral">0</span>;
  const improved = delta > 0;
  const text = improved ? `+${delta}` : String(delta);
  return <span className={improved ? "badge badge-win" : "badge badge-neutral"}>{text}</span>;
}

function mentionDelta(delta: number | null): string {
  if (delta === null) return "—";
  if (delta > 0) return `+${delta}`;
  return String(delta);
}
