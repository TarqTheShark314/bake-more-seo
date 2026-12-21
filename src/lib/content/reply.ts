import { finalizeContentBrief } from "@/lib/content/brief";
import { CONTENT_BRIEF_TIMEOUT_ERROR, loadBriefJob } from "@/lib/content/jobs";
import { applyOverlay, contentBriefOverlaySchema } from "@/lib/content/llm";
import type { ContentStore } from "@/lib/store/types";
import type { z } from "zod";

type Overlay = z.infer<typeof contentBriefOverlaySchema>;

export async function applyContentBriefReply(
  store: ContentStore,
  body: { jobId: string; ok: boolean; brief?: Overlay; error?: string },
  now = new Date(),
): Promise<{ ok: true } | { ok: false; status: 400 | 404; message: string }> {
  const job = await loadBriefJob(store, body.jobId, now);
  if (!job) return { ok: false, status: 404, message: "Job not found." };
  if (job.status !== "pending") {
    const message = job.error === CONTENT_BRIEF_TIMEOUT_ERROR ? "Job timed out." : "Job is already finished.";
    return { ok: false, status: 400, message };
  }
  if (!body.ok) {
    const message = body.error?.trim().slice(0, 300) || "The content bot could not draft this brief.";
    await store.saveBriefJob({ ...job, status: "error", error: message, updatedAt: now });
    return { ok: true };
  }
  if (!body.brief) return { ok: false, status: 400, message: "Invalid body." };
  const overlay = applyOverlay(job.keyword, job.context.skeleton, body.brief);
  const saved = await store.insertBrief(finalizeContentBrief({
    projectId: job.projectId,
    keyword: job.keyword,
    locationCode: job.locationCode,
    languageCode: job.languageCode,
    createdAt: now,
    paa: job.context.paa,
    cards: job.context.cards,
    skeleton: job.context.skeleton,
    hadRows: true,
    applied: overlay.applied,
    validationFailed: overlay.validationFailed,
    llmError: overlay.llmError,
    relatedKeywords: overlay.relatedKeywords,
    outline: overlay.outline,
    entities: overlay.entities,
    faq: overlay.faq,
    titleTip: overlay.titleTip,
    metaTip: overlay.metaTip,
  }));
  await store.saveBriefJob({ ...job, status: "done", briefId: saved.id, error: null, updatedAt: now });
  return { ok: true };
}
