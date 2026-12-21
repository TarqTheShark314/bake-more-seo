import { requireUser } from "@/lib/auth/guard";
import { notFound } from "next/navigation";
import { LocalSeo } from "@/components/local-seo";
import { PageHeader } from "@/components/page-header";
import type { CitationRow, GbpProfile, MapRank } from "@/lib/local/run";
import { projectShowsLocal } from "@/lib/nav/sidebar";
import { visibleCacheEntries } from "@/lib/research/live-cache";
import { paramsMatchLocation } from "@/lib/local/match";
import { loadProject, getWorkspaceRuntime } from "@/server/loaders";
import { isUuid } from "@/server/runtime";

export const metadata = { title: "Local SEO" };
export const maxDuration = 180;


export default async function LocalPage({ params }: { params: Promise<{ projectId: string }> }) {
  await requireUser();
  const { projectId } = await params;
  if (!isUuid(projectId)) notFound();
  const project = await loadProject(projectId);
  if (!project || project.systemKey !== null) notFound();
  const runtime = await getWorkspaceRuntime();
  const dealership = await runtime.stores.local.isDealership(project.id);
  const open = projectShowsLocal({ dealership, hasPhysicalLocation: project.hasPhysicalLocation });
  const locations = open ? await runtime.stores.local.listLocations(project.id) : [];
  const selectedLocation = locations[0] ?? null;
  const selected = selectedLocation?.id ?? null;
  let gbp: GbpProfile | null = null;
  let citations: CitationRow[] = [];
  let map: MapRank | null = null;
  if (selectedLocation) {
    const [info, listings, finder] = await Promise.all([
      runtime.stores.cache.list(project.id, "business.my_business_info", 20),
      runtime.stores.cache.list(project.id, "business.listings", 20),
      runtime.stores.cache.list(project.id, "serp.local_finder", 20),
    ]);
    const pick = (entries: typeof info) =>
      visibleCacheEntries(entries)
        .filter((entry) => paramsMatchLocation(entry.params, selectedLocation))
        .sort((a, b) => b.fetchedAt.getTime() - a.fetchedAt.getTime())[0];
    gbp = (pick(info)?.rows[0] as GbpProfile | undefined) ?? null;
    citations = (pick(listings)?.rows as CitationRow[] | undefined) ?? [];
    map = (pick(finder)?.rows[0] as MapRank | undefined) ?? null;
  }
  return (
    <div className="space-y-4">
      <PageHeader
        title="Local SEO"
        description="Google Business Profile, citation consistency, and map-pack rank for a dealership or a project with a physical location. Each check stays inside the project budget."
      />
      <LocalSeo
        projectId={project.id}
        dealership={dealership}
        hasPhysicalLocation={project.hasPhysicalLocation}
        locations={locations}
        selected={selected}
        gbp={gbp}
        citations={citations}
        map={map}
        error={null}
      />
    </div>
  );
}
