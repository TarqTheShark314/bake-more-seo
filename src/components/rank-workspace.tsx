"use client";

import { useActionState, useState } from "react";
import { useRouter } from "next/navigation";
import { runRankCheckAction, saveRankTargetsAction, type RankFormState } from "@/app/actions/ranks";
import { EmptyState } from "@/components/empty-state";
import { OffNicheNote } from "@/components/off-niche";
import { KpiStrip, Stat } from "@/components/stats";
import { formatGuard } from "@/lib/cost/button-quote";
import { estimateLiveOrganic } from "@/lib/cost/estimates";
import { RANK_SERP_EXTRAS } from "@/lib/ranks/serp-flags";
import { formatCheckedAt } from "@/lib/format";
import { observedRank, rankAbsenceLabel } from "@/lib/ranks/label";
import { projectNiche } from "@/lib/projects/niche";
import type { RankDevice, SerpFeatures, SerpHit } from "@/lib/ranks/types";

export type RankTableRow = {
  keyword: string;
  device: RankDevice;
  rank: number | null;
  previousRank: number | null;
  delta: number | null;
  url: string | null;
  organicCount: number | null;
  serpTop?: SerpHit[];
  features: SerpFeatures;
  statusLabel?: string | null;
  /** Stored by a check from before the current ISO week. */
  carriedOver?: boolean;
};

export type RankVoice = {
  domain: string;
  role: "primary" | "competitor";
  visibilityPct: number | null;
  top10: number | null;
};

export type RankPageSnapshot = {
  visibilityPct: number | null;
  top3: number | null;
  top10: number | null;
  top20: number | null;
  tracked: number;
  measured: number;
  unknown: number;
  skippedBilled?: number;
  coverage: "unknown" | "partial" | "measured";
  rows: RankTableRow[];
  shareOfVoice: RankVoice[];
  checkedAt: string;
  /** The rows on screen are from before the current ISO week. */
  priorWeek?: boolean;
  mode: string;
  locationCode: number;
  depth: number;
  providerNote: string | null;
};

const initialForm: RankFormState = { error: null, message: null };

