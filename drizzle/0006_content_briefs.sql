CREATE TABLE "content_briefs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"keyword" text NOT NULL,
	"location_code" integer NOT NULL,
	"language_code" text NOT NULL,
	"device" text NOT NULL,
	"status" text NOT NULL,
	"incomplete_reason" text,
	"word_count_target" integer NOT NULL,
	"flesch_target" integer NOT NULL,
	"related_keywords" jsonb NOT NULL,
	"outline" jsonb NOT NULL,
	"paa" jsonb NOT NULL,
	"entities" jsonb NOT NULL,
	"faq" jsonb NOT NULL,
	"schema_suggestion" text NOT NULL,
	"rivals" jsonb NOT NULL,
	"title_tip" text NOT NULL,
	"meta_tip" text NOT NULL,
	"llm_error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "content_briefs" ADD CONSTRAINT "content_briefs_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "content_briefs_project_created" ON "content_briefs" USING btree ("project_id","created_at");
--> statement-breakpoint
CREATE TABLE "content_draft_scores" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"brief_id" uuid NOT NULL,
	"title" text NOT NULL,
	"meta_description" text NOT NULL,
	"draft_text" text NOT NULL,
	"draft_chars" integer NOT NULL,
	"draft_truncated" boolean NOT NULL,
	"overall" integer NOT NULL,
	"seo_score" integer NOT NULL,
	"readability_score" integer NOT NULL,
	"stuffing" boolean NOT NULL,
	"stuffing_term" text,
	"breakdown" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "content_draft_scores" ADD CONSTRAINT "content_draft_scores_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "content_draft_scores" ADD CONSTRAINT "content_draft_scores_brief_id_content_briefs_id_fk" FOREIGN KEY ("brief_id") REFERENCES "public"."content_briefs"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "content_draft_scores_brief_created" ON "content_draft_scores" USING btree ("brief_id","created_at");
