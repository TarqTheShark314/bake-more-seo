CREATE TABLE "audit_page_captures" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"run_id" uuid NOT NULL,
	"document_key" text NOT NULL,
	"source" text NOT NULL,
	"profile" text DEFAULT '' NOT NULL,
	"requested_url" text NOT NULL,
	"final_url" text NOT NULL,
	"status" integer NOT NULL,
	"content_type" text DEFAULT '' NOT NULL,
	"body" text DEFAULT '' NOT NULL,
	"body_bytes" integer NOT NULL,
	"stored_bytes" integer NOT NULL,
	"truncated" boolean DEFAULT false NOT NULL,
	"sha256" text NOT NULL,
	"blocked_requests" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "audit_page_captures" ADD CONSTRAINT "audit_page_captures_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_page_captures" ADD CONSTRAINT "audit_page_captures_run_id_audit_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."audit_runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "audit_page_captures_slot" ON "audit_page_captures" USING btree ("run_id","document_key","source","profile");
