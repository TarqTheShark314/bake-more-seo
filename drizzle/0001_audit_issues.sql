CREATE TABLE "asana_exports" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"issue_id" uuid NOT NULL,
	"mode" text NOT NULL,
	"task_gid" text NOT NULL,
	"task_url" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "audit_issues" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"run_id" uuid NOT NULL,
	"url" text NOT NULL,
	"category" text NOT NULL,
	"severity" text NOT NULL,
	"code" text NOT NULL,
	"message" text NOT NULL,
	"evidence" text DEFAULT '' NOT NULL,
	"priority" integer NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "audit_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"status" text NOT NULL,
	"mode" text NOT NULL,
	"page_cap" integer NOT NULL,
	"pages_crawled" integer DEFAULT 0 NOT NULL,
	"issue_count" integer DEFAULT 0 NOT NULL,
	"error" text,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "cms_fixes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"issue_id" uuid NOT NULL,
	"provider" text NOT NULL,
	"field" text NOT NULL,
	"proposed_value" text NOT NULL,
	"preview" text NOT NULL,
	"status" text NOT NULL,
	"connector_mode" text NOT NULL,
	"published" boolean DEFAULT false NOT NULL,
	"wrote" boolean DEFAULT false NOT NULL,
	"external_id" text,
	"error" text,
	"approved_at" timestamp with time zone,
	"applied_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "crawl_page_cap" integer DEFAULT 50 NOT NULL;--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "cms_provider" text;--> statement-breakpoint
ALTER TABLE "asana_exports" ADD CONSTRAINT "asana_exports_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "asana_exports" ADD CONSTRAINT "asana_exports_issue_id_audit_issues_id_fk" FOREIGN KEY ("issue_id") REFERENCES "public"."audit_issues"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_issues" ADD CONSTRAINT "audit_issues_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_issues" ADD CONSTRAINT "audit_issues_run_id_audit_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."audit_runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_runs" ADD CONSTRAINT "audit_runs_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cms_fixes" ADD CONSTRAINT "cms_fixes_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cms_fixes" ADD CONSTRAINT "cms_fixes_issue_id_audit_issues_id_fk" FOREIGN KEY ("issue_id") REFERENCES "public"."audit_issues"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "asana_exports_project" ON "asana_exports" USING btree ("project_id","created_at");--> statement-breakpoint
CREATE INDEX "audit_issues_project_run" ON "audit_issues" USING btree ("project_id","run_id");--> statement-breakpoint
CREATE INDEX "audit_issues_project_status" ON "audit_issues" USING btree ("project_id","status");--> statement-breakpoint
CREATE INDEX "audit_runs_project_started" ON "audit_runs" USING btree ("project_id","started_at");--> statement-breakpoint
CREATE INDEX "cms_fixes_project" ON "cms_fixes" USING btree ("project_id","created_at");