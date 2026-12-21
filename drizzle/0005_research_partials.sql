ALTER TABLE "projects" ADD COLUMN "system_key" text;--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "gsc_property" text;--> statement-breakpoint
CREATE UNIQUE INDEX "projects_system_key" ON "projects" USING btree ("system_key");--> statement-breakpoint
CREATE UNIQUE INDEX "projects_gsc_property" ON "projects" USING btree ("gsc_property");--> statement-breakpoint
CREATE TABLE "gsc_query_snapshots" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"period" text NOT NULL,
	"query" text NOT NULL,
	"page" text,
	"clicks" integer NOT NULL,
	"impressions" integer NOT NULL,
	"ctr" numeric(8, 6) NOT NULL,
	"position" numeric(8, 2) NOT NULL
);--> statement-breakpoint
ALTER TABLE "gsc_query_snapshots" ADD CONSTRAINT "gsc_query_snapshots_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "gsc_query_snapshots_identity" ON "gsc_query_snapshots" USING btree ("project_id", "period", "query", coalesce("page", ''));--> statement-breakpoint
CREATE TABLE "keyword_gap_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"competitors" jsonb NOT NULL,
	"location_code" integer NOT NULL,
	"language_code" text NOT NULL,
	"limit" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
ALTER TABLE "keyword_gap_runs" ADD CONSTRAINT "keyword_gap_runs_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE TABLE "keyword_gap_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"run_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"list" text NOT NULL,
	"keyword" text NOT NULL,
	"search_volume" integer,
	"keyword_difficulty" numeric(8, 2),
	"intent" text,
	"our_position" integer,
	"best_competitor" text NOT NULL,
	"best_competitor_position" integer,
	"competitors" jsonb NOT NULL,
	"score" numeric(14, 4)
);--> statement-breakpoint
ALTER TABLE "keyword_gap_items" ADD CONSTRAINT "keyword_gap_items_run_id_keyword_gap_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."keyword_gap_runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "keyword_gap_items" ADD CONSTRAINT "keyword_gap_items_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "keyword_gap_items_identity" ON "keyword_gap_items" USING btree ("run_id", "list", lower("keyword"));
