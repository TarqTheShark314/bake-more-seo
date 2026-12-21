import { TrafficResearch } from "@/components/traffic-research";
import { getWorkspaceRuntime } from "@/server/loaders";
import { ensureProspectsProject } from "@/lib/projects/system";
import { loadTrafficLookup, trafficFormDefaults } from "@/lib/research/traffic";


export const metadata = { title: "Prospect traffic" };
export const maxDuration = 180;

export default async function ProspectTrafficPage() {
  const runtime = await getWorkspaceRuntime();
  const project = await ensureProspectsProject(runtime.stores);
  const lookup = await loadTrafficLookup(runtime.stores, project.id, {
    primaryDomain: null,
    competitorDomains: [],
    locationCode: project.locationCode,
    languageCode: project.languageCode,
  });
  const defaults = trafficFormDefaults({
    mode: "prospect",
    primaryDomain: project.primaryDomain,
    competitorDomains: [],
    params: lookup.current?.params,
  });
  return (
    <TrafficResearch
      projectId={project.id}
      mode="prospect"
      primary=""
      competitors={[]}
      marketKey={`${project.locationCode}:${project.languageCode}`}
      outcome={lookup.current}
      legacy={lookup.legacy}
      legacyNote={lookup.legacyNote}
      {...defaults}
    />
  );
}
