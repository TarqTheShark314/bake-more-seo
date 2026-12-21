import { requireUser } from "@/lib/auth/guard";
import { cookies } from "next/headers";
import { notFound } from "next/navigation";
import { GscConnectPrompt, GscPropertyForm } from "@/components/gsc-connect";
import { QuickWinsPanel } from "@/components/keyword-research";
import { gscSyncLabel } from "@/lib/gsc/freshness";
import { loadReadyGscQuickWins } from "@/lib/gsc/landing";
import { loadCatalogPhrases } from "@/lib/projects/catalog";
import { projectNiche } from "@/lib/projects/niche";
import { GSC_CHOICES_COOKIE, gscOauthView, readGscChoicesForProject, visibleGscCallbackMessage } from "@/lib/gsc/oauth";
import { loadProject, getWorkspaceRuntime } from "@/server/loaders";
import { isUuid } from "@/server/runtime";

export const metadata = { title: "Quick wins" };
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export default async function QuickWinsPage({
  params,
  searchParams,
}: {
  params: Promise<{ projectId: string }>;
  searchParams: Promise<{ gsc?: string; gscError?: string; choose?: string }>;
}) {
  await requireUser();
  const { projectId } = await params;
  const query = await searchParams;
  if (!isUuid(projectId)) notFound();
  const runtime = await getWorkspaceRuntime();
  const project = await loadProject(projectId);
  if (!project) notFound();
  const oauth = gscOauthView(process.env);
  const view = await loadReadyGscQuickWins(runtime.stores, project, process.env);
  const choices = query.choose === "1" ? readGscChoicesForProject((await cookies()).get(GSC_CHOICES_COOKIE)?.value ?? "", process.env, project.id) : null;
  const notice = visibleGscCallbackMessage(query.gsc, query.gscError, view.canRefresh);
  const synced = gscSyncLabel({
    lastSuccessAt: view.lastSyncAt,
    status: view.status,
    storedError: view.storedError,
    periods: view.periods,
    now: new Date(),
  });
  const expired = query.choose === "1" && oauth.ready && !choices;

  return (
    <div className="space-y-4">
      {notice ? (
        <p role="alert" className="alert alert-error">
          {notice}
        </p>
      ) : null}
      {expired ? (
        <p role="alert" className="alert alert-error">
          That property list expired. Connect again.
        </p>
      ) : null}
      {choices ? (
        <GscPropertyForm projectId={project.id} domain={project.primaryDomain} projectName={project.name} sites={choices.sites} />
      ) : null}
      {!project.gscProperty && !choices ? <GscConnectPrompt projectId={project.id} oauth={oauth} /> : null}
      <QuickWinsPanel
        projectId={project.id}
        gscProperty={project.gscProperty}
        gscPeriod={view.period}
        gscRows={view.rows}
        gscTables={view.tables}
        oauth={oauth}
        hideConnect
        niche={projectNiche({
          seedKeywords: project.seedKeywords,
          businessSummary: project.businessSummary,
          catalogPhrases: await loadCatalogPhrases(runtime.stores, project.id),
        })}
        sync={{
          live: view.live,
          status: view.status,
          message: view.message,
          canRefresh: view.canRefresh,
          hasSnapshot: view.hasSnapshot,
          syncedLabel: synced?.label ?? null,
          syncedStale: synced?.stale ?? false,
        }}
        projectName={project.name}
        primaryDomain={project.primaryDomain}
        competitorDomains={project.competitorDomains}
        brandTerms={project.brandTerms}
        competitorBrandTerms={project.competitorBrandTerms}
        seedKeywords={project.seedKeywords}
        businessSummary={project.businessSummary}
      />
    </div>
  );
}
