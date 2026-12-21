"use client";

import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  applyCmsFixAction,
  approveCmsFixAction,
  createCmsDraftAction,
  exportAsanaAction,
  publishCmsFixAction,
  setIssueStatusAction,
  startAuditAction,
} from "@/app/actions/audits";
import { EmptyState } from "@/components/empty-state";
import { HealthRing } from "@/components/health-ring";
import { AUDIT_CHUNK_BUDGET_SECONDS, AUDIT_CHUNK_PAGE_LIMIT, AUDIT_CRAWL_STOP_BUFFER_SECONDS, AUDIT_FUNCTION_MAX_DURATION_SECONDS, LIVE_CRAWL_DELAY_MS, MAX_CRAWL_PAGE_CAP } from "@/lib/audits/constants";
import { latestReadableRun, SITE_HEALTH_FORMULA } from "@/lib/audits/health";
import { issueCopy, issueTitle } from "@/lib/audits/issue-copy";
import { buildIssueView, ISSUE_CATEGORIES, ISSUE_PAGE_SIZE, ISSUE_SEVERITIES, ISSUE_STATUSES, issueHref, type IssueGroup, type IssueView } from "@/lib/audits/issue-view";
import { AUDIT_NO_PROGRESS_CHUNKS, auditCoverageCopy, auditProgressLine } from "@/lib/audits/progress";
import type { AuditCategory, AuditCoverage, AuditIssueStatus, AuditMode, AuditSeverity, CmsFixField, CmsProvider } from "@/lib/audits/types";

export type AuditIssueRow = {
  id: string;
  url: string;
  path: string;
  category: AuditCategory;
  severity: AuditSeverity;
  code: string;
  message: string;
  evidence: string;
  priority: number;
  status: AuditIssueStatus;
  fixableField: CmsFixField | null;
};

export type AuditFixRow = {
  id: string;
  issueId: string;
  provider: CmsProvider;
  field: CmsFixField;
  proposedValue: string;
  preview: string;
  status: string;
  published: boolean;
  wrote: boolean;
  connectorMode: "mock" | "live";
  error: string | null;
};

export type AuditExportRow = {
  issueId: string;
  mode: "live" | "stub";
  taskGid: string;
  taskUrl: string | null;
  createdAt: string;
};

export type AuditRunRow = {
  id: string;
  status: string;
  mode: string;
  pageCap: number;
  pagesCrawled: number;
  coverage: AuditCoverage;
  passIndex: number;
  issueCount: number;
  error: string | null;
  startedAt: string;
  finishedAt: string | null;
};

export function auditIntro(mode: AuditMode): string {
  const base = "Crawl the primary domain for technical, on-page, and AEO issues. This does not call DataForSEO.";
  const counts = "Redirects and broken links are counted once per crawled URL, not once per link.";
  if (mode === "live") return `${base} Live mode fetches the public site over HTTP. ${counts}`;
  return `${base} Mock mode uses a local fixture and does not open the public internet. ${counts}`;
}

