import type { AeoInsightView, Measured } from "@/lib/aeo/insights";
import { PromptResearchPanel } from "@/components/prompt-research-panel";

function measuredText<T>(measured: Measured<T>, render: (value: T) => string): string {
  if (measured.state === "unknown") return measured.reason;
  return render(measured.value);
}

export function AeoInsights({ projectId, view }: { projectId: string; view: AeoInsightView }) {
  return (
    <section className="card space-y-4 p-4">
      <div>
        <h2 className="section-title">Stored answer reports</h2>
        <p className="text-sm text-muted-foreground">These read saved checks. A failed or unchecked row stays unknown.</p>
      </div>
      <div className="grid gap-3 lg:grid-cols-2">
        <article className="space-y-2 rounded-lg border border-border p-3">
          <h3 className="font-semibold">Mention trend</h3>
          <p className="text-sm">{view.trends.state === "unknown" ? view.trends.reason : `${view.trends.value.filter((point) => point.state === "known").length} measured points.`}</p>
          {view.trends.state !== "unknown" ? (
            <ul className="space-y-1 text-sm">
              {view.trends.value.map((point, index) => (
                <li key={`${point.checkedAt}-${point.engine}-${index}`}>
                  {point.engine}: {point.state === "known" ? point.mentionCount : "unknown"}
                  {point.reason ? `. ${point.reason}` : ""}
                </li>
              ))}
            </ul>
          ) : null}
        </article>
        <article className="space-y-2 rounded-lg border border-border p-3">
          <h3 className="font-semibold">Share of voice</h3>
          <ul className="space-y-1 text-sm">
            {view.shares.map((row) => (
              <li key={row.engine}>
                {row.engine}: {row.share.state === "known" ? row.share.value.map((item) => `${item.domain} ${item.sharePct.toFixed(1)}%`).join(", ") : row.share.reason}
              </li>
            ))}
          </ul>
        </article>
        <article className="space-y-2 rounded-lg border border-border p-3">
          <h3 className="font-semibold">Narrative drivers</h3>
          <p className="text-sm">{measuredText(view.drivers, (rows) => rows.map((row) => `${row.token} (${row.count})`).join(", "))}</p>
        </article>
        <article className="space-y-2 rounded-lg border border-border p-3">
          <h3 className="font-semibold">Sentiment</h3>
          <ul className="space-y-1 text-sm">
            {view.sentiment.length === 0 ? <li>No stored answers. Sentiment is not neutral and not zero.</li> : null}
            {view.sentiment.map((row, index) => (
              <li key={`${row.engine}-${index}`}>{row.engine}: {row.state}. {row.reason}</li>
            ))}
          </ul>
        </article>
        <article className="space-y-2 rounded-lg border border-border p-3">
          <h3 className="font-semibold">Cited domains and pages</h3>
          <p className="text-sm">{view.cited.state === "unknown" ? view.cited.reason : view.cited.value.length === 0 ? "Measured answers cited no domains." : view.cited.value.map((row) => `${row.domain} ${row.citations}${row.client ? " (client)" : ""}`).join(", ")}</p>
          <p className="text-sm">{view.pages.state === "unknown" ? view.pages.reason : view.pages.value.length === 0 ? "No client page was cited in the measured answers." : view.pages.value.map((row) => row.url).join(", ")}</p>
        </article>
        <article className="space-y-2 rounded-lg border border-border p-3">
          <h3 className="font-semibold">Prompt gaps and sources</h3>
          <p className="text-sm">{view.gaps.state === "unknown" ? view.gaps.reason : view.gaps.value.length === 0 ? "No measured prompt names a competitor without the client." : view.gaps.value.map((row) => `${row.prompt}: ${row.competitors.join(", ")}`).join(" · ")}</p>
          {view.gaps.state === "partial" ? <p className="text-sm">{view.gaps.reason}</p> : null}
          <p className="text-sm">{view.sources.state === "unknown" ? view.sources.reason : view.sources.value.length === 0 ? "No outside source was cited." : view.sources.value.map((row) => `${row.domain} ${row.citations}`).join(", ")}</p>
        </article>
        <article className="space-y-2 rounded-lg border border-border p-3">
          <h3 className="font-semibold">Questions and intent</h3>
          <p className="text-sm">{view.questions.state === "unknown" ? view.questions.reason : view.questions.value.map((row) => `${row.intent}: ${row.mentionRatePct === null ? "mention rate unknown" : `${row.mentionRatePct.toFixed(0)}% mentioned`}`).join(" · ")}</p>
        </article>
        <article className="space-y-2 rounded-lg border border-border p-3">
          <h3 className="font-semibold">Raw answers</h3>
          <ul className="max-h-48 space-y-1 overflow-auto text-sm">
            {view.answers.length === 0 ? <li>No answers stored.</li> : null}
            {view.answers.map((row, index) => (
              <li key={`${row.engine}-${index}`}><span className="badge">{row.state}</span> {row.engine}: {row.text}</li>
            ))}
          </ul>
        </article>
      </div>
      <PromptResearchPanel projectId={projectId} ideas={view.ideas} />
    </section>
  );
}
