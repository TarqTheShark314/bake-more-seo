import { revokeMonthlyReportAction, saveMonthlyReportAction } from "@/app/actions/monthly-report";
import type { MonthlyReportSnapshot } from "@/lib/reports/monthly";

export function MonthlyReportView({
  snapshot,
  projectId,
  sharePath,
  pdfHref,
  showSave,
}: {
  snapshot: MonthlyReportSnapshot;
  projectId: string;
  sharePath: string | null;
  pdfHref: string;
  showSave: boolean;
}) {
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="section-title">Monthly report</h2>
          <p className="lede mt-1">
            {snapshot.projectName} · {snapshot.domain} · {snapshot.period}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <a className="btn btn-secondary" href={pdfHref}>
            Download PDF
          </a>
          {showSave ? (
            <form action={saveMonthlyReportAction}>
              <input type="hidden" name="projectId" value={projectId} />
              <button type="submit" className="btn btn-primary">
                Save client link
              </button>
            </form>
          ) : null}
          {showSave && sharePath ? (
            <form action={revokeMonthlyReportAction}>
              <input type="hidden" name="projectId" value={projectId} />
              <button type="submit" className="btn btn-secondary">
                Revoke client link
              </button>
            </form>
          ) : null}
        </div>
      </div>
      <p className="lede">This report is not emailed or posted to Slack. Saving a client link does not send it.</p>
      {sharePath ? (
        <p className="text-sm">
          Client link <a className="link" href={sharePath}>{sharePath}</a>
        </p>
      ) : (
        <p className="text-sm">No client link is saved for {snapshot.period}.</p>
      )}
      {snapshot.sections.map((item) => (
        <section key={item.id} className="card space-y-2 p-4">
          <h3 className="text-sm font-semibold">{item.title}</h3>
          {item.lines.map((line, index) => (
            <p key={`${item.id}-${index}`} className={item.status === "missing" ? "alert alert-note" : "text-sm"}>
              {line}
            </p>
          ))}
        </section>
      ))}
    </div>
  );
}
