"use server";

import { requireUser } from "@/lib/auth/guard";
import { revalidatePath } from "next/cache";
import { AuditError, type AuditIssueStatus, type CmsProvider } from "@/lib/audits/types";
import { auditContinuationOrigin, dispatchAuditContinuation } from "@/lib/audits/continue";
import { auditChunkShouldContinue, auditProgressLine } from "@/lib/audits/progress";
import { prepareSiteAudit, runSiteAudit } from "@/lib/audits/run";
import { applyCmsFix, approveCmsFix, cmsApplyResultMessage, createCmsDraft, exportIssuesToAsana, publishCmsFix } from "@/lib/audits/workflow";
import { DomainError } from "@/lib/domains";
import { parseCmsProvider, parseCrawlPageCap } from "@/lib/projects/validation";
import { dedupePaid, paidRequestKey } from "@/lib/research/idempotency";
import { getRuntime, isUuid } from "@/server/runtime";

export type AuditActionResult = { ok: true; message: string } | { ok: false; error: string };

function fail(error: unknown): AuditActionResult {
  if (error instanceof AuditError || error instanceof DomainError) return { ok: false, error: error.message };
  throw error;
}

export async function startAuditAction(projectId: string, pageCapRaw: string): Promise<AuditActionResult> {
  await requireUser();
  if (!isUuid(projectId)) return { ok: false, error: "Project not found." };
  try {
    const runtime = getRuntime();
    const project = await runtime.stores.projects.get(projectId);
    if (!project) return { ok: false, error: "Project not found." };
    const pageCap = parseCrawlPageCap(pageCapRaw);
    if (pageCap !== project.crawlPageCap) {
      await runtime.stores.projects.update(project.id, {
        name: project.name,
        primaryDomain: project.primaryDomain,
        competitorDomains: project.competitorDomains,
        monthlyApiBudgetUsd: project.monthlyApiBudgetUsd,
        crawlPageCap: pageCap,
        cmsProvider: project.cmsProvider,
      });
    }
    const started = await dedupePaid(paidRequestKey(project.id, "site-audit", { pageCap }), Date.now(), async () => {
      const scoped = { ...project, crawlPageCap: pageCap };
      const prepared = await prepareSiteAudit({ project: scoped, stores: runtime.stores, env: process.env, pageCap });
      if (!prepared.alreadyRunning) {
        const origin = auditContinuationOrigin(process.env);
        const baseline = prepared.prior?.checkpoint.pages.length ?? 0;
        const { after } = await import("next/server");
        after(async () => {
          try {
            const result = await runSiteAudit({
              project: scoped,
              stores: runtime.stores,
              env: process.env,
              pageCap,
              existingRun: prepared.run,
            });
            if (auditChunkShouldContinue(result.run, baseline)) {
              await dispatchAuditContinuation({ env: process.env, origin, projectId: project.id, fetchImpl: fetch });
            }
          } catch (error) {
            console.error("Audit chunk failed.", error instanceof Error ? error.message : "Audit chunk failed.");
          }
        });
      }
      return prepared;
    });
    revalidatePath(`/projects/${projectId}`);
    revalidatePath(`/projects/${projectId}/audit`);
    const line = auditProgressLine(started.run.pagesCrawled, started.run.pageCap);
    if (started.alreadyRunning) return { ok: true, message: `${line} This audit is already running.` };
    return { ok: true, message: `Audit started. ${line} The next chunks continue on their own. Audits do not call DataForSEO.` };
  } catch (error) {
    return fail(error);
  }
}

export async function saveRenderSettingsAction(projectId: string, optIn: boolean, viewport: string): Promise<AuditActionResult> {
  await requireUser();
  if (!isUuid(projectId)) return { ok: false, error: "Project not found." };
  if (viewport !== "desktop" && viewport !== "mobile" && viewport !== "both") return { ok: false, error: "Viewport must be desktop, mobile, or both." };
  const project = await getRuntime().stores.projects.get(projectId);
  if (!project) return { ok: false, error: "Project not found." };
  const saved = await getRuntime().stores.audits.saveRenderSettings(projectId, { optIn, viewport });
  if (!saved.ok) return saved;
  revalidatePath(`/projects/${projectId}/audit`);
  return { ok: true, message: optIn ? "JavaScript rendering is opted in for this project, still capped per pass." : "Only JavaScript shells are rendered, up to the pass cap." };
}

