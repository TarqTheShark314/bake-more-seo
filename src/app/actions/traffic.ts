"use server";

import { requireUser } from "@/lib/auth/guard";
import { revalidatePath } from "next/cache";
import { DomainError, normalizeDomain } from "@/lib/domains";
import { parseMarket } from "@/lib/markets";
import type { TrafficRow } from "@/lib/dataforseo/types";
import type { QueryOutcome } from "@/lib/research/outcome";
import { runBulkTraffic } from "@/lib/research/service";
import { foreignTargetsFor } from "@/lib/research/tenant";
import { resolveTrafficTargets } from "@/lib/research/traffic";
import { dedupePaid, paidRequestKey } from "@/lib/research/idempotency";
import { getRuntime, isUuid } from "@/server/runtime";

export type TrafficActionState = {
  error: string | null;
  targets: string[];
  includeCompetitors: boolean;
  extraDomain: string;
  prospectDomain: string;
  compareDomain: string;
  outcome: QueryOutcome<TrafficRow> | null;
};

export async function runTrafficLookupAction(prev: TrafficActionState, formData: FormData): Promise<TrafficActionState> {
  await requireUser();
  const projectId = String(formData.get("projectId") ?? "");
  if (!isUuid(projectId)) return { ...prev, error: "Project not found." };
  const runtime = getRuntime();
  const project = await runtime.stores.projects.get(projectId);
  if (!project) return { ...prev, error: "Project not found." };
  const market = parseMarket(String(formData.get("market") ?? ""));
  if (!market) return { ...prev, error: "Choose a market." };
  const mode = formData.get("scope") === "prospect" ? "prospect" : "project";
  const includeCompetitors = mode === "project" && formData.get("includeCompetitors") === "on";
  const extras: string[] = [];
  const prospectDomain = String(formData.get("prospectDomain") ?? "").trim();
  const compareDomain = String(formData.get("compareDomain") ?? "").trim();
  const extraDomain = String(formData.get("extraDomain") ?? "").trim();
  try {
    if (mode === "prospect") {
      if (!prospectDomain) throw new DomainError("Enter a domain to estimate.");
      extras.push(normalizeDomain(prospectDomain));
      if (compareDomain) extras.push(normalizeDomain(compareDomain));
    } else if (extraDomain) {
      extras.push(normalizeDomain(extraDomain));
    }
  } catch (error) {
    return { ...prev, error: error instanceof DomainError ? error.message : "Enter a domain like example.com." };
  }
  let targets: string[];
  try {
    targets = resolveTrafficTargets({
      mode,
      primaryDomain: project.primaryDomain,
      competitorDomains: project.competitorDomains,
      includeCompetitors,
      extraDomains: extras,
    });
  } catch (error) {
    return { ...prev, error: error instanceof DomainError ? error.message : "Enter a domain like example.com." };
  }
  if (runtime.config.mode === "misconfigured") return { ...prev, error: runtime.config.message };
  const leaked = await foreignTargetsFor(runtime.stores, project.id, targets);
  if (leaked.length > 0) {
    const noun = leaked.length === 1 ? "is another client's site" : "are other clients' sites";
    return { ...prev, error: `${leaked.join(", ")} ${noun} and is not included in this project's traffic comparison.` };
  }
  const refresh = formData.get("refresh") === "on";
  const outcome = await dedupePaid(paidRequestKey(project.id, "traffic", { targets, market, refresh }), Date.now(), () =>
    runBulkTraffic(
      { stores: runtime.stores, client: runtime.client, budgetSource: runtime.budgetSource },
      { projectId: project.id, targets, market, refresh },
    ),
  );
  if (project.systemKey === null) revalidatePath(`/projects/${project.id}/traffic`);
  else revalidatePath("/prospects/traffic");
  return {
    error: null,
    targets,
    includeCompetitors,
    extraDomain: mode === "project" ? extraDomain : "",
    prospectDomain: mode === "prospect" ? extras[0] ?? "" : "",
    compareDomain: mode === "prospect" ? extras[1] ?? "" : "",
    outcome,
  };
}
