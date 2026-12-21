"use client";

import { useActionState } from "react";
import { parseBotLogAction, type BotLogState } from "@/app/actions/bot-logs";

const initial: BotLogState = { error: null, report: null };

export function BotLogWorkspace({ projectId }: { projectId: string }) {
  const [state, action, pending] = useActionState(parseBotLogAction, initial);
  const report = state.report;
  return (
    <div className="space-y-4">
      <form action={action} className="card space-y-3 p-4">
        <h2 className="section-title">Bot logs</h2>
        <p className="text-sm text-muted-foreground">
          Paste a Combined, W3C, AWS Classic Load Balancer, or Kinsta access log. Nothing is sent to a provider.
        </p>
        <input type="hidden" name="projectId" value={projectId} />
        <textarea name="log" className="input min-h-48 font-mono text-xs" placeholder="Paste a log" />
        <button type="submit" className="btn btn-primary" disabled={pending}>{pending ? "Parsing…" : "Parse log"}</button>
        {state.error ? <p role="alert" className="alert alert-error">{state.error}</p> : null}
      </form>
      {report ? (
        <section className="card space-y-3 p-4">
          <p className="text-sm">{report.reason}</p>
          <p className="font-mono text-xs text-muted-foreground">
            {report.format ?? "unrecognized"} · parsed {report.state === "unknown" || report.parsed === null ? "unknown" : report.parsed} · unparsed {report.state === "unknown" || report.unparsed === null ? "unknown" : report.unparsed}
          </p>
          <p className="text-sm">Googlebot verified: {report.googlebot === null ? "unknown" : report.googlebot}</p>
          <p className="text-sm">Google-Extended is a robots.txt token, not a crawler, so it is not matched to an IP range.</p>
          <p className="text-sm">
            IP range snapshot: {report.rangeSnapshots.map((row) => `${row.name} ${row.creationTime.slice(0, 10)}`).join(", ")}
          </p>
          <p className="text-sm">
            AI bots verified: {report.state === "unknown" ? "unknown" : report.aiBots.length === 0 ? "none" : report.aiBots.map((bot) => `${bot.name} ${bot.hits}`).join(", ")}
          </p>
          <p className="text-sm">
            Unverified user agent: {report.state === "unknown" ? "unknown" : report.unverified.length === 0 ? "none" : report.unverified.map((bot) => `${bot.name} ${bot.hits}`).join(", ")}
          </p>
          <CountList title="Pages" rows={report.pages} />
          <CountList title="Status codes" rows={report.statuses} />
          <CountList title="File types" rows={report.fileTypes} />
        </section>
      ) : null}
    </div>
  );
}

function CountList({ title, rows }: { title: string; rows: Array<{ key: string; hits: number }> }) {
  if (rows.length === 0) return null;
  return (
    <div>
      <h3 className="font-semibold">{title}</h3>
      <ul className="text-sm">
        {rows.map((row) => (
          <li key={`${title}-${row.key}`}>{row.key}: {row.hits}</li>
        ))}
      </ul>
    </div>
  );
}
