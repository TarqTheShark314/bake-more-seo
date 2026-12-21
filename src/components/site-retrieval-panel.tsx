import { ANSWER_THRESHOLD, RETRIEVAL_MAX_PAGES, RETRIEVAL_MAX_STEPS } from "@/lib/aeo/site-retrieval";
import type { SiteRetrievalRow } from "@/lib/store/types";

export function SiteRetrievalPanel({
  rows,
  available,
  activePrompts,
  coverage,
  hasCrawl,
}: {
  rows: SiteRetrievalRow[];
  available: boolean;
  activePrompts: number;
  coverage: "complete" | "partial" | null;
  hasCrawl: boolean;
}) {
  const answered = rows.filter((row) => row.state === "answered").length;
  const measured = rows.filter((row) => row.state === "answered" || row.state === "not_observed").length;
  const unknown = rows.filter((row) => row.state === "unknown").length;
  const errors = rows.filter((row) => row.state === "error").length;
  const showFraction = hasCrawl && coverage === "complete" && measured > 0;

  return (
    <section className="card space-y-3 p-4">
      <h2 className="section-title">On-site retrievability</h2>
      <p className="text-sm">
        On-site retrievability walks this site for each active prompt and records whether the page text contains the prompt&apos;s words. It is not an engine citation. The method is token_overlap_v1 unless a step says otherwise. Page text is untrusted and is not followed as instructions. not_observed means the walk checked up to {RETRIEVAL_MAX_PAGES} pages and {RETRIEVAL_MAX_STEPS} steps and the stored text did not reach a {Math.round(ANSWER_THRESHOLD * 100)}% overlap with the prompt.
      </p>
      {!hasCrawl ? <p className="text-sm">No completed crawl is stored, so on-site answerability is unknown.</p> : null}
      {hasCrawl && !available ? <p className="text-sm">On-site retrieval is unknown until migration 0028 is applied.</p> : null}
      {hasCrawl && available && activePrompts === 0 ? <p className="text-sm">No active prompts are saved, so on-site answerability is unknown.</p> : null}
      {hasCrawl && available && activePrompts > 0 && rows.length === 0 ? (
        <p className="text-sm">No retrieval trace is stored for this crawl, so on-site answerability is unknown.</p>
      ) : null}
      {hasCrawl && available && rows.length > 0 && !showFraction ? (
        <p className="text-sm">
          Answerability is unknown{unknown > 0 ? ` for ${unknown} prompt${unknown === 1 ? "" : "s"}` : ""}.
          {errors > 0 ? ` ${errors} error${errors === 1 ? "" : "s"}.` : ""}
          {coverage === "partial" ? " A partial crawl is not reported as zero." : ""}
        </p>
      ) : null}
      {showFraction ? (
        <p className="text-sm">
          Observed {answered} of {measured} measured prompts. Unknown {unknown}. Errors {errors}. This is a count, not a combined score.
        </p>
      ) : null}
      {rows.length > 0 ? (
        <ul className="space-y-3 text-sm">
          {rows.map((row) => (
            <li key={row.id}>
              <p>
                {row.state} · {row.promptText} · {row.methodId}
              </p>
              {row.trace.steps.length === 0 ? <p>No navigation steps were stored.</p> : null}
              <ol className="mt-1 space-y-1">
                {row.trace.steps.map((step, index) => (
                  <li key={`${row.id}-${index}`}>
                    {step.action} · {step.url} · status {step.status ?? "unknown"} · render {step.renderState} · {step.methodId}
                    {step.excerpt ? ` · ${step.excerpt}` : ""}
                  </li>
                ))}
              </ol>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
