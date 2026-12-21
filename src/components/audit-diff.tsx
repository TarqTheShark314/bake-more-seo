import { AUDIT_GAP_NOTE, type AuditDiff, type AuditDiffChange } from "@/lib/audits/diff";
import { issueTitle } from "@/lib/audits/issue-copy";
import type { AuditCoverage } from "@/lib/audits/types";

/** The CSV has every row. A long list here buries the rest of the page. */
const ROWS_SHOWN = 50;

export type AuditDiffRunOption = {
  id: string;
  coverage: AuditCoverage;
  pagesCrawled: number;
  pageCap: number;
  issueCount: number;
  startedAt: string;
};

const GROUPS: Array<{ change: AuditDiffChange; title: string }> = [
  { change: "new", title: "New" },
  { change: "fixed", title: "Fixed" },
  { change: "persisting", title: "Persisting" },
  { change: "gap", title: "Gaps" },
];

function runLabel(run: AuditDiffRunOption): string {
  const when = run.startedAt.slice(0, 10);
  return `${when} · ${run.coverage} · ${run.pagesCrawled}/${run.pageCap} pages · ${run.issueCount} issues`;
}

export function AuditDiffPanel({
  projectId,
  runs,
  baselineId,
  currentId,
  diff,
  emptyReason,
}: {
  projectId: string;
  runs: AuditDiffRunOption[];
  baselineId: string | null;
  currentId: string | null;
  diff: AuditDiff | null;
  emptyReason: string | null;
}) {
  const issuesHref = currentId ? `/api/projects/${projectId}/audit/issues?run=${currentId}` : null;
  const diffHref = baselineId && currentId ? `/api/projects/${projectId}/audit/diff?baseline=${baselineId}&current=${currentId}` : null;

  return (
    <section className="card space-y-4 p-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="section-title">What changed since the last crawl</h2>
          <p className="lede mt-1 max-w-2xl">
            Compare two completed runs. New issues were found on the later run. Fixed issues were absent after that page was fetched. Persisting issues are on both runs. {AUDIT_GAP_NOTE}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {issuesHref ? (
            <a className="btn btn-secondary" href={issuesHref}>
              Download issues CSV
            </a>
          ) : null}
          {diffHref ? (
            <a className="btn btn-secondary" href={diffHref}>
              Download diff CSV
            </a>
          ) : null}
        </div>
      </div>
      {runs.length >= 2 ? (
        <form method="get" className="flex flex-wrap items-end gap-3">
          <label className="text-sm">
            <span className="label">Earlier run</span>
            <select name="baseline" defaultValue={baselineId ?? ""} className="input" aria-label="Earlier run">
              {runs.map((run) => (
                <option key={run.id} value={run.id}>
                  {runLabel(run)}
                </option>
              ))}
            </select>
          </label>
          <label className="text-sm">
            <span className="label">Later run</span>
            <select name="current" defaultValue={currentId ?? ""} className="input" aria-label="Later run">
              {runs.map((run) => (
                <option key={run.id} value={run.id}>
                  {runLabel(run)}
                </option>
              ))}
            </select>
          </label>
          <button type="submit" className="btn btn-primary">
            Compare
          </button>
        </form>
      ) : null}
      {emptyReason ? <p className="alert alert-note">{emptyReason}</p> : null}
      {diff ? (
        <div className="space-y-4">
          <p className="text-sm">
            {diff.counts.new} new · {diff.counts.fixed} fixed · {diff.counts.persisting} persisting · {diff.counts.gap} gaps
          </p>
          {GROUPS.map((group) => {
            const rows = diff.rows.filter((row) => row.change === group.change);
            return (
              <details key={group.change} className="border-t border-border pt-3">
                <summary className="cursor-pointer text-sm font-semibold">
                  {group.title} <span className="font-normal text-muted-foreground">{rows.length.toLocaleString("en-US")}</span>
                </summary>
                {rows.length === 0 ? <p className="lede mt-2">None.</p> : null}
                {rows.length > 0 ? (
                  <ul className="mt-2 space-y-1">
                    {rows.slice(0, ROWS_SHOWN).map((row) => (
                      <li key={`${row.change}-${row.url}-${row.code}`} className="text-[13px]">
                        {issueTitle(row.code)} <span className="font-mono text-xs text-muted-foreground">{row.code}</span> · {row.url}
                        {row.note ? <span className="text-muted-foreground"> · {row.note}</span> : null}
                      </li>
                    ))}
                  </ul>
                ) : null}
                {rows.length > ROWS_SHOWN ? <p className="lede mt-2">Showing {ROWS_SHOWN} of {rows.length.toLocaleString("en-US")}. Download the diff CSV for the rest.</p> : null}
              </details>
            );
          })}
        </div>
      ) : null}
    </section>
  );
}
