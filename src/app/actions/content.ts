"use server";

import { requireUser } from "@/lib/auth/guard";
import { revalidatePath } from "next/cache";
import { contentConfigError, generateContentBrief } from "@/lib/content/brief";
import { KEYWORD_ERROR, MARKET_ERROR, PROJECT_NOT_FOUND, PROSPECTS_REFUSAL } from "@/lib/content/copy";
import { saveDraftScore } from "@/lib/content/score";
import { collapseKeyword } from "@/lib/content/text";
import { parseMarket } from "@/lib/markets";
import { dedupePaid, paidRequestKey } from "@/lib/research/idempotency";
import { getRuntime, isUuid } from "@/server/runtime";

export type GenerateState = { error: string | null; briefId: string | null; serpNote: string | null; jobId: string | null };
export type ScoreState = { error: string | null; scoreId: string | null };

export async function generateContentBriefAction(_prev: GenerateState, formData: FormData): Promise<GenerateState> {
  await requireUser();
  const projectId = String(formData.get("projectId") ?? "");
  if (!isUuid(projectId)) return { error: PROJECT_NOT_FOUND, briefId: null, serpNote: null, jobId: null };
  const runtime = getRuntime();
  const project = await runtime.stores.projects.get(projectId);
  if (!project) return { error: PROJECT_NOT_FOUND, briefId: null, serpNote: null, jobId: null };
  if (project.systemKey !== null) return { error: PROSPECTS_REFUSAL, briefId: null, serpNote: null, jobId: null };
  const configError = contentConfigError(runtime.config);
  if (configError) return { error: configError, briefId: null, serpNote: null, jobId: null };
  const keyword = collapseKeyword(String(formData.get("keyword") ?? ""));
  if (keyword.length < 2 || keyword.length > 80) return { error: KEYWORD_ERROR, briefId: null, serpNote: null, jobId: null };
  const market = parseMarket(String(formData.get("market") ?? ""));
  if (!market) return { error: MARKET_ERROR, briefId: null, serpNote: null, jobId: null };
  const refresh = formData.get("refresh") === "on";
  const result = await dedupePaid(paidRequestKey(project.id, "content-brief", { keyword, market, refresh }), Date.now(), () =>
    generateContentBrief(
      { stores: runtime.stores, client: runtime.client, budgetSource: runtime.budgetSource },
      { projectId: project.id, keyword, market, refresh },
    ),
  );
  revalidatePath(`/projects/${project.id}/content`);
  return result;
}

export async function scoreContentDraftAction(_prev: ScoreState, formData: FormData): Promise<ScoreState> {
  await requireUser();
  const projectId = String(formData.get("projectId") ?? "");
  if (!isUuid(projectId)) return { error: PROJECT_NOT_FOUND, scoreId: null };
  const runtime = getRuntime();
  const project = await runtime.stores.projects.get(projectId);
  if (!project) return { error: PROJECT_NOT_FOUND, scoreId: null };
  if (project.systemKey !== null) return { error: PROSPECTS_REFUSAL, scoreId: null };
  const result = await saveDraftScore(runtime.stores, {
    projectId: project.id,
    briefId: String(formData.get("briefId") ?? ""),
    title: String(formData.get("title") ?? ""),
    meta: String(formData.get("meta") ?? ""),
    body: String(formData.get("body") ?? ""),
  });
  revalidatePath(`/projects/${project.id}/content`);
  return result;
}
