"use client";

import { useActionState, useState } from "react";
import type { ProjectFormState } from "@/app/actions/projects";
import {
  AUDIT_CRAWL_STOP_BUFFER_SECONDS,
  AUDIT_FUNCTION_MAX_DURATION_SECONDS,
  DEFAULT_CRAWL_PAGE_CAP,
  LIVE_CRAWL_DELAY_MS,
  MAX_CRAWL_PAGE_CAP,
} from "@/lib/audits/constants";
import type { CmsProvider } from "@/lib/audits/types";
import { DEFAULT_MARKET, MARKETS, marketKey, marketLabel } from "@/lib/markets";
import { DEFAULT_MONTHLY_API_BUDGET_USD } from "@/lib/projects/budget";

export function ProjectForm({
  action,
  submitLabel,
  projectId,
  initial,
}: {
  action: (prev: ProjectFormState, formData: FormData) => Promise<ProjectFormState>;
  submitLabel: string;
  projectId?: string;
  initial?: {
    name: string;
    primaryDomain: string;
    competitorDomains: string[];
    monthlyApiBudgetUsd: number | null;
    crawlPageCap?: number;
    cmsProvider?: CmsProvider | null;
    gscProperty?: string | null;
    seedKeywords?: string[];
    businessSummary?: string | null;
    brandTerms?: string[];
    competitorBrandTerms?: string[];
    locationCode?: number;
    languageCode?: string;
    hasPhysicalLocation?: boolean;
    physicalAddress?: string | null;
    physicalCity?: string | null;
  };
}) {
  const [state, formAction, pending] = useActionState(action, { error: null });
  const [name, setName] = useState(initial?.name ?? "");
  const [primaryDomain, setPrimaryDomain] = useState(initial?.primaryDomain ?? "");
  const [competitorDomains, setCompetitorDomains] = useState(initial?.competitorDomains.join("\n") ?? "");
  const [uncapped, setUncapped] = useState(initial?.monthlyApiBudgetUsd === null);
  const [monthlyApiBudget, setMonthlyApiBudget] = useState(
    initial?.monthlyApiBudgetUsd === null || initial?.monthlyApiBudgetUsd === undefined
      ? initial
        ? ""
        : String(DEFAULT_MONTHLY_API_BUDGET_USD)
      : String(initial.monthlyApiBudgetUsd),
  );
  const [crawlPageCap, setCrawlPageCap] = useState(String(initial?.crawlPageCap ?? DEFAULT_CRAWL_PAGE_CAP));
  const [cmsProvider, setCmsProvider] = useState(initial?.cmsProvider ?? "");
  const [gscProperty, setGscProperty] = useState(initial?.gscProperty ?? "");
  const [seedKeywords, setSeedKeywords] = useState(initial?.seedKeywords?.join("\n") ?? "");
  const [businessSummary, setBusinessSummary] = useState(initial?.businessSummary ?? "");
  const [hasPhysicalLocation, setHasPhysicalLocation] = useState(initial?.hasPhysicalLocation ?? false);
  const [physicalAddress, setPhysicalAddress] = useState(initial?.physicalAddress ?? "");
  const [physicalCity, setPhysicalCity] = useState(initial?.physicalCity ?? "");
  const [brandTerms, setBrandTerms] = useState(initial?.brandTerms?.join("\n") ?? "");
  const [competitorBrandTerms, setCompetitorBrandTerms] = useState(initial?.competitorBrandTerms?.join("\n") ?? "");
  const savedMarket =
    initial?.locationCode && initial.languageCode ? `${initial.locationCode}:${initial.languageCode}` : marketKey(DEFAULT_MARKET);
  const [market, setMarket] = useState(savedMarket);
  const marketOptions: { key: string; label: string }[] = MARKETS.map((item) => ({ key: marketKey(item), label: item.label }));
  if (!marketOptions.some((item) => item.key === savedMarket) && initial?.locationCode && initial.languageCode) {
    marketOptions.unshift({ key: savedMarket, label: marketLabel(initial.locationCode, initial.languageCode) });
  }
  return (
    <form action={formAction} className="card space-y-4 p-5">
      {projectId ? <input type="hidden" name="projectId" value={projectId} /> : null}
      {state.error ? (
        <p role="alert" className="alert alert-error">
          {state.error}
        </p>
      ) : null}
      <label className="block">
        <span className="label">Project name</span>
        <input name="name" required maxLength={120} value={name} onChange={(event) => setName(event.target.value)} className="input" placeholder="Riverbend" />
      </label>
      <label className="block">
        <span className="label">Primary domain</span>
        <input
          name="primaryDomain"
          required
          value={primaryDomain}
          onChange={(event) => setPrimaryDomain(event.target.value)}
          className="input font-mono"
          placeholder="riverbend.example"
          spellCheck={false}
        />
      </label>
      <label className="block">
        <span className="label">Market</span>
        <span className="hint">Monthly research uses this location and language.</span>
        <select name="market" required value={market} onChange={(event) => setMarket(event.target.value)} className="select max-w-md">
          {marketOptions.map((item) => (
            <option key={item.key} value={item.key}>
              {item.label}
            </option>
          ))}
        </select>
      </label>
      <label className="block">
        <span className="label">Seed keywords</span>
        <span className="hint">One to five lines. Do not use the brand name alone if it does not match what they sell (e.g. agency vs bakery).</span>
        <textarea
          name="seedKeywords"
          required
          rows={4}
          value={seedKeywords}
          onChange={(event) => setSeedKeywords(event.target.value)}
          className="input"
          placeholder={"seo agency\nlocal seo"}
        />
      </label>
      <label className="block">
        <span className="label">Business summary</span>
        <span className="hint">One or two sentences about what the company sells. Words here count as on-niche, so do not name products they do not sell.</span>
        <textarea
          name="businessSummary"
          required
          rows={3}
          maxLength={280}
          value={businessSummary}
          onChange={(event) => setBusinessSummary(event.target.value)}
          className="input"
          placeholder="Marketing agency selling local SEO and content for client websites."
        />
      </label>
      <fieldset className="space-y-3">
        <legend className="label">Physical location</legend>
        <span className="hint">Turn this on for a farm, shop, or office. Local stays in the menu for that project, including one that is not a dealership.</span>
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            name="hasPhysicalLocation"
            checked={hasPhysicalLocation}
            onChange={(event) => setHasPhysicalLocation(event.target.checked)}
          />
          <span>This project has a physical location</span>
        </label>
        <label className="block">
          <span className="label">Street address</span>
          <input
            name="physicalAddress"
            maxLength={200}
            value={physicalAddress}
            onChange={(event) => setPhysicalAddress(event.target.value)}
            className="input"
            placeholder="123 County Road"
          />
        </label>
        <label className="block">
          <span className="label">City</span>
          <input
            name="physicalCity"
            maxLength={80}
            value={physicalCity}
            onChange={(event) => setPhysicalCity(event.target.value)}
            className="input"
            placeholder="Floral City"
          />
        </label>
      </fieldset>
      <label className="block">
        <span className="label">Own brand terms</span>
        <span className="hint">One phrase per line. Leave blank to use the project name and domain. Do not use a short shared prefix.</span>
        <textarea name="brandTerms" rows={3} value={brandTerms} onChange={(event) => setBrandTerms(event.target.value)} className="input" placeholder={"Riverbend Cattle Company"} />
      </label>
      <label className="block">
        <span className="label">Competitor brand terms</span>
        <span className="hint">One phrase per line. Leave blank to use each competitor domain. These queries stay out of Quick Wins and report highlights until you show them.</span>
        <textarea
          name="competitorBrandTerms"
          rows={3}
          value={competitorBrandTerms}
          onChange={(event) => setCompetitorBrandTerms(event.target.value)}
          className="input"
          placeholder={"riverbendranch"}
        />
      </label>
      <label className="block">
        <span className="label">Competitor domains</span>
        <span className="hint">One real domain per line. At least one. Up to 10. Placeholder domains such as rival.example are rejected.</span>
        <textarea
          name="competitorDomains"
          rows={4}
          value={competitorDomains}
          onChange={(event) => setCompetitorDomains(event.target.value)}
          className="input font-mono"
          placeholder={"homeschoolhive.example"}
          spellCheck={false}
        />
      </label>
      <label className="block">
        <span className="label">Search Console property</span>
        <span className="hint">Optional. Use sc-domain:example.com or an http(s) URL prefix.</span>
        <input
          name="gscProperty"
          value={gscProperty}
          onChange={(event) => setGscProperty(event.target.value)}
          className="input font-mono"
          placeholder="sc-domain:example.com"
          spellCheck={false}
        />
      </label>
      <label className="block">
        <span className="label">Monthly API budget (USD)</span>
        <span className="hint">
          Blank saves ${DEFAULT_MONTHLY_API_BUDGET_USD}. A hard stop applies before the next paid call. No cap is a separate choice.
        </span>
        <input
          name="monthlyApiBudget"
          inputMode="decimal"
          value={monthlyApiBudget}
          disabled={uncapped}
          onChange={(event) => setMonthlyApiBudget(event.target.value)}
          className="input max-w-xs font-mono"
          placeholder={String(DEFAULT_MONTHLY_API_BUDGET_USD)}
        />
      </label>
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          name="budgetUncapped"
          checked={uncapped}
          onChange={(event) => {
            const next = event.target.checked;
            setUncapped(next);
            if (!next && monthlyApiBudget.trim() === "") setMonthlyApiBudget(String(DEFAULT_MONTHLY_API_BUDGET_USD));
          }}
        />
        No cap
      </label>
      <label className="block">
        <span className="label">Audit page cap</span>
        <span className="hint">
          Pages fetched per audit, across passes when one request is not enough. Default {DEFAULT_CRAWL_PAGE_CAP}, maximum {MAX_CRAWL_PAGE_CAP}. Live requests wait {LIVE_CRAWL_DELAY_MS}ms apart. Each pass stops about {AUDIT_CRAWL_STOP_BUFFER_SECONDS}s before the {AUDIT_FUNCTION_MAX_DURATION_SECONDS}s function limit, and the next run continues.
        </span>
        <input
          name="crawlPageCap"
          inputMode="numeric"
          required
          min={1}
          max={MAX_CRAWL_PAGE_CAP}
          value={crawlPageCap}
          onChange={(event) => setCrawlPageCap(event.target.value)}
          className="input max-w-xs font-mono"
        />
      </label>
      <label className="block">
        <span className="label">CMS connector</span>
        <span className="hint">Used only after you approve a title or meta description draft. None keeps apply on the mock connector.</span>
        <select name="cmsProvider" value={cmsProvider} onChange={(event) => setCmsProvider(event.target.value)} className="select max-w-xs">
          <option value="">None</option>
          <option value="wordpress">WordPress</option>
          <option value="shopify">Shopify</option>
          <option value="webflow">Webflow</option>
        </select>
      </label>
      <button type="submit" disabled={pending} className="btn btn-primary">
        {pending ? "Saving…" : submitLabel}
      </button>
    </form>
  );
}
