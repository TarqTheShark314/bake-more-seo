import { requireUser } from "@/lib/auth/guard";
import { notFound } from "next/navigation";
import { AeoInsights } from "@/components/aeo-insights";
import { SiteRetrievalPanel } from "@/components/site-retrieval-panel";
import { AeoSurfacesPanel } from "@/components/aeo-surfaces";
import { etMonthStart } from "@/lib/cache/ttl";
import { AeoWorkspace, type AeoPageSnapshot, type AeoReadinessView } from "@/components/aeo-workspace";
import { aeoKpis, mentionShare, readinessFromIssues, resultDeltas } from "@/lib/aeo/aggregate";
import { buildAeoInsights } from "@/lib/aeo/insights";
import { AEO_ENGINES } from "@/lib/aeo/types";
import { resolveDataForSeoConfig } from "@/lib/dataforseo/config";
import { aeoSetupBlock } from "@/lib/projects/setup";
import { loadProject, getWorkspaceRuntime } from "@/server/loaders";
import { isUuid } from "@/server/runtime";

export const metadata = { title: "AEO" };
export const maxDuration = 300;

export default async function AeoPage({ params }: { params: Promise<{ projectId: string }> }) {
  await requireUser();
  const { projectId } = await params;
  if (!isUuid(projectId)) notFound();
  const project = await loadProject(projectId);
  if (!project) notFound();
  const runtime = await getWorkspaceRuntime();
  const [prompts, latest, audit, checks, surfaces] = await Promise.all([
    runtime.stores.aeo.listPrompts(projectId),
    runtime.stores.aeo.latestCompleted(projectId),
    runtime.stores.audits.latestCompleted(projectId),
    runtime.stores.aeo.listChecks(projectId, 8),
    runtime.stores.aeo.listSurfaceRunsSince(projectId, etMonthStart(new Date()), ["ai_mode", "keyword_volume", "visibility", "mention_index"]),
  ]);
  const retrieval = audit
    ? await runtime.stores.audits.listSiteRetrievals(projectId, audit.id)
    : { available: true, rows: [] as Awaited<ReturnType<typeof runtime.stores.audits.listSiteRetrievals>>["rows"] };
  const latestAny = checks[0] ?? null;
  const setupNote = aeoSetupBlock(project);
  const checkError =
    latestAny?.status === "failed"
      ? latestAny.error ?? "The last monthly check failed."
      : latestAny?.status === "running"
        ? "The last monthly check did not finish. Run it again."
        : null;
  const vendorMode = resolveDataForSeoConfig(process.env).mode === "live" ? "live" : "mock";
  const shown = latestAny && latestAny.status !== "running" ? latestAny : latest;
  const previous = shown ? await runtime.stores.aeo.previousCompleted(projectId, shown.startedAt) : null;
  const [currentResults, previousResults, currentSnapshots, previousSnapshots, auditIssues] = await Promise.all([
    shown ? runtime.stores.aeo.listResults(projectId, shown.id) : Promise.resolve([]),
    previous ? runtime.stores.aeo.listResults(projectId, previous.id) : Promise.resolve([]),
    shown ? runtime.stores.aeo.listSnapshots(projectId, shown.id) : Promise.resolve([]),
    previous ? runtime.stores.aeo.listSnapshots(projectId, previous.id) : Promise.resolve([]),
    audit ? runtime.stores.audits.listIssues(projectId, audit.id) : Promise.resolve([]),
  ]);

  const readiness: AeoReadinessView | null = audit ? readinessFromIssues(auditIssues) : null;
  let snapshot: AeoPageSnapshot | null = null;
  if (shown && currentResults.length > 0) {
    const kpis = aeoKpis({
      results: currentResults,
      slots: shown.promptCount * 6,
      primaryDomain: project.primaryDomain,
    });
    const rows = resultDeltas(currentResults, previousResults);
    const maxMentions = Math.max(0, ...currentSnapshots.map((row) => row.mentionCount));
    snapshot = {
      mentionRatePct: kpis.mentionRatePct,
      citationRatePct: kpis.citationRatePct,
      enginesCovering: kpis.enginesCovering,
      enginesMeasured: kpis.enginesMeasured,
      enginesUnknown: kpis.enginesUnknown,
      measuredSlots: kpis.slots,
      uncheckedSlots: kpis.uncheckedSlots,
      checkedEngines: new Set(currentResults.filter((row) => row.origin !== "error" && row.origin !== "unverified").map((row) => row.engine)).size,
      readinessPct: readiness?.score ?? null,
      checkedAt: (shown.finishedAt ?? shown.startedAt).toISOString(),
      mode: shown.mode,
      promptCount: shown.promptCount,
      costUsd: shown.costUsd,
      rows: rows.map((row) => ({
        prompt: row.prompt,
        engine: row.engine,
        origin: row.origin,
        mentioned: row.mentioned,
        citedUrl: row.citedUrl,
        rankInAnswer: row.rankInAnswer,
        delta: row.delta,
        competitorsNamed: row.competitorsNamed,
        note: row.origin === "error" ? row.excerpt : null,
      })),
      engines: AEO_ENGINES.map((engine) => {
        const current = currentSnapshots.find((row) => row.engine === engine);
        const prior = previousSnapshots.find((row) => row.engine === engine);
        const unchecked = !current || current.origin === "unchecked" || current.origin === "unknown";
        const mentionCount = current?.mentionCount ?? 0;
        const priorMeasured = prior && prior.origin !== "unchecked" && prior.origin !== "unknown";
        return {
          engine,
          mentionCount,
          origin: current?.origin ?? "unchecked",
          delta: unchecked || !priorMeasured ? null : mentionCount - prior.mentionCount,
          barPct: unchecked || maxMentions === 0 ? 0 : (100 * mentionCount) / maxMentions,
          share: mentionShare(project.primaryDomain, mentionCount, current?.competitors ?? []).slice(0, 4),
        };
      }),
    };
  }

  const history = await Promise.all(
    checks.map(async (check) => ({
      checkedAt: check.startedAt.toISOString(),
      status: check.status,
      snapshots: check.status === "completed" ? await runtime.stores.aeo.listSnapshots(projectId, check.id) : [],
    })),
  );
  const intentByPrompt = new Map(prompts.map((row) => [row.text.toLowerCase(), row.intent]));
  const insights = buildAeoInsights({
    primaryDomain: project.primaryDomain,
    competitors: project.competitorDomains,
    seeds: project.seedKeywords,
    checks: history,
    engines: AEO_ENGINES,
    results: currentResults.map((row) => ({ ...row, intent: intentByPrompt.get(row.prompt.toLowerCase()) ?? null })),
  });

  return (
    <div className="space-y-4">
      <SiteRetrievalPanel
        rows={retrieval.rows}
        available={retrieval.available}
        activePrompts={prompts.filter((prompt) => prompt.active).length}
        coverage={audit?.coverage ?? null}
        hasCrawl={Boolean(audit)}
      />
      <AeoInsights projectId={project.id} view={insights} />
      <AeoSurfacesPanel projectId={project.id} runs={surfaces} monthStart={etMonthStart(new Date()).toISOString()} />
      <AeoWorkspace
      projectId={project.id}
      primaryDomain={project.primaryDomain}
      prompts={prompts.map((row) => ({ text: row.text, intent: row.intent, active: row.active }))}
      snapshot={snapshot}
      readiness={readiness}
      seedKeywords={project.seedKeywords}
      businessSummary={project.businessSummary}
      vendorMode={vendorMode}
      setupNote={setupNote}
      checkError={checkError}
    />
    </div>
  );
}
