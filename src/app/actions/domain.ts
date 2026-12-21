"use server";

import { requireUser } from "@/lib/auth/guard";
import { revalidatePath } from "next/cache";
import { DomainError, normalizeDomain } from "@/lib/domains";
import { parseMarket, type Market } from "@/lib/markets";
import type { DomainHistoryRow, DomainOverviewRow, RankedKeywordRow, RelevantPageRow } from "@/lib/dataforseo/types";
import { runDomainOverview } from "@/lib/research/domain";
import type { QueryOutcome } from "@/lib/research/outcome";
import { dedupePaid, paidRequestKey } from "@/lib/research/idempotency";
import { getRuntime, isUuid } from "@/server/runtime";

export type DomainActionState = {
  error: string | null;
  target: string;
  overview: QueryOutcome<DomainOverviewRow> | null;
  history: QueryOutcome<DomainHistoryRow> | null;
  pages: QueryOutcome<RelevantPageRow> | null;
  keywords: QueryOutcome<RankedKeywordRow> | null;
};

export async function runDomainOverviewAction(prev: DomainActionState, formData: FormData): Promise<DomainActionState> {
  await requireUser();
  const projectId = String(formData.get("projectId") ?? "");
  if (!isUuid(projectId)) return { ...prev, error: "Project not found." };
  const runtime = getRuntime();
  const project = await runtime.stores.projects.get(projectId);
  if (!project) return { ...prev, error: "Project not found." };
  const market = parseMarket(String(formData.get("market") ?? ""));
  if (!market) return { ...prev, error: "Choose a market." };
  let target = "";
  try {
    target = normalizeDomain(String(formData.get("target") ?? ""));
  } catch (error) {
    return { ...prev, error: error instanceof DomainError ? error.message : "Enter a domain like example.com." };
  }
  if (runtime.config.mode === "misconfigured") return { ...prev, error: runtime.config.message };
  const refresh = formData.get("refresh") === "on";
  const result = await dedupePaid(paidRequestKey(project.id, "domain-overview", { target, market, refresh }), Date.now(), () =>
    runDomainOverview(
      { stores: runtime.stores, client: runtime.client, budgetSource: runtime.budgetSource },
      { projectId: project.id, target, market, refresh },
    ),
  );
  if (project.systemKey === null) revalidatePath(`/projects/${project.id}/domain`);
  else revalidatePath("/prospects");
  return { error: null, target, ...result };
}

export async function domainMarket(project: { locationCode: number; languageCode: string }): Promise<Market> {
  await requireUser();
  return parseMarket(`${project.locationCode}:${project.languageCode}`) ?? parseMarket("2840:en")!;
}
