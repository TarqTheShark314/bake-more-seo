import { and, desc, eq, sql } from "drizzle-orm";
import { getDb } from "@/db/client";
import { contentBriefJobs, contentBriefs, contentDraftScores } from "@/db/schema";
import type { ContentBrief, ContentBriefJob, ContentDraftScore } from "@/lib/content/types";
import type { ContentBriefDraft, ContentBriefJobDraft, ContentScoreDraft, ContentStore } from "@/lib/store/types";

export function createPostgresContentStore(): ContentStore {
  const db = getDb();
  return {
    async insertBrief(input: ContentBriefDraft) {
      const rows = await db.insert(contentBriefs).values(input).returning();
      const row = rows[0];
      if (!row) throw new Error("Could not save the content brief.");
      return row as ContentBrief;
    },
    async listBriefs(projectId, limit) {
      const rows = await db.select().from(contentBriefs).where(eq(contentBriefs.projectId, projectId)).orderBy(desc(contentBriefs.createdAt)).limit(limit);
      return rows as ContentBrief[];
    },
    async getBrief(projectId, briefId) {
      const rows = await db.select().from(contentBriefs).where(and(eq(contentBriefs.projectId, projectId), eq(contentBriefs.id, briefId))).limit(1);
      return (rows[0] as ContentBrief | undefined) ?? null;
    },
    async latestBriefForKeyword(projectId, keyword, locationCode, languageCode) {
      const needle = keyword.trim().replace(/\s+/g, " ").toLowerCase();
      const rows = await db
        .select()
        .from(contentBriefs)
        .where(
          and(
            eq(contentBriefs.projectId, projectId),
            eq(contentBriefs.locationCode, locationCode),
            eq(contentBriefs.languageCode, languageCode),
            sql`lower(btrim(regexp_replace(${contentBriefs.keyword}, '[[:space:]]+', ' ', 'g'))) = ${needle}`,
          ),
        )
        .orderBy(desc(contentBriefs.createdAt))
        .limit(1);
      return (rows[0] as ContentBrief | undefined) ?? null;
    },
    async insertScore(input: ContentScoreDraft) {
      const draftText = input.body.slice(0, 20_000);
      const rows = await db.insert(contentDraftScores).values({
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
      }).returning();
      const row = rows[0];
      if (!row) throw new Error("Could not save the draft score.");
      return row as ContentDraftScore;
    },
    async listScores(projectId, briefId, limit) {
      const rows = await db
        .select()
        .from(contentDraftScores)
        .where(and(eq(contentDraftScores.projectId, projectId), eq(contentDraftScores.briefId, briefId)))
        .orderBy(desc(contentDraftScores.createdAt))
        .limit(limit);
      return rows as ContentDraftScore[];
    },
    async insertBriefJob(input: ContentBriefJobDraft) {
      const rows = await db.insert(contentBriefJobs).values(input).returning();
      const row = rows[0];
      if (!row) throw new Error("Could not save the content brief job.");
      return row as ContentBriefJob;
    },
    async getBriefJob(id) {
      const rows = await db.select().from(contentBriefJobs).where(eq(contentBriefJobs.id, id)).limit(1);
      return (rows[0] as ContentBriefJob | undefined) ?? null;
    },
    async saveBriefJob(job) {
      const rows = await db
        .update(contentBriefJobs)
        .set({
          status: job.status,
          briefId: job.briefId,
          error: job.error,
          serpNote: job.serpNote,
          context: job.context,
          updatedAt: job.updatedAt,
        })
        .where(eq(contentBriefJobs.id, job.id))
        .returning();
      const row = rows[0];
      if (!row) throw new Error("Job not found.");
      return row as ContentBriefJob;
    },
  };
}