export function RankWorkspace({
  projectId,
  locationCode,
  languageCode,
  devices,
  rankCompetitorDomains,
  keywords,
  buyableCount,
  refreshBuyableCount,
  snapshot,
  failedCheck = null,
  checkNote = null,
  seedKeywords = [],
  businessSummary = null,
  vendorMode = "mock",
}: {
  projectId: string;
  locationCode: number;
  languageCode: string;
  devices: RankDevice[];
  rankCompetitorDomains: string[];
  keywords: string[];
  /** Saved keywords with no stored rank and no unconfirmed or settled send this week. */
  buyableCount?: number;
  /** Saved keywords with no stored rank. Includes ones that are possibly billed. */
  refreshBuyableCount?: number;
  snapshot: RankPageSnapshot | null;
  failedCheck?: string | null;
  checkNote?: string | null;
  seedKeywords?: string[];
  businessSummary?: string | null;
  vendorMode?: "live" | "mock";
}) {
  const router = useRouter();
  const [form, action, saving] = useActionState(saveRankTargetsAction, initialForm);
  const [keywordText, setKeywordText] = useState(keywords.join("\n"));
  const [location, setLocation] = useState(String(locationCode));
  const [language, setLanguage] = useState(languageCode);
  const [selectedDevices, setSelectedDevices] = useState<RankDevice[]>(devices);
  const [resultDevice, setResultDevice] = useState<RankDevice | "all">("all");
  const [competitors, setCompetitors] = useState(rankCompetitorDomains.join("\n"));
  const [pending, setPending] = useState(false);
  const [rebuyUnstored, setRebuyUnstored] = useState(false);
  const savedChecks = keywords.length * devices.length;
  const openCount = buyableCount ?? savedChecks;
  const refreshCount = refreshBuyableCount ?? savedChecks;
  const [runError, setRunError] = useState<string | null>(null);
  const [runMessage, setRunMessage] = useState<string | null>(null);

  function toggleDevice(device: RankDevice) {
    setSelectedDevices((current) => {
      const has = current.includes(device);
      if (has) return current.filter((item) => item !== device);
      return [...current, device];
    });
  }

  async function runCheck() {
    setPending(true);
    setRunError(null);
    setRunMessage(null);
    try {
      const result = await runRankCheckAction(projectId, { rebuyUnstored });
      if (result.ok) setRunMessage(result.message);
      else setRunError(result.error);
      if (result.wrote) router.refresh();
    } catch (error) {
      setRunError(error instanceof Error ? error.message : "Rank check failed.");
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="space-y-4">
      <section className="card space-y-4 p-5">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 className="section-title">Weekly ranks</h2>
            <p className="lede mt-1 max-w-2xl">
              {vendorMode === "live"
                ? "Desktop and mobile positions for this project, checked once a week against live DataForSEO."
                : "Desktop and mobile positions for this project, checked once a week. Mock mode uses a local SERP fixture and does not call DataForSEO."}
            </p>
          </div>
          <button
            type="button"
            className="btn btn-primary"
            disabled={pending}
            title={keywords.length > 0 && devices.length > 0 ? "Pre-flight guard for the keywords this click would buy. Not an invoice, and not a match to the vendor balance." : undefined}
            onClick={() => void runCheck()}
          >
            <span>{pending ? "Checking…" : "Run weekly check"}</span>
            {!pending && keywords.length > 0 && devices.length > 0 ? <span className="btn-cost">{purchaseLabel(rebuyUnstored ? refreshCount : openCount)}</span> : null}
          </button>
        </div>
        {keywords.length > 0 ? (
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" className="mt-1" checked={rebuyUnstored} onChange={(event) => setRebuyUnstored(event.target.checked)} />
            <span>May cost: buy keywords that are possibly billed (unconfirmed) and have no stored rank.</span>
          </label>
        ) : null}
        {runError ? (
          <p role="alert" className="alert alert-error">
            {runError}
          </p>
        ) : null}
        {runMessage ? <p className="alert alert-info">{runMessage}</p> : null}
        {failedCheck ? (
          <p role="alert" className="alert alert-error">
            {failedCheck}
          </p>
        ) : null}
        {checkNote ? <p className="alert alert-info">{checkNote}</p> : null}
        <form action={action} className="grid gap-4 lg:grid-cols-2">
          <input type="hidden" name="projectId" value={projectId} />
          <label className="block lg:col-span-2">
            <span className="label">Tracked keywords</span>
            <span className="hint">One keyword per line. Up to 100. Saved for every device you select.</span>
            <textarea
              name="keywords"
              rows={6}
              value={keywordText}
              onChange={(event) => setKeywordText(event.target.value)}
              className="input font-mono"
              placeholder={seedKeywords.length > 0 ? seedKeywords.join("\n") : "one keyword per line"}
            />
          </label>
          <div className="lg:col-span-2">
            <OffNicheNote texts={keywordText.split("\n")} niche={projectNiche({ seedKeywords, businessSummary })} noun="keyword" />
          </div>
          <label className="block">
            <span className="label">Location code</span>
            <span className="hint">DataForSEO geo id. 2840 is the United States. Use a city code for Birmingham or Orlando.</span>
            <input
              name="locationCode"
              inputMode="numeric"
              value={location}
              onChange={(event) => setLocation(event.target.value)}
              className="input max-w-xs font-mono"
            />
          </label>
          <label className="block">
            <span className="label">Language code</span>
            <input
              name="languageCode"
              value={language}
              onChange={(event) => setLanguage(event.target.value)}
              className="input max-w-xs font-mono"
              placeholder="en"
            />
          </label>
          <fieldset className="block">
            <legend className="label">Devices</legend>
            <div className="mt-2 flex gap-4 text-sm">
              {(["desktop", "mobile"] as const).map((device) => (
                <label key={device} className="inline-flex items-center gap-2">
                  <input
                    type="checkbox"
                    name="devices"
                    value={device}
                    checked={selectedDevices.includes(device)}
                    onChange={() => toggleDevice(device)}
                  />
                  {device}
                </label>
              ))}
            </div>
          </fieldset>
          <label className="block">
            <span className="label">Rank competitors</span>
            <span className="hint">Up to 3 domains for share of voice. Separate from research competitors.</span>
            <textarea
              name="rankCompetitors"
              rows={3}
              value={competitors}
              onChange={(event) => setCompetitors(event.target.value)}
              className="input font-mono"
              placeholder={"homeschoolhive.example"}
              spellCheck={false}
            />
          </label>
          {form.error ? (
            <p role="alert" className="alert alert-error lg:col-span-2">
              {form.error}
            </p>
          ) : null}
          {form.message ? <p className="alert alert-info lg:col-span-2">{form.message}</p> : null}
          <div>
            <button type="submit" className="btn btn-secondary" disabled={saving}>
              {saving ? "Saving…" : "Save targets"}
            </button>
          </div>
        </form>
      </section>

      {snapshot ? (
        <>
          <KpiStrip>
            <Stat label="Visibility" value={formatPoints(snapshot.visibilityPct)} note={coverageNote(snapshot)} win={snapshot.coverage === "measured" && snapshot.visibilityPct !== null && snapshot.visibilityPct >= 20} />
            <Stat label="Top 3" value={formatCountTile(snapshot.top3)} note="Measured rows only" />
            <Stat label="Top 10" value={formatCountTile(snapshot.top10)} note="Measured rows only" />
            <Stat label="Top 20" value={formatCountTile(snapshot.top20)} note={checkedNote(snapshot)} />
          </KpiStrip>
          <section className="card overflow-hidden">
            <div className="flex flex-wrap items-end justify-between gap-2 px-5 pt-5">
              <h2 className="section-title">Keywords vs prior week</h2>
              {snapshot.priorWeek ? <p className="text-sm">Checked {formatCheckedAt(snapshot.checkedAt)} from a previous week.</p> : null}
              <p className="text-xs text-muted-foreground">
                Location {snapshot.locationCode}. Depth {snapshot.depth}. A dash in Change means there is no prior week. “Not in top 100” is used only when this response included other organic results and this domain was not among them. “No organic results in the response” means the provider payload had none. “Coverage was not stored” is an older saved row. None of those is a rank below 100.
                {snapshot.providerNote ? ` ${snapshot.providerNote}` : ""}
              </p>
            </div>
            {devices.filter((device) => !snapshot.rows.some((row) => row.device === device)).map((device) => (
              <p key={device} className="mt-3 text-sm">
                No {device} data yet. This check did not store {device} rows. Saving targets with {device} selected tracks it on the next run.
              </p>
            ))}
            <div className="mt-3 flex gap-2 px-5" role="group" aria-label="Result device">
              {(["all", "desktop", "mobile"] as const).map((device) => (
                <button key={device} type="button" className="btn btn-secondary capitalize" aria-pressed={resultDevice === device} onClick={() => setResultDevice(device)}>
                  {device}
                </button>
              ))}
            </div>
            <div className="mt-3 overflow-x-auto">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Keyword</th>
                    <th>Device</th>
                    <th>Rank</th>
                    <th>Change</th>
                    <th>URL</th>
                    <th>SERP</th>
                  </tr>
                </thead>
                <tbody>
                  {(resultDevice === "all" ? snapshot.rows : snapshot.rows.filter((row) => row.device === resultDevice)).map((row) => {
                    const shown = observedRank(row.rank);
                    const top = (row.serpTop ?? []).slice(0, 3);
                    return (
                    <tr key={`${row.keyword}-${row.device}`}>
                      <td>{row.keyword}</td>
                      <td className="capitalize">{row.device}</td>
                      <td className="num">
                        {shown ?? row.statusLabel ?? rankAbsenceLabel({ rank: null, organicCount: row.organicCount, depth: snapshot.depth })}
                        {row.carriedOver ? <span className="mt-1 block text-xs text-muted-foreground">from a previous week</span> : null}
                        {shown !== null && row.organicCount === null ? <span className="mt-1 block text-xs text-muted-foreground">Rank saved. Organic count was not stored.</span> : null}
                        {shown === null && top.length > 0 ? (
                          <span className="mt-1 block text-xs text-muted-foreground">Top results: {top.map((hit) => hit.domain ?? hit.url ?? (typeof hit.rank === "number" ? `#${hit.rank}` : "restored result")).join(", ")}</span>
                        ) : null}
                      </td>
                      <td>{deltaLabel(row.delta)}</td>
                      <td className="max-w-xs truncate font-mono text-xs">{row.url ?? "—"}</td>
                      <td>
                        <FeatureChips features={row.features} />
                      </td>
                    </tr>
                    );
                  })}
                  {resultDevice !== "all" && !snapshot.rows.some((row) => row.device === resultDevice) ? (
                    <tr>
                      <td colSpan={6}>No {resultDevice} data yet.</td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
            </div>
          </section>
          <section className="space-y-3">
            <h2 className="section-title">Share of voice</h2>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {snapshot.shareOfVoice.map((voice) => (
                <div key={voice.domain} className="card p-4">
                  <p className="kicker">{voice.role === "primary" ? "Your domain" : "Competitor"}</p>
                  <p className="mt-1 truncate font-mono text-xs">{voice.domain}</p>
                  <p className="mt-2 font-mono text-2xl font-semibold tabular-nums">{formatPoints(voice.visibilityPct)}</p>
                  <p className="mt-1 text-xs text-muted-foreground">{voice.top10 === null ? "Coverage was not stored" : `${voice.top10} measured in the top 10`}</p>
                </div>
              ))}
            </div>
          </section>
        </>
      ) : (
        <>
          <EmptyState
            title={failedCheck ? "Rank check failed" : "No rank check yet"}
            description={
              failedCheck
                ? "The last weekly check did not store ranks. The message above is the provider response shown in the app. It does not include an account balance."
                : "Save a keyword list, then run the weekly check. The scheduled job does the same thing every seven days."
            }
          />
        </>
      )}
    </div>
  );
}

function checkedNote(snapshot: RankPageSnapshot): string {
  const when = formatCheckedAt(snapshot.checkedAt);
  return snapshot.priorWeek ? `Checked ${when} from a previous week` : `Checked ${when}`;
}

function purchaseLabel(count: number): string {
  if (count <= 0) return "≈ $0 · nothing to buy";
  return formatGuard(estimateLiveOrganic(count, 100, RANK_SERP_EXTRAS));
}

function coverageNote(snapshot: RankPageSnapshot): string {
  const skipped = snapshot.skippedBilled && snapshot.skippedBilled > 0 ? ` · ${snapshot.skippedBilled} possibly billed (unconfirmed), skipped` : "";
  if (snapshot.coverage === "unknown") return `${snapshot.tracked} tracked · coverage was not stored · not a measured zero${skipped}`;
  if (snapshot.coverage === "partial") return `${snapshot.measured} measured · ${snapshot.unknown} excluded · ${snapshot.mode}${skipped}`;
  return `${snapshot.tracked} tracked · ${snapshot.mode}${skipped}`;
}

function formatPoints(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return "—";
  return `${value.toFixed(1)}%`;
}

function formatCountTile(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return "—";
  return String(Math.round(value));
}

function deltaLabel(delta: number | null) {
  if (delta === null) return <span className="text-muted-foreground">—</span>;
  if (delta === 0) return <span className="num">0</span>;
  const improved = delta > 0;
  const text = improved ? `+${delta}` : String(delta);
  return <span className={improved ? "badge badge-win" : "badge badge-neutral"}>{text}</span>;
}

function FeatureChips({ features }: { features: SerpFeatures }) {
  const chips = [
    features.aio ? "AIO" : null,
    features.snippet ? "Snippet" : null,
    features.localPack ? "Local pack" : null,
    features.paa ? "PAA" : null,
  ].filter((chip): chip is string => Boolean(chip));
  if (chips.length === 0) return <span className="text-muted-foreground">—</span>;
  return (
    <span className="flex flex-wrap gap-1">
      {chips.map((chip) => (
        <span key={chip} className={chip === "AIO" ? "badge badge-low" : "badge badge-neutral"}>
          {chip}
        </span>
      ))}
    </span>
  );
}
