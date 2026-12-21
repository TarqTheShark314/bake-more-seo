"use server";

import { requireUser } from "@/lib/auth/guard";
import { revalidatePath } from "next/cache";
import { selectGapCompetitors, runKeywordGap, saveKeywordGap } from "@/lib/research/keyword-gap";
import { emptyOutcome, type QueryOutcome } from "@/lib/research/outcome";
import type { GapItem } from "@/lib/research/gap";
import { LIMITS, clampLimit } from "@/lib/dataforseo/tasks";
import { parseMarket, type Market } from "@/lib/markets";
import type { Project } from "@/lib/store/types";
import { dedupePaid, paidRequestKey } from "@/lib/research/idempotency";
import { getRuntime, isUuid } from "@/server/runtime";

type GapFormRead =
  | { error: string }
  | {
      project: Project;
      market: Market;
      competitors: string[];
      runtime: ReturnType<typeof getRuntime>;
      limit: number;
    };

function readyGapForm(read: GapFormRead): read is Extract<GapFormRead, { project: Project }> {
  return "project" in read;
}

export type GapActionState = { error: string | null; missing: QueryOutcome<GapItem> | null; weak: QueryOutcome<GapItem> | null; runId: string | null };

function limitOf(formData: FormData) {
  const parsed = Number(String(formData.get("limit") ?? ""));
  if (!Number.isInteger(parsed)) return LIMITS.intersection.default;
  return clampLimit(parsed, LIMITS.intersection.max, LIMITS.intersection.default);
}

async function readForm(formData: FormData): Promise<GapFormRead> {
  const projectId = String(formData.get("projectId") ?? "");
  if (!isUuid(projectId)) return { error: "Project not found." as const };
  const project = await getRuntime().stores.projects.get(projectId);
  if (!project) return { error: "Project not found." as const };
  const market = parseMarket(String(formData.get("market") ?? ""));
  if (!market) return { error: "Choose a market." as const };
  const selected = selectGapCompetitors(project.competitorDomains, formData.getAll("competitors").map((value) => String(value)));
  if (!selected.ok) return { error: selected.message };
  const runtime = getRuntime();
  if (runtime.config.mode === "misconfigured") return { error: runtime.config.message };
  return { project, market, competitors: selected.competitors, runtime, limit: limitOf(formData) };
}

export async function runKeywordGapAction(prev: GapActionState, formData: FormData): Promise<GapActionState> {
  await requireUser();
  const read = await readForm(formData);
  if (!readyGapForm(read)) return { ...prev, error: read.error };
  const refresh = formData.get("refresh") === "on";
  const result = await dedupePaid(
    paidRequestKey(read.project.id, "keyword-gap", { competitors: read.competitors, market: read.market, limit: read.limit, refresh }),
    Date.now(),
    () =>
      runKeywordGap(
        { stores: read.runtime.stores, client: read.runtime.client, budgetSource: read.runtime.budgetSource },
        {
          projectId: read.project.id,
          primaryDomain: read.project.primaryDomain,
          competitors: read.competitors,
          market: read.market,
          limit: read.limit,
          refresh,
        },
      ),
  );
  revalidatePath(`/projects/${read.project.id}/competitors`);
  return { error: result.error, missing: result.missing, weak: result.weak, runId: prev.runId };
}

export async function saveKeywordGapAction(prev: GapActionState, formData: FormData): Promise<GapActionState> {
  await requireUser();
  const read = await readForm(formData);
  if (!readyGapForm(read)) return { ...prev, error: read.error };
  const saved = await dedupePaid(paidRequestKey(read.project.id, "keyword-gap-save", { competitors: read.competitors, market: read.market, limit: read.limit }), Date.now(), () => saveKeywordGap(read.runtime.stores, {
    projectId: read.project.id,
    primaryDomain: read.project.primaryDomain,
    competitors: read.competitors,
    market: read.market,
    limit: read.limit,
    now: new Date(),
  }));
  if (!saved.ok) return { ...prev, error: saved.error };
  revalidatePath(`/projects/${read.project.id}/competitors`);
  return { ...prev, error: null, runId: saved.runId };
}

export async function emptyGapState(): Promise<GapActionState> {
  await requireUser();
  return { error: null, missing: emptyOutcome<GapItem>("labs.domain_intersection", null, { recorded: false }), weak: emptyOutcome<GapItem>("labs.domain_intersection", null, { recorded: false }), runId: null };
}
