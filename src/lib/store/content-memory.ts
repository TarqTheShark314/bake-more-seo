import { randomUUID } from "node:crypto";
import type { ContentBrief, ContentBriefJob, ContentDraftScore } from "@/lib/content/types";
import type { ContentBriefDraft, ContentBriefJobDraft, ContentScoreDraft, ContentStore } from "@/lib/store/types";

export function createMemoryContentStore(): { store: ContentStore; drop(projectId: string): void } {
  const briefs = new Map<string, ContentBrief>();
  const scores = new Map<string, ContentDraftScore>();
  const jobs = new Map<string, ContentBriefJob>();
  const store: ContentStore = {
    async insertBrief(input: ContentBriefDraft) {
      const brief: ContentBrief = { ...input, id: randomUUID(), relatedKeywords: [...input.relatedKeywords], outline: input.outline.map((item) => ({ ...item, h3s: [...item.h3s] })), paa: [...input.paa], entities: [...input.entities], faq: input.faq.map((item) => ({ ...item })), rivals: input.rivals.map((rival) => ({ ...rival })) };
      briefs.set(brief.id, brief);
      return brief;
    },
    async listBriefs(projectId, limit) {
      return [...briefs.values()].filter((brief) => brief.projectId === projectId).sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime()).slice(0, limit);
    },
    async getBrief(projectId, briefId) {
      const brief = briefs.get(briefId);
      if (!brief || brief.projectId !== projectId) return null;
      return brief;
    },
    async latestBriefForKeyword(projectId, keyword, locationCode, languageCode) {
      const needle = keyword.trim().replace(/\s+/g, " ").toLowerCase();
      return (
        [...briefs.values()]
          .filter(
            (brief) =>
              brief.projectId === projectId &&
              brief.locationCode === locationCode &&
              brief.languageCode === languageCode &&
              brief.keyword.trim().replace(/\s+/g, " ").toLowerCase() === needle,
          )
          .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0] ?? null
      );
    },
    async insertScore(input: ContentScoreDraft) {
      const draftText = input.body.slice(0, 20_000);
      const score: ContentDraftScore = {
        id: randomUUID(),
        projectId: input.projectId,
        briefId: input.briefId,
        title: input.title,
        metaDescription: input.metaDescription,
        draftText,
        draftChars: input.body.length,
        draftTruncated: draftText.length !== input.body.length,
        overall: input.overall,
        seoScore: input.seoScore,
        readabilityScore: input.readabilityScore,
        stuffing: input.stuffing,
        stuffingTerm: input.stuffingTerm,
        breakdown: input.breakdown,
        createdAt: input.createdAt,
      };
      scores.set(score.id, score);
      return score;
    },
    async listScores(projectId, briefId, limit) {
      return [...scores.values()].filter((score) => score.projectId === projectId && score.briefId === briefId).sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime()).slice(0, limit);
    },
    async insertBriefJob(input: ContentBriefJobDraft) {
      const job: ContentBriefJob = { ...input, id: randomUUID(), context: input.context };
      jobs.set(job.id, job);
      return job;
    },
    async getBriefJob(id) {
      return jobs.get(id) ?? null;
    },
    async saveBriefJob(job) {
      if (!jobs.has(job.id)) throw new Error("Job not found.");
      jobs.set(job.id, job);
      return job;
    },
  };
  return {
    store,
    drop(projectId: string) {
      for (const [id, brief] of briefs) if (brief.projectId === projectId) briefs.delete(id);
      for (const [id, score] of scores) if (score.projectId === projectId) scores.delete(id);
      for (const [id, job] of jobs) if (job.projectId === projectId) jobs.delete(id);
    },
  };
}
