CREATE TABLE "aeo_prompts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"text" text NOT NULL,
	"intent" text,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "aeo_checks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"status" text NOT NULL,
	"mode" text NOT NULL,
	"prompt_count" integer DEFAULT 0 NOT NULL,
	"cost_usd" numeric(12, 6) DEFAULT '0' NOT NULL,
	"error" text,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "aeo_results" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"check_id" uuid NOT NULL,
	"prompt_id" uuid,
	"prompt" text NOT NULL,
	"engine" text NOT NULL,
	"origin" text NOT NULL,
	"mentioned" boolean NOT NULL,
	"cited_url" text,
	"rank_in_answer" integer,
	"competitors_named" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"excerpt" text
);
--> statement-breakpoint
CREATE TABLE "aeo_mention_snapshots" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"check_id" uuid NOT NULL,
	"engine" text NOT NULL,
	"origin" text NOT NULL,
	"mention_count" integer NOT NULL,
	"competitors" jsonb DEFAULT '[]'::jsonb NOT NULL
);
--> statement-breakpoint
ALTER TABLE "aeo_prompts" ADD CONSTRAINT "aeo_prompts_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "aeo_checks" ADD CONSTRAINT "aeo_checks_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "aeo_results" ADD CONSTRAINT "aeo_results_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "aeo_results" ADD CONSTRAINT "aeo_results_check_id_aeo_checks_id_fk" FOREIGN KEY ("check_id") REFERENCES "public"."aeo_checks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "aeo_results" ADD CONSTRAINT "aeo_results_prompt_id_aeo_prompts_id_fk" FOREIGN KEY ("prompt_id") REFERENCES "public"."aeo_prompts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "aeo_mention_snapshots" ADD CONSTRAINT "aeo_mention_snapshots_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "aeo_mention_snapshots" ADD CONSTRAINT "aeo_mention_snapshots_check_id_aeo_checks_id_fk" FOREIGN KEY ("check_id") REFERENCES "public"."aeo_checks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "aeo_prompts_project_text" ON "aeo_prompts" USING btree ("project_id", lower("text"));--> statement-breakpoint
CREATE INDEX "aeo_prompts_project" ON "aeo_prompts" USING btree ("project_id","created_at");--> statement-breakpoint
CREATE INDEX "aeo_checks_project_started" ON "aeo_checks" USING btree ("project_id","started_at");--> statement-breakpoint
CREATE UNIQUE INDEX "aeo_results_check_prompt_engine" ON "aeo_results" USING btree ("check_id", lower("prompt"), "engine");--> statement-breakpoint
CREATE INDEX "aeo_results_project_check" ON "aeo_results" USING btree ("project_id","check_id");--> statement-breakpoint
CREATE UNIQUE INDEX "aeo_snapshots_check_engine" ON "aeo_mention_snapshots" USING btree ("check_id","engine");
