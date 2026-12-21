"use client";

import { useState } from "react";
import { runPromptResearchAction } from "@/app/actions/aeo";
import type { Measured } from "@/lib/aeo/insights";
import type { PromptResearchRow } from "@/lib/aeo/prompt-research";

export function PromptResearchPanel({ projectId, ideas }: { projectId: string; ideas: Measured<string[]> }) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reason, setReason] = useState<string | null>(null);
  const [cost, setCost] = useState<string | null>(null);
  const [rows, setRows] = useState<PromptResearchRow[] | null>(null);

  async function run() {
    setPending(true);
    setError(null);
    try {
      const result = await runPromptResearchAction(projectId);
      if (!result.ok) {
        setError(result.error);
      } else {
        setReason(result.reason);
        setCost(result.costLabel);
        setRows(result.rows);
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Prompt research failed.");
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="space-y-2 rounded-lg border border-border p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold">Prompt research</h3>
        <button type="button" className="btn btn-primary" disabled={pending} onClick={() => void run()}>
          {pending ? "Running…" : "Search questions"}
        </button>
      </div>
      <p className="text-sm">{ideas.state === "unknown" ? ideas.reason : `Local ideas, not a vendor result: ${ideas.value.join("; ")}`}</p>
      {reason ? <p className="text-sm">{reason}</p> : null}
      {cost ? <p className="font-mono text-xs text-muted-foreground">{cost}</p> : null}
      {error ? <p role="alert" className="alert alert-error">{error}</p> : null}
      {rows ? (
        <ul className="space-y-1 text-sm">
          {rows.length === 0 ? <li>No questions were returned.</li> : null}
          {rows.map((row) => (
            <li key={`${row.platform ?? "platform"}-${row.question}`}>
              {row.question} · volume {row.aiSearchVolume === null ? "unknown" : row.aiSearchVolume}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">Live question search has not been run in this view.</p>
      )}
    </div>
  );
}
