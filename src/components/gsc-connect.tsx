"use client";

import { useActionState, useState } from "react";
import Link from "next/link";
import { saveGscPropertyAction, refreshGscAction, type GscPropertyFormState } from "@/app/actions/gsc";
import { rankGscProperties } from "@/lib/gsc/match";
import type { GscOauthView } from "@/lib/gsc/oauth";

export function GscConnectPrompt({ projectId, oauth }: { projectId: string; oauth: GscOauthView }) {
  const editHref = `/projects/${projectId}/edit`;
  return (
    <div className="empty-state">
      <img src="/brand/bmp-mark-color.png" alt="" width={64} height={64} />
      <p className="section-title">Connect Search Console</p>
      <p className="lede max-w-md">
        Quick wins are queries sitting in positions 4–20. Connect the Google account for this site and pick the property. Choosing a property loads the last full month and a recent 28-day window from Search Console.
      </p>
      {oauth.ready ? (
        <>
          <a href={`/api/gsc/connect?projectId=${projectId}`} className="btn btn-primary mt-2">
            Connect Search Console
          </a>
          <Link href={editHref} className="btn btn-secondary mt-2">
            Type the property
          </Link>
        </>
      ) : (
        <>
          <p className="lede max-w-md">
            Google sign-in is not turned on yet. Set {oauth.missing.join(" and ")} on the server. In Google Cloud, allow the redirect {oauth.redirectHint}. Reload this page, then use Connect Search Console. Until then, type the property. Use sc-domain:example.com or a URL that starts with http.
          </p>
          <Link href={editHref} className="btn btn-primary mt-2">
            Enter a Search Console property
          </Link>
        </>
      )}
    </div>
  );
}

export function OverviewGscSection({
  projectId,
  gscProperty,
  oauth,
  syncedLabel = null,
  syncedStale = false,
}: {
  projectId: string;
  gscProperty: string | null;
  oauth: GscOauthView;
  syncedLabel?: string | null;
  syncedStale?: boolean;
}) {
  if (gscProperty) {
    return (
      <section className="card space-y-3 p-5">
        <h2 className="section-title">Search Console</h2>
        <p className="lede">
          <span className="font-mono text-xs">{gscProperty}</span> is saved for quick wins.
        </p>
        {syncedLabel ? <p className={syncedStale ? "alert alert-note" : "text-sm font-medium"}>{syncedLabel}</p> : null}
        <Link href={`/projects/${projectId}/quick-wins`} className="btn btn-secondary">
          Open Quick wins
        </Link>
      </section>
    );
  }
  return (
    <section className="card p-5">
      <GscConnectPrompt projectId={projectId} oauth={oauth} />
    </section>
  );
}

export function GscRefreshButton({ projectId }: { projectId: string }) {
  return (
    <form action={refreshGscAction}>
      <input type="hidden" name="projectId" value={projectId} />
      <button type="submit" className="btn btn-secondary">
        Refresh Search Console
      </button>
    </form>
  );
}

function PropertyRadio({ site, preselect }: { site: string; preselect: string | null }) {
  return (
    <label className="flex items-center gap-2 text-sm">
      <input type="radio" name="gscProperty" value={site} required defaultChecked={site === preselect} />
      <span className="font-mono text-xs">{site}</span>
    </label>
  );
}

export function GscPropertyForm({
  projectId,
  domain,
  projectName,
  sites,
}: {
  projectId: string;
  domain: string;
  projectName?: string | null;
  sites: string[];
}) {
  const [state, action, pending] = useActionState(saveGscPropertyAction, { error: null } satisfies GscPropertyFormState);
  const [showAll, setShowAll] = useState(false);
  const ranked = rankGscProperties(domain, sites, { projectName });
  const variants = ranked.matched.filter((site) => site !== ranked.preselect);
  const visibleCount = ranked.matched.length + ranked.closest.length + (showAll ? ranked.other.length : 0);
  const rootLabel = ranked.root ?? domain;
  return (
    <form action={action} className="card space-y-3 p-5">
      <h2 className="section-title">Pick a Search Console property</h2>
      <p className="lede">
        {ranked.matched.length > 0
          ? `Showing properties that match ${rootLabel}. The domain property is selected when it is connected. Other rows are variants of the same site.`
          : ranked.closest.length > 0
            ? `No exact property for ${rootLabel}. Closest matches use the domain name, a different ending, or the project name.`
            : `No property is close to ${rootLabel}. Show all properties to pick one anyway.`}
      </p>
      {ranked.preselect ? <p className="lede">One property matches this project. Confirm it to save. Nothing is saved until you do.</p> : null}
      <input type="hidden" name="projectId" value={projectId} />
      <fieldset className="space-y-2">
        <legend className="label">Property</legend>
        {ranked.preselect ? <PropertyRadio site={ranked.preselect} preselect={ranked.preselect} /> : null}
        {variants.length > 0 ? (
          <>
            <p className="label">Variants of {rootLabel}</p>
            {variants.map((site) => (
              <PropertyRadio key={site} site={site} preselect={ranked.preselect} />
            ))}
          </>
        ) : null}
        {ranked.closest.length > 0 ? (
          <>
            <p className="label">Closest matches</p>
            {ranked.closest.map((site) => (
              <PropertyRadio key={site} site={site} preselect={ranked.preselect} />
            ))}
          </>
        ) : null}
        {showAll && ranked.other.length > 0 ? (
          <>
            <p className="label">Other properties</p>
            {ranked.other.map((site) => (
              <PropertyRadio key={site} site={site} preselect={ranked.preselect} />
            ))}
          </>
        ) : null}
      </fieldset>
      {ranked.other.length > 0 ? (
        <button type="button" className="btn btn-secondary" aria-pressed={showAll} onClick={() => setShowAll((current) => !current)}>
          {showAll ? "Hide other properties" : "Show all properties"}
        </button>
      ) : null}
      {state.error ? (
        <p role="alert" className="alert alert-error">
          {state.error}
        </p>
      ) : null}
      <button type="submit" className="btn btn-primary" disabled={pending || visibleCount === 0}>
        {pending ? "Saving…" : "Use this property"}
      </button>
    </form>
  );
}
