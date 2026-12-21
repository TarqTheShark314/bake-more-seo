"use server";

import { requireUser } from "@/lib/auth/guard";
import { revalidatePath } from "next/cache";
import { DomainError, parseBacklinkTarget } from "@/lib/domains";
import { LIMITS, SPAM_SCORE_LIMIT, clampLimit } from "@/lib/dataforseo/tasks";
import type { BacklinkRow, BacklinkSummaryRow, ReferringDomainRow } from "@/lib/dataforseo/types";
import type { QueryOutcome } from "@/lib/research/outcome";
import { runBacklinkHistory } from "@/lib/backlinks/history";
import { realCompetitorDomains } from "@/lib/projects/setup";
import { foreignClientPrimaries, foreignTargetsFor, leakedClientTargets, withoutForeignClientTargets } from "@/lib/research/tenant";
import { loadBacklinkTarget, runBacklinkCheck } from "@/lib/research/backlinks";
import { dedupePaid, paidRequestKey } from "@/lib/research/idempotency";
import { getRuntime, isUuid } from "@/server/runtime";

export type BacklinkActionState = {
  error: string | null;
  target: string;
  summary: QueryOutcome<BacklinkSummaryRow> | null;
  referring: QueryOutcome<ReferringDomainRow> | null;
  links: QueryOutcome<BacklinkRow> | null;
};

function readLimit(formData: FormData) {
  const parsed = Number(String(formData.get("limit") ?? ""));
  if (!Number.isInteger(parsed)) return LIMITS.backlinks.default;
  return clampLimit(parsed, LIMITS.backlinks.max, LIMITS.backlinks.default);
}

export async function runBacklinkCheckAction(prev: BacklinkActionState, formData: FormData): Promise<BacklinkActionState> {
  await requireUser();
  const projectId = String(formData.get("projectId") ?? "");
  if (!isUuid(projectId)) return { ...prev, error: "Project not found." };
  const runtime = getRuntime();
  const project = await runtime.stores.projects.get(projectId);
  if (!project) return { ...prev, error: "Project not found." };
  let parsed: { target: string; kind: "domain" | "page" };
  try {
    parsed = parseBacklinkTarget(String(formData.get("target") ?? ""));
  } catch (error) {
    return { ...prev, error: error instanceof DomainError ? error.message : "Enter a domain or a page URL." };
  }
  if (parsed.target === "prospects.example" || parsed.target.includes("://prospects.example/")) {
    return { ...prev, error: "Enter a real domain. Prospects is not a site." };
  }
  if ((await foreignTargetsFor(runtime.stores, project.id, [parsed.target])).length > 0) {
    return { ...prev, error: "That domain is another client's primary domain." };
  }
  if (runtime.config.mode === "misconfigured") return { ...prev, error: runtime.config.message };
  const limit = readLimit(formData);
  const refresh = formData.get("refresh") === "on";
  const result = await dedupePaid(
    paidRequestKey(project.id, "backlinks", { target: parsed.target, kind: parsed.kind, limit, refresh }),
    Date.now(),
    () =>
      runBacklinkCheck(
        { stores: runtime.stores, client: runtime.client, budgetSource: runtime.budgetSource },
        { projectId: project.id, target: parsed.target, kind: parsed.kind, limit, refresh },
      ),
  );
  if (project.systemKey === null) revalidatePath(`/projects/${project.id}/backlinks`);
  else revalidatePath("/prospects/backlinks");
  return { error: null, target: parsed.target, ...result };
}

export async function runBacklinkHistoryAction(formData: FormData): Promise<void> {
  await requireUser();
  const projectId = String(formData.get("projectId") ?? "");
  if (!isUuid(projectId)) return;
  const runtime = getRuntime();
  const project = await runtime.stores.projects.get(projectId);
  if (!project || runtime.config.mode === "misconfigured") return;
  let parsed: { target: string; kind: "domain" | "page" };
  try {
    parsed = parseBacklinkTarget(String(formData.get("target") ?? project.primaryDomain));
  } catch {
    return;
  }
  const foreign = foreignClientPrimaries(await runtime.stores.projects.list(), project.id);
  if (leakedClientTargets([parsed.target], foreign).length > 0) return;
  const stored = await loadBacklinkTarget(runtime.stores, project.id, parsed.target);
  const referring = stored.referring?.rows.map((row) => row.domain) ?? [];
  const spamTargets = withoutForeignClientTargets([parsed.target, ...referring], foreign).slice(0, SPAM_SCORE_LIMIT);
  const competitorRaw = realCompetitorDomains(project.competitorDomains)[0] ?? null;
  const competitor = competitorRaw && leakedClientTargets([competitorRaw], foreign).length === 0 ? competitorRaw : null;
  await runBacklinkHistory(
    { stores: runtime.stores, client: runtime.client, budgetSource: runtime.budgetSource },
    { projectId: project.id, target: parsed.target, competitor, spamTargets, limit: readLimit(formData), refresh: formData.get("refresh") === "on" },
  );
  revalidatePath(`/projects/${project.id}/backlinks`);
}

export async function saveDisavowAction(formData: FormData): Promise<void> {
  await requireUser();
  const projectId = String(formData.get("projectId") ?? "");
  const domainFrom = String(formData.get("domain") ?? "").trim().toLowerCase();
  const decision = String(formData.get("decision") ?? "");
  if (!isUuid(projectId) || !domainFrom) return;
  if (decision !== "review" && decision !== "disavow" && decision !== "keep") return;
  const spamRaw = String(formData.get("spamScore") ?? "");
  const spamScore = spamRaw === "" ? null : Number(spamRaw);
  await getRuntime().stores.disavow.save({
    projectId,
    domainFrom,
    spamScore: spamScore !== null && Number.isFinite(spamScore) ? spamScore : null,
    decision,
  });
  revalidatePath(`/projects/${projectId}/backlinks`);
}
