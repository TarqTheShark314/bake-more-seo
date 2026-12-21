"use client";

import { useActionState } from "react";
import type { ClientPackFormState } from "@/app/actions/client-pack";

const initial: ClientPackFormState = { error: null, summary: null, rows: [] };

const SAMPLE = `domain,name,business_summary,seed_keywords,competitors,market,notes
riverbendcattlecompany.com,Riverbend Cattle Company,"Sells grass-fed beef boxes to households.","grass fed beef|beef boxes",rivalranch.com,2840:en,Optional note is not stored`;

export function ClientPackForm({ action }: { action: (prev: ClientPackFormState, formData: FormData) => Promise<ClientPackFormState> }) {
  const [state, formAction, pending] = useActionState(action, initial);
  return (
    <form action={formAction} className="card space-y-4 p-5">
      <p className="lede">
        Columns: domain, name, business_summary, seed_keywords, competitors, location_code, language_code, market, notes. Domain also accepts
        website, url, target, and root domain. Name also accepts project. Keywords and competitors accept pipes, semicolons, or commas. A
        United States, United Kingdom, Canada, or Australia location sets the market. Other location text is reported and does not change the
        market. One bad row does not stop the rest. Preview checks the file without writing.
      </p>
      {state.error ? (
        <p role="alert" className="alert alert-error">
          {state.error}
        </p>
      ) : null}
      <label className="block">
        <span className="label">Paste CSV or JSON</span>
        <textarea name="pack" rows={12} className="input font-mono text-xs" defaultValue="" placeholder={SAMPLE} spellCheck={false} />
      </label>
      <label className="block">
        <span className="label">Or upload a file</span>
        <span className="hint">A file replaces the paste box for this import.</span>
        <input name="file" type="file" accept=".csv,.json,text/csv,application/json" className="input" />
      </label>
      <label className="flex items-center gap-2 text-sm">
        <input name="preview" type="checkbox" className="h-4 w-4" />
        Preview only. Do not create or update projects.
      </label>
      <button type="submit" className="btn btn-primary" disabled={pending}>
        {pending ? "Importing…" : "Import client pack"}
      </button>
      {state.summary ? <p className="text-sm font-medium">{state.summary}</p> : null}
      {state.rows.length > 0 ? (
        <ul className="space-y-2 text-[13px]">
          {state.rows.map((row) => (
            <li key={`${row.domain}-${row.action}-${row.message}`}>
              <span className={row.action === "error" ? "badge badge-critical" : "badge badge-ok"}>{row.action}</span>
              <span className="ml-2 font-mono text-xs">{row.domain}</span>
              <span className="mt-1 block text-muted-foreground">{row.message}</span>
              {row.notes ? <span className="mt-1 block text-muted-foreground">Note (not stored): {row.notes}</span> : null}
            </li>
          ))}
        </ul>
      ) : null}
    </form>
  );
}
