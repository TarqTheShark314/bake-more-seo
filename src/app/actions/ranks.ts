"use server";

import { requireUser } from "@/lib/auth/guard";
import { revalidatePath } from "next/cache";
import { DomainError } from "@/lib/domains";
import { parseRankTargets } from "@/lib/ranks/targets";
import { runProjectRankCheck } from "@/lib/ranks/run";
import { dedupePaid, paidRequestKey } from "@/lib/research/idempotency";
import { getRuntime, isUuid } from "@/server/runtime";

export type RankFormState = { error: string | null; message: string | null };

export async function saveRankTargetsAction(_prev: RankFormState, formData: FormData): Promise<RankFormState> {
  await requireUser();
  const projectId = String(formData.get("projectId") ?? "");
  if (!isUuid(projectId)) return { error: "Project not found.", message: null };
  const runtime = getRuntime();
  const project = await runtime.stores.projects.get(projectId);
  if (!project) return { error: "Project not found.", message: null };
  try {
    const targets = parseRankTargets({
      keywordsRaw: String(formData.get("keywords") ?? ""),
      locationCodeRaw: String(formData.get("locationCode") ?? ""),
      languageCodeRaw: String(formData.get("languageCode") ?? ""),
      devicesRaw: formData.getAll("devices").map((value) => String(value)),
      rankCompetitorsRaw: String(formData.get("rankCompetitors") ?? ""),
      primaryDomain: project.primaryDomain,
    });
    const updated = await runtime.stores.projects.update(projectId, {
      name: project.name,
      primaryDomain: project.primaryDomain,
      competitorDomains: project.competitorDomains,
      monthlyApiBudgetUsd: project.monthlyApiBudgetUsd,
      crawlPageCap: project.crawlPageCap,
      cmsProvider: project.cmsProvider,
      locationCode: targets.locationCode,
      languageCode: targets.languageCode,
      devices: targets.devices,
      rankCompetitorDomains: targets.rankCompetitorDomains,
    });
    if (!updated) return { error: "Project not found.", message: null };
    await runtime.stores.ranks.replaceKeywords(
      projectId,
      targets.keywords.flatMap((keyword) =>
        targets.devices.map((device) => ({
          projectId,
          keyword,
          locationCode: targets.locationCode,
          device,
        })),
      ),
    );
    revalidatePath(`/projects/${projectId}/ranks`);
    const tracked = targets.keywords.length * targets.devices.length;
    return {
      error: null,
      message: `Saved ${targets.keywords.length} keyword${targets.keywords.length === 1 ? "" : "s"} on ${targets.devices.join(" and ")} (${tracked} checks per week).`,
    };
  } catch (error) {
    if (error instanceof DomainError) return { error: error.message, message: null };
    throw error;
  }
}

export async function runRankCheckAction(
  projectId: string,
  options?: { rebuyUnstored?: boolean },
): Promise<{ ok: true; message: string; wrote: boolean } | { ok: false; error: string; wrote: boolean }> {
  await requireUser();
  if (!isUuid(projectId)) return { ok: false, error: "Project not found.", wrote: false };
  const runtime = getRuntime();
  const project = await runtime.stores.projects.get(projectId);
  if (!project) return { ok: false, error: "Project not found.", wrote: false };
  const rebuyUnstored = options?.rebuyUnstored === true;
  const result = await dedupePaid(paidRequestKey(project.id, "rank-check", { rebuyUnstored }), Date.now(), () =>
    runProjectRankCheck({
      project,
      stores: runtime.stores,
      client: runtime.client,
      env: process.env,
      force: false,
      manual: true,
      rebuyUnstored,
    }),
  );
  revalidatePath(`/projects/${projectId}`);
  revalidatePath(`/projects/${projectId}/ranks`);
  const wrote = result.status !== "skipped" && !(result.status === "failed" && result.mode === null && result.keywordCount === 0);
  if (result.status === "failed") return { ok: false, error: result.error ?? "Rank check failed.", wrote };
  if (result.status === "skipped" && result.keywordCount === 0) {
    return { ok: false, error: "Add tracked keywords before running a weekly check.", wrote: false };
  }
  if (result.status === "skipped") {
    return { ok: false, error: result.error ?? "Already checked this week. The table is showing that run.", wrote: false };
  }
  const noun = `${result.keywordCount} keyword${result.keywordCount === 1 ? "" : "s"}`;
  const note = result.error ? ` ${result.error}` : "";
  if (result.mode === "live") {
    return { ok: true, message: `Checked ${noun} in live mode. Recorded $${result.costUsd.toFixed(4)}.${note}`, wrote };
  }
  return { ok: true, message: `Checked ${noun} in mock mode. Mock checks record $0.${note}`, wrote };
}
