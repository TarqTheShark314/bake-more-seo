import { runBrandMentionsAction } from "@/app/actions/mentions";
import type { BrandMention } from "@/lib/mentions/run";

export function BrandMentions({
  projectId,
  domain,
  defaultBrand,
  brandIsDomain,
  mentions,
  count,
  history,
  error,
}: {
  projectId: string;
  domain: string;
  defaultBrand: string;
  brandIsDomain: boolean;
  mentions: BrandMention[];
  count: number | null;
  history: Array<{ keyword: string; fetchedAt: string; count: number | null }>;
  error: string | null;
}) {
  return (
    <div className="space-y-4">
      <form action={runBrandMentionsAction} className="card space-y-3 p-5">
        <input type="hidden" name="projectId" value={projectId} />
        <label className="block text-sm">
          <span className="label">Brand name</span>
          <input name="keyword" className="input max-w-md" defaultValue={brandIsDomain ? "" : defaultBrand} placeholder="Name customers use" />
        </label>
        <p className="lede">The search uses this name. It is not taken from {domain}.</p>
        {brandIsDomain ? <p className="alert alert-note">The saved project name is the domain. Enter the brand customers use.</p> : null}
        <button type="submit" className="btn btn-primary">
          Check mentions
        </button>
        {error ? <p className="alert alert-error">{error}</p> : null}
      </form>
      <section className="card space-y-3 p-5">
        <h2 className="section-title">Mentions</h2>
        <p className="text-2xl font-mono font-semibold">{count === null ? "—" : String(count)}</p>
        {count === null ? <p className="lede">No mention check is stored yet.</p> : null}
        {count === 0 ? <p className="lede">This check found 0 mentions.</p> : null}
        <ul className="space-y-2 text-sm">
          {mentions.map((row) => (
            <li key={row.url}>
              <a className="link" href={row.url}>
                {row.title ?? row.url}
              </a>
              <span className="mt-1 block text-muted-foreground">
                {row.domain} · {row.publishedAt ? row.publishedAt.slice(0, 10) : "—"}
              </span>
            </li>
          ))}
        </ul>
      </section>
      <section className="card space-y-2 p-5">
        <h2 className="section-title">Stored checks</h2>
        {history.length === 0 ? <p className="lede">No earlier checks.</p> : null}
        <ul className="space-y-1 text-sm">
          {history.map((row) => (
            <li key={`${row.keyword}-${row.fetchedAt}`}>
              {row.keyword} · {row.fetchedAt.slice(0, 10)} · {row.count === null ? "—" : `${row.count} mentions`}
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
