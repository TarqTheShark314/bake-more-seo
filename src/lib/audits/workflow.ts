import { createAsanaClient, type AsanaClient } from "@/lib/audits/asana";
import { resolveCmsConnector } from "@/lib/audits/cms";
import {
  AuditError,
  fixableField,
  type CmsFix,
  type CmsFixField,
  type CmsProvider,
  type StoredAuditIssue,
} from "@/lib/audits/types";
import type { Stores } from "@/lib/store/types";

export function validateProposedValue(field: CmsFixField, value: string): string {
  const clean = value.replace(/\s+/g, " ").trim();
  if (!clean) throw new AuditError("Enter a replacement value.");
  if (field === "title" && (clean.length < 1 || clean.length > 120)) {
    throw new AuditError("Title must be 120 characters or fewer.");
  }
  if (field === "meta_description" && clean.length > 320) {
    throw new AuditError("Meta description must be 320 characters or fewer.");
  }
  return clean;
}

export function cmsApplyResultMessage(mode: "mock" | "live"): string {
  return mode === "mock" ? "Preview stored. The mock connector did not write to the CMS." : "Connector saved a draft and did not publish.";
}

export function previewFix(field: CmsFixField, url: string, value: string): string {
  const label = field === "title" ? "title" : "meta description";
  return `Draft ${label} for ${url}\n\n${value}\n\nNothing is written until this draft is approved and applied.`;
}

export async function exportIssuesToAsana(input: {
  stores: Stores;
  projectId: string;
  issueIds: string[];
  client?: AsanaClient;
  env?: NodeJS.ProcessEnv;
  now?: Date;
}): Promise<{ mode: "live" | "stub"; tasks: Array<{ issueId: string; taskGid: string; taskUrl: string | null }> }> {
  const ids = [...new Set(input.issueIds.map((id) => id.trim()).filter(Boolean))];
  if (ids.length === 0) throw new AuditError("Select at least one open issue to export.");
  const client = input.client ?? createAsanaClient(input.env ?? process.env);
  const tasks: Array<{ issueId: string; taskGid: string; taskUrl: string | null }> = [];
  for (const issueId of ids) {
    const issue = await input.stores.audits.getIssue(input.projectId, issueId);
    if (!issue || issue.projectId !== input.projectId) {
      throw new AuditError("One of the selected issues is not on this project.");
    }
    if (issue.status !== "open") {
      throw new AuditError("Only open issues can be exported. Ignored and resolved issues stay in the audit.");
    }
    const task = await client.createTask({
      name: `[SEO] ${issue.code} — ${issue.url}`,
      notes: asanaNotes(issue),
    });
    await input.stores.audits.recordExport({
      projectId: input.projectId,
      issueId: issue.id,
      mode: client.mode,
      taskGid: task.gid,
      taskUrl: task.url,
      createdAt: input.now ?? new Date(),
    });
    tasks.push({ issueId: issue.id, taskGid: task.gid, taskUrl: task.url });
  }
  return { mode: client.mode, tasks };
}

export async function createCmsDraft(input: {
  stores: Stores;
  projectId: string;
  issueId: string;
  provider: CmsProvider;
  proposedValue: string;
  env?: NodeJS.ProcessEnv;
}): Promise<CmsFix> {
  const issue = await requireOpenFixable(input.stores, input.projectId, input.issueId);
  const field = fixableField(issue.code);
  if (!field) throw new AuditError("This rule has no safe CMS field.");
  const value = validateProposedValue(field, input.proposedValue);
  const connector = resolveCmsConnector(input.provider, input.env ?? process.env);
  return input.stores.audits.createFix({
    projectId: input.projectId,
    issueId: issue.id,
    provider: input.provider,
    field,
    proposedValue: value,
    preview: previewFix(field, issue.url, value),
    status: "draft",
    connectorMode: connector.mode,
    published: false,
    wrote: false,
    externalId: null,
    error: null,
    approvedAt: null,
    appliedAt: null,
  });
}

export async function approveCmsFix(input: { stores: Stores; projectId: string; fixId: string; now?: Date }): Promise<CmsFix> {
  const fix = await input.stores.audits.getFix(input.projectId, input.fixId);
  if (!fix) throw new AuditError("Draft not found on this project.");
  if (fix.status !== "draft") throw new AuditError("Only a draft can be approved.");
  const updated = await input.stores.audits.updateFix(input.projectId, fix.id, {
    status: "approved",
    approvedAt: input.now ?? new Date(),
  });
  if (!updated) throw new AuditError("Draft not found on this project.");
  return updated;
}