export function AuditWorkspace({
  projectId,
  pageCap,
  cmsProvider,
  runs,
  issues,
  fixes,
  exports,
  publishEnabled,
  auditMode,
  siteHealth = null,
  issueView,
  rateLimitedPages,
  continuation = "off",
}: {
  projectId: string;
  pageCap: number;
  cmsProvider: CmsProvider | null;
  runs: AuditRunRow[];
  issues: AuditIssueRow[];
  fixes: AuditFixRow[];
  exports: AuditExportRow[];
  publishEnabled: boolean;
  auditMode: AuditMode;
  siteHealth?: { score: number; lowCoverage?: boolean } | null;
  /** Groups and totals for the whole crawl. `issues` then holds only the rows of the open rule. */
  issueView?: IssueView;
  /** Rate-limited pages in the whole crawl. `issues` holds one page of rows. */
  rateLimitedPages?: number;
  /** poll refreshes a running chunk or continues a resumable partial. paused stops that loop. */
  continuation?: "poll" | "paused" | "off";
}) {
  const router = useRouter();
  const [cap, setCap] = useState(String(pageCap));
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const latest = runs[0] ?? null;
  const completed = runs.find((run) => run.status === "completed") ?? null;
  const shown = latestReadableRun(runs);
  const [stalls, setStalls] = useState(0);
  const paused = continuation === "paused" || stalls >= AUDIT_NO_PROGRESS_CHUNKS;
  const polling = continuation === "poll" && !paused;
  useEffect(() => {
    setStalls(0);
  }, [latest?.id, latest?.pagesCrawled]);
  useEffect(() => {
    if (!polling) return;
    let cancel = false;
    let timer = 0;
    let delay = latest?.status === "running" ? 4_000 : 2_000;
    const tick = () => {
      void fetch(`/api/projects/${projectId}/audit/chunk`, { method: "POST", cache: "no-store" })
        .then(async (response) => {
          const body = (await response.json().catch(() => null)) as { paused?: boolean; reason?: string; pagesCrawled?: number } | null;
          if (cancel) return;
          if (body?.paused || body?.reason === "paused" || body?.reason === "no_progress") {
            setStalls(AUDIT_NO_PROGRESS_CHUNKS);
            return;
          }
          router.refresh();
          delay = Math.min(Math.round(delay * 1.5), 30_000);
          timer = window.setTimeout(tick, delay);
        })
        .catch(() => {
          if (cancel) return;
          delay = Math.min(Math.round(delay * 1.5), 30_000);
          timer = window.setTimeout(tick, delay);
        });
    };
    timer = window.setTimeout(tick, delay);
    return () => {
      cancel = true;
      window.clearTimeout(timer);
    };
  }, [polling, projectId, router, latest?.id, latest?.pagesCrawled, latest?.status]);
  const canContinue = completed?.coverage === "partial";
  const completedRateLimited = rateLimitedPages ?? issues.filter((issue) => issue.code === "fetch_rate_limited").length;
  const rateLimited = latest && completed && latest.id === completed.id ? completedRateLimited : 0;

  const built = issueView ? { view: issueView, rows: issues } : buildIssueView(issues, {});
  const { view, rows } = built;
  const openRows = rows.filter((issue) => issue.status === "open");
  const go = (href: string) => router.push(href, { scroll: false });

  async function run(action: () => Promise<{ ok: boolean; message?: string; error?: string }>) {
    setPending(true);
    setError(null);
    setMessage(null);
    try {
      const result = await action();
      if (result.ok) setMessage(result.message ?? "Saved.");
      else setError(result.error ?? "Something went wrong.");
      router.refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Something went wrong.");
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="space-y-4">
      <section className="card p-5">
        <div className="flex flex-wrap items-center justify-between gap-6">
          <div className="flex flex-wrap items-center gap-5">
            {siteHealth ? <HealthRing score={siteHealth.score} /> : null}
            <div>
              <h2 className="section-title">Site audit</h2>
              {siteHealth ? (
                <p className="mt-1 text-sm text-muted-foreground">
                  {shown ? `${shown.pagesCrawled.toLocaleString("en-US")} pages checked on ${shown.startedAt.slice(0, 10)}` : "Health score out of 100"}
                  {siteHealth.lowCoverage ? <span className="badge badge-neutral ml-2">Low coverage</span> : null}
                </p>
              ) : (
                <p className="mt-1 text-sm">
                  <span className="dash">—</span> <span className="text-muted-foreground">{shown ? "Not scored" : "Not audited"}</span>
                </p>
              )}
              {shown ? (
                <div className="mt-3 flex flex-wrap gap-2">
                  {ISSUE_SEVERITIES.map((severity) => (
                    <Link key={severity} scroll={false} href={issueHref(view.query, { severity, rule: undefined })} className="rounded-lg border border-border px-3 py-2 hover:bg-muted">
                      <span className="block text-xl font-semibold tabular-nums">{view.totals[severity].toLocaleString("en-US")}</span>
                      <SeverityPill severity={severity} />
                    </Link>
                  ))}
                </div>
              ) : null}
            </div>
          </div>
          <form
            className="flex flex-wrap items-end gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              void run(() => startAuditAction(projectId, cap));
            }}
          >
            <label className="text-sm">
              <span className="label">Page cap</span>
              <input
                value={cap}
                onChange={(event) => setCap(event.target.value)}
                inputMode="numeric"
                min={1}
                max={MAX_CRAWL_PAGE_CAP}
                className="input w-28 font-mono"
                aria-label="Page cap"
              />
            </label>
            <button type="submit" disabled={pending} className="btn btn-primary" title="Site audits do not call DataForSEO.">
              <span>{pending ? "Working…" : canContinue ? "Continue audit" : latest ? "Re-run audit" : "Run audit"}</span>
              {pending ? null : <span className="btn-cost">Free</span>}
            </button>
          </form>
        </div>
        {latest ? (
          <p className="lede mt-4" data-audit-poll={polling ? "on" : "off"}>
            Latest run {latest.status} · {latest.mode} · {auditCoverageCopy(latest, rateLimited)} · {latest.issueCount} issues
            {latest.error ? ` · ${latest.error}` : ""}
          </p>
        ) : (
          <p className="lede mt-4">No audit yet.</p>
        )}
        {latest ? <p className="lede mt-2">{auditProgressLine(latest.pagesCrawled, latest.pageCap)}</p> : null}
        {paused ? (
          <p className="alert alert-info mt-3" data-audit-pause="on">
            Audit paused, no progress. Continue when you want another chunk.
          </p>
        ) : null}
        {completed && latest?.id !== completed.id ? (
          <p className="lede mt-2">Showing the saved crawl below. Saved completed crawl · {auditCoverageCopy(completed, completedRateLimited)}</p>
        ) : null}
        <details className="mt-3 text-sm text-muted-foreground">
          <summary className="link cursor-pointer">How the audit and the score work</summary>
          <div className="mt-2 max-w-3xl space-y-2">
            <p>{auditIntro(auditMode)}</p>
            {siteHealth ? <p>{SITE_HEALTH_FORMULA}</p> : null}
            <p>Page cap: 1–{MAX_CRAWL_PAGE_CAP}. Live crawls wait {LIVE_CRAWL_DELAY_MS}ms between requests. Each chunk stops after about {AUDIT_CHUNK_BUDGET_SECONDS}s or {AUDIT_CHUNK_PAGE_LIMIT} pages, inside the {AUDIT_FUNCTION_MAX_DURATION_SECONDS}s limit ({AUDIT_CRAWL_STOP_BUFFER_SECONDS}s stays reserved to save). The next chunk continues on its own.</p>
          </div>
        </details>
        {message ? <p className="alert alert-info mt-3">{message}</p> : null}
        {error ? (
          <p role="alert" className="alert alert-error mt-3">
            {error}
          </p>
        ) : null}
      </section>

      <section className="card p-0">
        <div className="flex flex-wrap items-end justify-between gap-3 border-b border-border p-5">
          <div>
            <h2 className="section-title">Findings</h2>
            <p className="lede mt-1">
              {view.groups.length === 0
                ? "Each problem is listed once, with the pages it affects."
                : `${view.groups.length} ${view.groups.length === 1 ? "problem" : "problems"}, most serious first. Open one to see why it matters, how to fix it, and the pages.`}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Filter label="Severity" value={view.filters.severity} options={["all", ...ISSUE_SEVERITIES]} onChange={(severity) => go(issueHref(view.query, { severity, rule: undefined }))} />
            <Filter label="Category" value={view.filters.category} options={["all", ...ISSUE_CATEGORIES]} onChange={(category) => go(issueHref(view.query, { category, rule: undefined }))} />
            <Filter label="Status" value={view.filters.status} options={["all", ...ISSUE_STATUSES]} onChange={(status) => go(issueHref(view.query, { status, rule: undefined }))} />
          </div>
        </div>
        {selected.length > 0 ? (
          <div className="sticky top-0 z-10 flex flex-wrap items-center gap-2 border-b border-border bg-muted px-5 py-2 text-sm">
            <span>{selected.length} selected</span>
            <button type="button" disabled={pending} className="btn btn-secondary btn-tiny" onClick={() => void run(() => exportAsanaAction(projectId, selected))}>
              {`Export ${selected.length} to Asana`}
            </button>
            <TinyButton onClick={() => setSelected([])}>Clear</TinyButton>
          </div>
        ) : null}
        {view.groups.length === 0 ? (
          <div className="p-5">
            {!shown ? (
              <EmptyState title="No audit issues yet" description="Run an audit to list issues for this project." />
            ) : (
              <p className="lede">No issues match these filters.</p>
            )}
          </div>
        ) : (
          <ul className="divide-y divide-border">
            {view.groups.map((group) => {
              const open = view.rule === group.code;
              return (
                <li key={group.code} id={`rule-${group.code}`}>
                  <GroupRow group={group} open={open} crawled={shown?.pagesCrawled ?? 0} href={issueHref(view.query, { rule: open ? undefined : group.code })} />
                  {open ? (
                    <div className="space-y-4 bg-muted px-5 pb-5 pt-3">
                      <GroupHelp group={group} />
                      <div className="table-wrap bg-card">
                      <table className="data-table min-w-[44rem]">
                        <thead>
                          <tr>
                            <th className="px-3 py-2" scope="col">
                              <input
                                type="checkbox"
                                aria-label="Select every open issue shown here"
                                checked={openRows.length > 0 && openRows.every((issue) => selected.includes(issue.id))}
                                onChange={(event) => {
                                  const ids = openRows.map((issue) => issue.id);
                                  setSelected((current) => (event.target.checked ? [...new Set([...current, ...ids])] : current.filter((id) => !ids.includes(id))));
                                }}
                              />
                            </th>
                            <th className="px-3 py-2" scope="col">Page</th>
                            <th className="px-3 py-2" scope="col">What we found</th>
                            <th className="px-3 py-2" scope="col">Status</th>
                          </tr>
                        </thead>
                        <tbody>
                {rows.map((issue) => {
                  const issueFixes = fixes.filter((fix) => fix.issueId === issue.id);
                  const issueExports = exports.filter((item) => item.issueId === issue.id);
                  return (
                    <tr key={issue.id}>
                      <td>
                        {issue.status === "open" ? (
                          <input
                            type="checkbox"
                            checked={selected.includes(issue.id)}
                            aria-label={`Select ${issue.code} on ${issue.path}`}
                            onChange={(event) => {
                              setSelected((current) =>
                                event.target.checked ? [...current, issue.id] : current.filter((id) => id !== issue.id),
                              );
                            }}
                          />
                        ) : null}
                      </td>
                      <td>
                        <a href={issue.url} className="link truncate-url font-mono text-xs" title={issue.url}>
                          {issue.path}
                        </a>
                      </td>
                      <td className="max-w-xs text-xs text-muted-foreground">{issue.evidence}</td>
                      <td>
                        <p className="capitalize">{issue.status}</p>
                        <div className="mt-2 flex flex-wrap gap-1">
                          {issue.status !== "resolved" ? (
                            <TinyButton disabled={pending} onClick={() => void run(() => setIssueStatusAction(projectId, issue.id, "resolved"))}>
                              Resolve
                            </TinyButton>
                          ) : null}
                          {issue.status !== "ignored" ? (
                            <TinyButton disabled={pending} onClick={() => void run(() => setIssueStatusAction(projectId, issue.id, "ignored"))}>
                              Ignore
                            </TinyButton>
                          ) : null}
                          {issue.status !== "open" ? (
                            <TinyButton disabled={pending} onClick={() => void run(() => setIssueStatusAction(projectId, issue.id, "open"))}>
                              Reopen
                            </TinyButton>
                          ) : null}
                        </div>
                        {issueExports[0] ? (
                          <p className="mt-2 text-xs text-muted-foreground">
                            Asana {issueExports[0].mode}: {issueExports[0].taskGid}
                          </p>
                        ) : null}
                        {issue.fixableField && issue.status === "open" ? (
                          <FixEditor
                            issue={issue}
                            fixes={issueFixes}
                            defaultProvider={cmsProvider}
                            pending={pending}
                            publishEnabled={publishEnabled}
                            onDraft={(provider, value) => void run(() => createCmsDraftAction(projectId, issue.id, provider, value))}
                            onApprove={(fixId) => void run(() => approveCmsFixAction(projectId, fixId))}
                            onApply={(fixId) => void run(() => applyCmsFixAction(projectId, fixId))}
                            onPublish={(fixId) => void run(() => publishCmsFixAction(projectId, fixId))}
                          />
                        ) : null}
                      </td>
                    </tr>
                  );
                })}
                        </tbody>
                      </table>
                      </div>
                      {view.pages > 1 ? (
                        <p className="flex items-center gap-3 text-sm">
                          {view.page > 1 ? <Link scroll={false} className="btn btn-secondary btn-tiny" href={issueHref(view.query, { issuePage: String(view.page - 1) })}>Previous</Link> : null}
                          <span>
                            {((view.page - 1) * ISSUE_PAGE_SIZE + 1).toLocaleString("en-US")}–{Math.min(view.page * ISSUE_PAGE_SIZE, group.issues).toLocaleString("en-US")} of {group.issues.toLocaleString("en-US")}
                          </span>
                          {view.page < view.pages ? <Link scroll={false} className="btn btn-secondary btn-tiny" href={issueHref(view.query, { issuePage: String(view.page + 1) })}>Next</Link> : null}
                        </p>
                      ) : null}
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}

function GroupRow({ group, open, crawled, href }: { group: IssueGroup; open: boolean; crawled: number; href: string }) {
  const share = crawled > 0 ? Math.min(100, Math.round((group.pages / crawled) * 100)) : 0;
  return (
    <Link scroll={false} href={href} aria-expanded={open} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-3 hover:bg-muted">
      <span className="w-20 shrink-0">{group.scored ? <SeverityPill severity={group.severity} /> : <span className="badge badge-neutral">Info</span>}</span>
      <span className="min-w-0 flex-1 basis-64">
        <span className="block text-sm font-semibold">{issueTitle(group.code)}</span>
        <span className="block text-xs text-muted-foreground">
          {labelCategory(group.category)} · {group.message}
        </span>
      </span>
      <span className="w-40 shrink-0 text-right text-sm tabular-nums">
        {group.pages.toLocaleString("en-US")} {group.pages === 1 ? "page" : "pages"}
        <span className="meter mt-1 block" aria-hidden>
          <span style={{ width: `${Math.max(share, 2)}%` }} />
        </span>
      </span>
      <span className="w-4 shrink-0 text-muted-foreground" aria-hidden>{open ? "−" : "+"}</span>
    </Link>
  );
}

function GroupHelp({ group }: { group: IssueGroup }) {
  const copy = issueCopy(group.code);
  return (
    <div className="grid gap-4 text-sm sm:grid-cols-2">
      {copy ? (
        <>
          <div>
            <p className="font-semibold">Why it matters</p>
            <p className="mt-1">{copy.why}</p>
          </div>
          <div>
            <p className="font-semibold">How to fix it</p>
            <p className="mt-1">{copy.fix}</p>
          </div>
        </>
      ) : null}
      <p className="text-xs text-muted-foreground sm:col-span-2">
        Rule <span className="font-mono">{group.code}</span>
        {group.scored ? "" : ". For information. It does not change the score."}
      </p>
    </div>
  );
}

function FixEditor({
  issue,
  fixes,
  defaultProvider,
  pending,
  publishEnabled,
  onDraft,
  onApprove,
  onApply,
  onPublish,
}: {
  issue: AuditIssueRow;
  fixes: AuditFixRow[];
  defaultProvider: CmsProvider | null;
  pending: boolean;
  publishEnabled: boolean;
  onDraft: (provider: string, value: string) => void;
  onApprove: (fixId: string) => void;
  onApply: (fixId: string) => void;
  onPublish: (fixId: string) => void;
}) {
  const latest = fixes[0];
  const [provider, setProvider] = useState(latest?.provider ?? defaultProvider ?? "wordpress");
  const [value, setValue] = useState(latest?.proposedValue ?? "");
  const fieldLabel = issue.fixableField === "title" ? "title" : "meta description";
  return (
    <details className="mt-3">
      <summary className="link cursor-pointer text-xs">Draft {fieldLabel} fix</summary>
      <div className="mt-2 space-y-2">
        <label className="block text-xs">
          Connector
          <select
            value={provider}
            onChange={(event) => setProvider(event.target.value as CmsProvider)}
            className="select mt-1"
          >
            <option value="wordpress">WordPress</option>
            <option value="shopify">Shopify</option>
            <option value="webflow">Webflow</option>
          </select>
        </label>
        <label className="block text-xs">
          Proposed {fieldLabel}
          <textarea
            value={value}
            onChange={(event) => setValue(event.target.value)}
            rows={3}
            className="input mt-1"
          />
        </label>
        <TinyButton disabled={pending || value.trim() === ""} onClick={() => onDraft(provider, value)}>
          Save draft preview
        </TinyButton>
        {latest ? (
          <div className="rounded-lg bg-muted px-2 py-2 text-xs">
            <p className="font-medium capitalize">
              {latest.status} · {latest.connectorMode}
              {latest.published ? " · published" : " · not published"}
              {latest.wrote ? " · draft written" : " · no CMS write"}
            </p>
            <pre className="mt-1 whitespace-pre-wrap font-sans text-muted-foreground">{latest.preview}</pre>
            {latest.error ? <p className="mt-1 text-destructive">{latest.error}</p> : null}
            <div className="mt-2 flex flex-wrap gap-1">
              {latest.status === "draft" ? (
                <TinyButton disabled={pending} onClick={() => onApprove(latest.id)}>
                  Approve
                </TinyButton>
              ) : null}
              {latest.status === "approved" ? (
                <TinyButton disabled={pending} onClick={() => onApply(latest.id)}>
                  Apply draft
                </TinyButton>
              ) : null}
              {latest.status === "applied" ? (
                <TinyButton disabled={pending || !publishEnabled} onClick={() => onPublish(latest.id)}>
                  {publishEnabled ? "Publish" : "Publish locked"}
                </TinyButton>
              ) : null}
            </div>
          </div>
        ) : null}
      </div>
    </details>
  );
}

function Filter<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: readonly T[];
  onChange: (value: T) => void;
}) {
  return (
    <label className="text-xs text-muted-foreground">
      {label}
      <select
        value={value}
        onChange={(event) => onChange(event.target.value as T)}
        className="select select-compact ml-1"
        aria-label={label}
      >
        {options.map((option) => (
          <option key={option} value={option}>
            {option === "on_page" ? "on-page" : option}
          </option>
        ))}
      </select>
    </label>
  );
}

function SeverityPill({ severity }: { severity: AuditSeverity }) {
  const tone = severity === "high" ? "badge-high" : severity === "medium" ? "badge-medium" : "badge-low";
  return <span className={`badge capitalize ${tone}`}>{severity}</span>;
}

function TinyButton({ children, disabled, onClick }: { children: ReactNode; disabled?: boolean; onClick: () => void }) {
  return (
    <button type="button" disabled={disabled} onClick={onClick} className="btn btn-secondary btn-tiny">
      {children}
    </button>
  );
}

function labelCategory(category: AuditCategory): string {
  if (category === "on_page") return "On-page";
  if (category === "aeo") return "AEO";
  return "Technical";
}
