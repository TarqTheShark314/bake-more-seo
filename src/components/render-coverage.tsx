import { RENDER_CAP_PER_RUN } from "@/lib/audits/render-decision";
import type { AuditCoverage, RenderState } from "@/lib/audits/types";
import type { RenderPageRow, RenderSettings } from "@/lib/store/types";
import { RenderSettingsForm } from "@/components/render-settings-form";

const STATE_LABEL: Record<RenderState, string> = {
  rendered: "Rendered",
  raw: "Raw HTML only",
  render_failed: "Render failed",
  not_needed: "Not needed",
};

export function RenderCoveragePanel({
  projectId,
  coverage,
  pages,
  available,
  settings,
}: {
  projectId: string;
  coverage: AuditCoverage | null;
  pages: RenderPageRow[];
  available: boolean;
  settings: RenderSettings;
}) {
  const counts = countStates(pages);
  return (
    <section className="card space-y-3 p-4">
      <h2 className="section-title">JavaScript rendering</h2>
      <p className="text-sm">
        A browser runs only for a JavaScript shell, or for other HTML when this project opts in. Each pass renders at most {RENDER_CAP_PER_RUN} pages, one viewport at a time unless both are selected. Third-party hosts, private addresses, forms, and downloads are blocked.
      </p>
      {coverage === null ? (
        <p className="text-sm">No completed crawl is stored, so render coverage is unknown.</p>
      ) : (
        <p className="text-sm">
          Crawl coverage: {coverage === "partial" ? "Partial" : "Complete"}. Rendered {counts.rendered}. Not needed {counts.notNeeded}. Raw, not rendered {counts.raw}. Render failed {counts.renderFailed}. JavaScript-unrendered {counts.raw + counts.renderFailed}.
        </p>
      )}
      {!available ? <p className="text-sm">Render state is unknown until migration 0028 is applied.</p> : null}
      {pages.length === 0 && coverage !== null && available ? <p className="text-sm">This crawl did not store per-page render state.</p> : null}
      {pages.some((page) => (page.detail ?? "").includes("deployment protection (401)")) ? (
        <p className="text-sm">Render blocked by deployment protection (401).</p>
      ) : null}
      {pages.length > 30 ? <p className="text-sm">Showing 30 of {pages.length} pages.</p> : null}
      {pages.length > 0 ? (
        <ul className="space-y-1 text-sm">
          {pages.slice(0, 30).map((page) => (
            <li key={page.url}>
              {STATE_LABEL[page.renderState]} · {page.url}
              {page.detail ? ` · ${page.detail}` : ""}
            </li>
          ))}
        </ul>
      ) : null}
      {settings.stored ? (
        <RenderSettingsForm projectId={projectId} optIn={settings.optIn} viewport={settings.viewport} />
      ) : (
        <p className="text-sm">Render preferences stay at the default until migration 0028 is applied: JavaScript shells only, desktop viewport.</p>
      )}
    </section>
  );
}

function countStates(pages: RenderPageRow[]) {
  const counts = { rendered: 0, raw: 0, renderFailed: 0, notNeeded: 0 };
  for (const page of pages) {
    if (page.renderState === "rendered") counts.rendered += 1;
    else if (page.renderState === "raw") counts.raw += 1;
    else if (page.renderState === "render_failed") counts.renderFailed += 1;
    else counts.notNeeded += 1;
  }
  return counts;
}
