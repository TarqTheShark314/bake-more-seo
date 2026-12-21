"use client";

import { useActionState } from "react";
import { discoverCompetitorsAction } from "@/app/actions/research";
import type { CompetitorDomainRow } from "@/lib/dataforseo/types";
import { formatCount, formatDecimal } from "@/lib/format";

export function CompetitorDiscovery({
  projectId,
  rows,
}: {
  projectId: string;
  rows: CompetitorDomainRow[];
}) {
  const [state, action, pending] = useActionState(discoverCompetitorsAction, { error: null });
  return (
    <section className="card space-y-3 p-5">
      <header>
        <h2 className="section-title">Shared organic competitors</h2>
        <p className="lede">
          Domains that rank for the same organic keywords as this site, from DataForSEO competitors_domain. A domain is not suggested because its name looks like this one.
        </p>
      </header>
      <form action={action} className="flex flex-wrap items-center gap-3">
        <input type="hidden" name="projectId" value={projectId} />
        <button type="submit" className="btn btn-secondary" disabled={pending}>
          {pending ? "Looking…" : "Find competitors"}
        </button>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" name="refresh" />
          Refresh stored results
        </label>
      </form>
      {state.error ? (
        <p role="alert" className="alert alert-error">
          {state.error}
        </p>
      ) : null}
      {rows.length === 0 ? (
        <p className="text-[13px] text-muted-foreground">No shared-ranking competitors stored yet.</p>
      ) : (
        <ul className="space-y-2">
          {rows.map((row) => (
            <li key={row.domain} className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
              <span className="font-mono text-xs">{row.domain}</span>
              <span className="text-muted-foreground">
                {formatCount(row.intersections)} shared keywords
                {row.avgPosition !== null ? ` · avg position ${formatDecimal(row.avgPosition, 0)}` : ""}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
