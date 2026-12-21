import { runBacklinkHistoryAction, saveDisavowAction } from "@/app/actions/backlinks";
import { TOXIC_SPAM_SCORE, disavowFile, type ReviewRow } from "@/lib/backlinks/disavow";
import type { BacklinkGapRow, BacklinkHistoryPoint } from "@/lib/dataforseo/types";

function countCell(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return "—";
  return String(Math.round(value));
}

export function BacklinkHistory({
  projectId,
  domain,
  target,
  history,
  review,
  scoresStored = review.length > 0,
  gap,
  gapError,
  historyError,
}: {
  projectId: string;
  domain: string;
  target: string;
  history: BacklinkHistoryPoint[];
  review: ReviewRow[];
  scoresStored?: boolean;
  gap: BacklinkGapRow[];
  gapError: string | null;
  historyError: string | null;
}) {
  return (
    <section className="card space-y-4 p-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="section-title">New and lost links</h2>
          <p className="lede mt-1">Timeseries, spam scores, and the referring domains a competitor has that this domain does not. Each call stays inside the project budget. A dash is a month the vendor did not count.</p>
        </div>
        <form action={runBacklinkHistoryAction} className="flex flex-wrap items-end gap-2">
          <input type="hidden" name="projectId" value={projectId} />
          <input type="hidden" name="target" value={target} />
          <input type="hidden" name="limit" value="25" />
          <button type="submit" className="btn btn-primary">
            Refresh history
          </button>
        </form>
      </div>
      {historyError ? <p className="alert alert-error">{historyError}</p> : null}
      {history.length === 0 ? <p className="lede">No new or lost series is stored yet.</p> : null}
      {history.length > 0 ? (
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th scope="col">Month</th>
                <th scope="col" className="num">New links</th>
                <th scope="col" className="num">Lost links</th>
                <th scope="col" className="num">New referring</th>
                <th scope="col" className="num">Lost referring</th>
              </tr>
            </thead>
            <tbody>
              {history.map((row) => (
                <tr key={row.date}>
                  <td>{row.date.slice(0, 7)}</td>
                  <td className="num">{countCell(row.newBacklinks)}</td>
                  <td className="num">{countCell(row.lostBacklinks)}</td>
                  <td className="num">{countCell(row.newReferringDomains)}</td>
                  <td className="num">{countCell(row.lostReferringDomains)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      <div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold">Toxic links and disavow</h3>
          <a className="btn btn-secondary" href={`/api/projects/${projectId}/backlinks/disavow`}>
            Download disavow file
          </a>
        </div>
        <p className="lede mt-1">Spam score {TOXIC_SPAM_SCORE} or higher is marked for review. Keep leaves the domain out of the file. Download exports only domains marked disavow.</p>
        {review.length === 0 ? (
          <p className="lede">{scoresStored ? `No stored spam score is ${TOXIC_SPAM_SCORE} or higher.` : "No spam scores are stored yet."}</p>
        ) : null}
        <ul className="mt-2 space-y-2">
          {review.map((row) => (
            <li key={row.domain} className="flex flex-wrap items-center gap-2 text-sm">
              <span className="font-mono text-xs">{row.domain}</span>
              <span>{row.spamScore === null ? "—" : row.spamScore}</span>
              {row.toxic ? <span className="badge badge-critical">review</span> : null}
              <span className="text-muted-foreground">{row.decision}</span>
              <form action={saveDisavowAction}>
                <input type="hidden" name="projectId" value={projectId} />
                <input type="hidden" name="domain" value={row.domain} />
                <input type="hidden" name="spamScore" value={row.spamScore ?? ""} />
                <input type="hidden" name="decision" value="disavow" />
                <button type="submit" className="btn btn-secondary">
                  Disavow
                </button>
              </form>
              <form action={saveDisavowAction}>
                <input type="hidden" name="projectId" value={projectId} />
                <input type="hidden" name="domain" value={row.domain} />
                <input type="hidden" name="spamScore" value={row.spamScore ?? ""} />
                <input type="hidden" name="decision" value="keep" />
                <button type="submit" className="btn btn-secondary">
                  Keep
                </button>
              </form>
            </li>
          ))}
        </ul>
      </div>
      <div>
        <h3 className="text-sm font-semibold">Backlink gap</h3>
        {gapError ? <p className="alert alert-error">{gapError}</p> : null}
        {gap.length === 0 ? <p className="lede">No competitor-only referring domains are stored yet.</p> : null}
        <ul className="mt-2 space-y-1 text-sm">
          {gap.map((row) => (
            <li key={`${row.competitor}-${row.domain}`}>
              <span className="font-mono text-xs">{row.domain}</span>
              <span className="text-muted-foreground"> links to {row.competitor || "a competitor"}</span>
              {row.backlinks === null ? <span> · —</span> : <span> · {row.backlinks} links</span>}
            </li>
          ))}
        </ul>
      </div>
      <p className="sr-only">{disavowFile(domain, review)}</p>
    </section>
  );
}
