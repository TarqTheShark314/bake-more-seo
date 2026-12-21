import { requireUser } from "@/lib/auth/guard";
import { notFound, redirect } from "next/navigation";
import { domainMarket } from "@/app/actions/domain";
import { TrafficResearch } from "@/components/traffic-research";
import { aiReferralStatus, summarizeAiReferrals } from "@/lib/traffic/ai-referrals";
import { trafficScopeNote } from "@/lib/research/compatibility";
import { loadTrafficLookup, trafficFormDefaults } from "@/lib/research/traffic";
import { loadProject, getWorkspaceRuntime } from "@/server/loaders";
import { isUuid } from "@/server/runtime";

export const metadata = { title: "Traffic" };
export const maxDuration = 180;

export default async function TrafficPage({ params }: { params: Promise<{ projectId: string }> }) {
  await requireUser();
  const { projectId } = await params;
  if (!isUuid(projectId)) notFound();
  const project = await loadProject(projectId);
  if (!project) notFound();
  if (project.systemKey !== null) redirect("/prospects/traffic");
  const runtime = await getWorkspaceRuntime();
  const trafficScope = {
    primaryDomain: project.primaryDomain,
    competitorDomains: project.competitorDomains,
    locationCode: project.locationCode,
    languageCode: project.languageCode,
  };
  const [lookup, market] = await Promise.all([
    loadTrafficLookup(runtime.stores, project.id, trafficScope),
    domainMarket(project),
  ]);
  const defaults = trafficFormDefaults({
    mode: "project",
    primaryDomain: project.primaryDomain,
    competitorDomains: project.competitorDomains,
    params: lookup.current?.params,
  });
  const referrals = summarizeAiReferrals(null);
  const connection = aiReferralStatus(process.env);
  return (
    <div className="space-y-4">
      <section className="card space-y-2 p-4">
        <h2 className="section-title">AI referral traffic</h2>
        <p className="text-sm">{connection.reason}</p>
        <p className="text-sm">{referrals.state === "unknown" ? referrals.reason : ""}</p>
      </section>
      <TrafficResearch
      projectId={project.id}
      mode="project"
      primary={project.primaryDomain}
      competitors={project.competitorDomains}
      marketKey={`${market.locationCode}:${market.languageCode}`}
      outcome={lookup.current}
      legacy={lookup.legacy}
      legacyNote={lookup.legacyNote}
      scopeNote={lookup.current ? trafficScopeNote(lookup.current.params, trafficScope) : null}
      {...defaults}
    />
    </div>
  );
}
