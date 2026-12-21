"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { runAeoSurfacesAction } from "@/app/actions/aeo";
import { mergeSurfaceRuns } from "@/lib/aeo/surface-view";
import type { AeoSurfaceRun } from "@/lib/store/types";

const KIND_LABEL = {
  ai_mode: "AI Mode",
  keyword_volume: "AI keyword volume",
  visibility: "AI Visibility Overview",
  mention_index: "Mention index",
} as const;

function costLabel(run: AeoSurfaceRun): string {
  if (run.costState === "none") return "No charge";
  if (run.costState === "unknown") return "Unknown";
  if (run.costState === "reserved") return "Reserved estimate. The provider did not send a cost.";
  if (run.costUsd === null) return "Unknown";
  if (run.mode === "mock") return `$${run.costUsd.toFixed(4)} fixture`;
  return `$${run.costUsd.toFixed(4)}`;
}

function statusLabel(status: AeoSurfaceRun["status"]): string {
  if (status === "off") return "Off";
  if (status === "ok") return "Checked";
  if (status === "partial") return "Partial";
  if (status === "unsupported") return "Unsupported";
  if (status === "blocked") return "Budget stop";
  return "Error";
}

export function AeoSurfacesPanel({ projectId, runs, monthStart }: { projectId: string; runs: AeoSurfaceRun[]; monthStart: string }) {
  const router = useRouter();
  const [domain, setDomain] = useState("");
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const latest = mergeSurfaceRuns(runs, new Date(monthStart));

  async function runSurfaces() {
    setPending(true);
    setMessage(null);
    setError(null);
    try {
      const result = await runAeoSurfacesAction(projectId, domain.trim() || undefined);
      if (result.ok) setMessage(result.message);
      else setError(result.error);
      router.refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "AI search surfaces failed.");
    } finally {
      setPending(false);
    }
  }

  return (
    <section className="card space-y-4 p-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="section-title">AI search surfaces</h2>
          <p className="text-sm text-muted-foreground">
            AI Mode is separate from Google AI Overviews. Each paid call stays off until its flag is 1. A missing result stays unknown.
          </p>
        </div>
        <button type="button" className="btn btn-primary" disabled={pending} onClick={() => void runSurfaces()}>
          {pending ? "Running…" : "Refresh surfaces"}
        </button>
      </div>
      <label className="block max-w-md text-sm">
        <span className="label">Visibility domain</span>
        <input className="input" value={domain} placeholder="Leave blank to use this project" onChange={(event) => setDomain(event.target.value)} />
      </label>
      {message ? <p className="alert alert-note">{message}</p> : null}
      {error ? <p role="alert" className="alert alert-error">{error}</p> : null}
      <div className="grid gap-3 lg:grid-cols-2">
        {(["ai_mode", "keyword_volume", "visibility", "mention_index"] as const).map((kind) => {
          const run = latest.get(kind);
          return (
            <article key={kind} className="space-y-2 rounded-lg border border-border p-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-semibold">{KIND_LABEL[kind]}</h3>
                <span className="badge">{run ? statusLabel(run.status) : "Not run"}</span>
              </div>
              {run ? (
                <>
                  <p className="text-sm">{run.error ?? "Stored from the last refresh."}</p>
                  <p className="font-mono text-xs text-muted-foreground">{costLabel(run)} · {run.mode}</p>
                  <SurfaceSummary run={run} />
                </>
              ) : (
                <p className="text-sm text-muted-foreground">Not run yet. Nothing here is a zero.</p>
              )}
            </article>
          );
        })}
      </div>
    </section>
  );
}

function SurfaceSummary({ run }: { run: AeoSurfaceRun }) {
  const summary = run.summary;
  if (!summary || typeof summary !== "object") return null;
  const record = summary as Record<string, unknown>;
  if (run.kind === "mention_index" && Array.isArray(record.catalog)) {
    return (
      <ul className="space-y-1 text-sm">
        {record.catalog.map((item) => {
          if (!item || typeof item !== "object") return null;
          const row = item as { platform?: string; label?: string; support?: string; reason?: string | null };
          return (
            <li key={row.platform}>
              {row.label ?? row.platform}: {row.support === "supported" ? "supported" : "unsupported"}
              {row.reason ? `. ${row.reason}` : ""}
            </li>
          );
        })}
      </ul>
    );
  }
  if (run.kind === "visibility" && Array.isArray(record.platforms)) {
    return (
      <ul className="space-y-1 text-sm">
        {record.platforms.map((item) => {
          if (!item || typeof item !== "object") return null;
          const row = item as { platform?: string; state?: string; mentions?: number; reason?: string };
          const value = row.state === "known" && typeof row.mentions === "number" ? String(row.mentions) : "unknown";
          return (
            <li key={row.platform}>
              {row.platform}: {value}
              {row.state !== "known" && row.reason ? `. ${row.reason}` : ""}
            </li>
          );
        })}
      </ul>
    );
  }
  if (run.kind === "keyword_volume" && Array.isArray(record.rows)) {
    return (
      <ul className="space-y-1 text-sm">
        {record.rows.map((item) => {
          if (!item || typeof item !== "object") return null;
          const row = item as { keyword?: string; state?: string; aiSearchVolume?: number | null; reason?: string | null };
          const value = row.state === "known" && typeof row.aiSearchVolume === "number" ? String(row.aiSearchVolume) : "unknown";
          return (
            <li key={row.keyword}>
              {row.keyword}: {value}
              {row.state !== "known" && row.reason ? `. ${row.reason}` : ""}
            </li>
          );
        })}
      </ul>
    );
  }
  if (run.kind === "ai_mode" && Array.isArray(record.prompts)) {
    return (
      <ul className="space-y-1 text-sm">
        {record.prompts.map((item, index) => {
          if (!item || typeof item !== "object") return null;
          const row = item as { prompt?: string; answer?: string; mentioned?: boolean | null; reason?: string | null };
          const mentioned = row.mentioned === true ? "mentioned" : row.mentioned === false ? "not mentioned" : "not measured";
          return (
            <li key={`${row.prompt ?? "prompt"}-${index}`}>
              {row.answer ?? "not_checked"} · {mentioned}
              {row.reason ? `. ${row.reason}` : ""}
            </li>
          );
        })}
      </ul>
    );
  }
  return null;
}
