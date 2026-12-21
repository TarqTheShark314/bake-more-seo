"use client";

import { useActionState } from "react";
import { markDealershipAction, deleteLocationAction, runLocalCheckAction, saveLocationAction, type LocalFormState } from "@/app/actions/local";
import { formatGuard } from "@/lib/cost/button-quote";
import { localCheckGuardUsd } from "@/lib/local/run";
import type { CitationRow, GbpProfile, MapRank } from "@/lib/local/run";
import { projectShowsLocal } from "@/lib/nav/sidebar";
import type { LocalLocation } from "@/lib/store/types";

const quietForm: LocalFormState = { error: null };

function cell(value: number | string | null): string {
  if (value === null || value === "") return "—";
  return String(value);
}

function mapRankText(map: MapRank | null, keyword: string): string {
  const label = map?.keyword ?? keyword;
  if (map && map.rank === null) return `${label}: Not in top results`;
  return `${label}: ${cell(map?.rank ?? null)}`;
}

function Alert({ message }: { message: string | null }) {
  if (!message) return null;
  return <p className="alert alert-error">{message}</p>;
}

function MarkDealership({ projectId, error }: { projectId: string; error: string | null }) {
  const [state, action] = useActionState(markDealershipAction, quietForm);
  return (
    <form action={action} className="card space-y-3 p-5">
      <input type="hidden" name="projectId" value={projectId} />
      <h2 className="section-title">Dealership local SEO</h2>
      <p className="lede">Google Business Profile, citation consistency, and map-pack rank are for dealership clients. Other projects stay off this view.</p>
      <Alert message={state.error ?? error} />
      <button type="submit" className="btn btn-primary">
        Mark as a dealership
      </button>
    </form>
  );
}

function LocationCheck({ projectId, location, selected, gbp, citations, map }: {
  projectId: string;
  location: LocalLocation;
  selected: string | null;
  gbp: GbpProfile | null;
  citations: CitationRow[];
  map: MapRank | null;
}) {
  const [state, action] = useActionState(runLocalCheckAction, quietForm);
  const [removeState, removeAction] = useActionState(deleteLocationAction, quietForm);
  return (
    <section className="card space-y-3 p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="section-title">{location.label}</h2>
        <form action={action}>
          <input type="hidden" name="projectId" value={projectId} />
          <input type="hidden" name="locationId" value={location.id} />
          <button type="submit" className="btn btn-secondary" title="Pre-flight guard for the profile, listings, and map-pack calls. Not an invoice.">
            Check Google, citations, and the map pack
            <span className="btn-cost">{formatGuard(localCheckGuardUsd())}</span>
          </button>
        </form>
      </div>
      <Alert message={state.error} />
      <p className="text-sm text-muted-foreground">
        {location.businessName} · {location.keyword} · {location.latitude}, {location.longitude}
      </p>
      <form action={removeAction} className="flex items-center gap-2">
        <input type="hidden" name="projectId" value={projectId} />
        <input type="hidden" name="locationId" value={location.id} />
        <button type="submit" className="btn btn-secondary w-fit text-xs">Remove location</button>
        <Alert message={removeState.error} />
      </form>
      {selected === location.id ? (
        <div className="grid gap-3 md:grid-cols-3">
          <div>
            <h3 className="text-sm font-semibold">Google Business Profile</h3>
            <p>Rating {cell(gbp?.rating ?? null)}</p>
            <p>Reviews {cell(gbp?.reviewCount ?? null)}</p>
            <p>{cell(gbp?.address ?? null)}</p>
          </div>
          <div>
            <h3 className="text-sm font-semibold">Citations</h3>
            {citations.length === 0 ? <p className="lede">No listings stored.</p> : null}
            <ul>
              {citations.map((row, index) => (
                <li key={`${row.source}-${index}`}>
                  {row.source}: {row.status}
                </li>
              ))}
            </ul>
          </div>
          <div>
            <h3 className="text-sm font-semibold">Map pack</h3>
            <p>{mapRankText(map, location.keyword)}</p>
          </div>
        </div>
      ) : null}
    </section>
  );
}

export function LocalSeo({
  projectId,
  dealership,
  hasPhysicalLocation = false,
  locations,
  selected,
  gbp,
  citations,
  map,
  error,
}: {
  projectId: string;
  dealership: boolean;
  hasPhysicalLocation?: boolean;
  locations: LocalLocation[];
  selected: string | null;
  gbp: GbpProfile | null;
  citations: CitationRow[];
  map: MapRank | null;
  error: string | null;
}) {
  const [saveState, saveAction] = useActionState(saveLocationAction, quietForm);
  if (!projectShowsLocal({ dealership, hasPhysicalLocation })) {
    return <MarkDealership projectId={projectId} error={error} />;
  }
  return (
    <div className="space-y-4">
      <form action={saveAction} className="card grid gap-3 p-5 md:grid-cols-2">
        <input type="hidden" name="projectId" value={projectId} />
        <label className="text-sm">
          <span className="label">Location label</span>
          <input name="label" className="input" placeholder="Downtown" />
        </label>
        <label className="text-sm">
          <span className="label">Business name</span>
          <input name="businessName" className="input" placeholder="Northside Ford" />
        </label>
        <label className="text-sm">
          <span className="label">Map keyword</span>
          <input name="keyword" className="input" placeholder="ford dealer" />
        </label>
        <label className="text-sm">
          <span className="label">Phone</span>
          <input name="phone" className="input" placeholder="555-0100" />
        </label>
        <label className="text-sm md:col-span-2">
          <span className="label">Address</span>
          <input name="address" className="input" placeholder="10 Main St, Birmingham, AL" />
        </label>
        <label className="text-sm">
          <span className="label">Latitude</span>
          <input name="latitude" required inputMode="decimal" className="input" placeholder="33.5207" />
        </label>
        <label className="text-sm">
          <span className="label">Longitude</span>
          <input name="longitude" required inputMode="decimal" className="input" placeholder="-86.8025" />
        </label>
        <Alert message={saveState.error ?? error} />
        <button type="submit" className="btn btn-primary w-fit">
          Save location
        </button>
      </form>
      {locations.length === 0 ? <p className="lede">No dealership location is saved yet.</p> : null}
      {locations.map((location) => (
        <LocationCheck
          key={location.id}
          projectId={projectId}
          location={location}
          selected={selected}
          gbp={gbp}
          citations={citations}
          map={map}
        />
      ))}
    </div>
  );
}