export async function applyCmsFix(input: {
  stores: Stores;
  projectId: string;
  fixId: string;
  env?: NodeJS.ProcessEnv;
  fetchImpl?: typeof fetch;
  now?: Date;
}): Promise<CmsFix> {
  const fix = await input.stores.audits.getFix(input.projectId, input.fixId);
  if (!fix) throw new AuditError("Draft not found on this project.");
  if (fix.status !== "approved") {
    throw new AuditError("Approve the draft before applying it. Apply does not run on its own.");
  }
  const issue = await input.stores.audits.getIssue(input.projectId, fix.issueId);
  if (!issue || issue.projectId !== input.projectId) throw new AuditError("Issue not found on this project.");
  const connector = resolveCmsConnector(fix.provider, input.env ?? process.env, input.fetchImpl);
  try {
    const result = await connector.apply({
      provider: fix.provider,
      url: issue.url,
      field: fix.field,
      value: fix.proposedValue,
      mode: "draft",
    });
    if (result.published) throw new AuditError("Draft apply must not publish.");
    const updated = await input.stores.audits.updateFix(input.projectId, fix.id, {
      status: "applied",
      connectorMode: result.mode,
      published: false,
      wrote: result.wrote,
      externalId: result.externalId,
      preview: `${fix.preview}\n\nConnector preview:\n${result.preview}`,
      error: null,
      appliedAt: input.now ?? new Date(),
    });
    if (!updated) throw new AuditError("Draft not found on this project.");
    return updated;
  } catch (error) {
    const message = error instanceof Error ? error.message : "CMS apply failed.";
    await input.stores.audits.updateFix(input.projectId, fix.id, { status: "failed", error: message, published: false });
    if (error instanceof AuditError) throw error;
    throw new AuditError(message);
  }
}

export async function publishCmsFix(input: {
  stores: Stores;
  projectId: string;
  fixId: string;
  env?: NodeJS.ProcessEnv;
  fetchImpl?: typeof fetch;
}): Promise<CmsFix> {
  const env = input.env ?? process.env;
  if (env.CMS_ALLOW_PUBLISH !== "1") {
    throw new AuditError("Publishing is disabled. Set CMS_ALLOW_PUBLISH=1 after the draft is reviewed.");
  }
  const fix = await input.stores.audits.getFix(input.projectId, input.fixId);
  if (!fix) throw new AuditError("Draft not found on this project.");
  if (fix.status !== "applied" || !fix.approvedAt) {
    throw new AuditError("Apply the approved draft before publishing.");
  }
  const issue = await input.stores.audits.getIssue(input.projectId, fix.issueId);
  if (!issue) throw new AuditError("Issue not found on this project.");
  const connector = resolveCmsConnector(fix.provider, env, input.fetchImpl);
  const result = await connector.apply({
    provider: fix.provider,
    url: issue.url,
    field: fix.field,
    value: fix.proposedValue,
    mode: "publish",
  });
  const updated = await input.stores.audits.updateFix(input.projectId, fix.id, {
    published: result.published,
    wrote: result.wrote,
    externalId: result.externalId ?? fix.externalId,
    connectorMode: result.mode,
    preview: `${fix.preview}\n\nPublish result:\n${result.preview}`,
    error: null,
  });
  if (!updated) throw new AuditError("Draft not found on this project.");
  return updated;
}

async function requireOpenFixable(stores: Stores, projectId: string, issueId: string): Promise<StoredAuditIssue> {
  const issue = await stores.audits.getIssue(projectId, issueId);
  if (!issue || issue.projectId !== projectId) throw new AuditError("Issue not found on this project.");
  if (issue.status !== "open") throw new AuditError("Only open issues can be drafted.");
  if (!fixableField(issue.code)) throw new AuditError("This rule is not a safe title or meta description fix.");
  return issue;
}

function asanaNotes(issue: StoredAuditIssue): string {
  return [
    `Rule: ${issue.code}`,
    `Category: ${issue.category}`,
    `Severity: ${issue.severity}`,
    `Priority: ${issue.priority}`,
    `URL: ${issue.url}`,
    "",
    issue.message,
    "",
    `Evidence: ${issue.evidence}`,
    "",
    "Created from the Bake More SEO audit. This task was exported by an operator.",
  ].join("\n");
}