export async function setIssueStatusAction(projectId: string, issueId: string, status: AuditIssueStatus): Promise<AuditActionResult> {
  await requireUser();
  if (!isUuid(projectId) || !isUuid(issueId)) return { ok: false, error: "Issue not found on this project." };
  if (status !== "open" && status !== "resolved" && status !== "ignored") return { ok: false, error: "Unknown issue status." };
  const updated = await getRuntime().stores.audits.setIssueStatus(projectId, issueId, status, new Date());
  if (!updated) return { ok: false, error: "Issue not found on this project." };
  revalidatePath(`/projects/${projectId}/audit`);
  return { ok: true, message: `Marked ${updated.code} as ${status}.` };
}

export async function exportAsanaAction(projectId: string, issueIds: string[]): Promise<AuditActionResult> {
  await requireUser();
  if (!isUuid(projectId)) return { ok: false, error: "Project not found." };
  try {
    const result = await exportIssuesToAsana({ stores: getRuntime().stores, projectId, issueIds, env: process.env });
    revalidatePath(`/projects/${projectId}/audit`);
    const suffix =
      result.mode === "stub"
        ? " Stub mode: set ASANA_ACCESS_TOKEN and ASANA_PROJECT_GID to create real tasks. Nothing was sent to Asana."
        : " Tasks were created in the configured Asana project.";
    return { ok: true, message: `Exported ${result.tasks.length} open issue${result.tasks.length === 1 ? "" : "s"}.${suffix}` };
  } catch (error) {
    return fail(error);
  }
}

export async function createCmsDraftAction(
  projectId: string,
  issueId: string,
  providerRaw: string,
  proposedValue: string,
): Promise<AuditActionResult> {
  await requireUser();
  if (!isUuid(projectId) || !isUuid(issueId)) return { ok: false, error: "Issue not found on this project." };
  try {
    const provider = parseCmsProvider(providerRaw);
    if (!provider) return { ok: false, error: "Choose WordPress, Shopify, or Webflow before drafting a fix." };
    await createCmsDraft({ stores: getRuntime().stores, projectId, issueId, provider: provider as CmsProvider, proposedValue, env: process.env });
    revalidatePath(`/projects/${projectId}/audit`);
    return { ok: true, message: "Draft saved. Review the preview, then approve it. Nothing has been written to the CMS." };
  } catch (error) {
    return fail(error);
  }
}

export async function approveCmsFixAction(projectId: string, fixId: string): Promise<AuditActionResult> {
  await requireUser();
  if (!isUuid(projectId) || !isUuid(fixId)) return { ok: false, error: "Draft not found on this project." };
  try {
    await approveCmsFix({ stores: getRuntime().stores, projectId, fixId });
    revalidatePath(`/projects/${projectId}/audit`);
    return { ok: true, message: "Draft approved. Apply still has to be a separate step." };
  } catch (error) {
    return fail(error);
  }
}

export async function applyCmsFixAction(projectId: string, fixId: string): Promise<AuditActionResult> {
  await requireUser();
  if (!isUuid(projectId) || !isUuid(fixId)) return { ok: false, error: "Draft not found on this project." };
  try {
    const fix = await applyCmsFix({ stores: getRuntime().stores, projectId, fixId, env: process.env });
    revalidatePath(`/projects/${projectId}/audit`);
    return { ok: true, message: cmsApplyResultMessage(fix.connectorMode) };
  } catch (error) {
    return fail(error);
  }
}

export async function publishCmsFixAction(projectId: string, fixId: string): Promise<AuditActionResult> {
  await requireUser();
  if (!isUuid(projectId) || !isUuid(fixId)) return { ok: false, error: "Draft not found on this project." };
  try {
    const fix = await publishCmsFix({ stores: getRuntime().stores, projectId, fixId, env: process.env });
    revalidatePath(`/projects/${projectId}/audit`);
    return { ok: true, message: fix.published ? "Published to the CMS." : "Publish finished without a live write." };
  } catch (error) {
    return fail(error);
  }
}
