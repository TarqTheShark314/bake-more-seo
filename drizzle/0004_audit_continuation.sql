ALTER TABLE "audit_runs" ADD COLUMN "coverage" text DEFAULT 'complete' NOT NULL;--> statement-breakpoint
ALTER TABLE "audit_runs" ADD COLUMN "pass_index" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "audit_runs" ADD COLUMN "continues_from" uuid;--> statement-breakpoint
ALTER TABLE "audit_runs" ADD CONSTRAINT "audit_runs_continues_from_audit_runs_id_fk" FOREIGN KEY ("continues_from") REFERENCES "public"."audit_runs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE TABLE "audit_checkpoints" (
	"run_id" uuid PRIMARY KEY NOT NULL,
	"project_id" uuid NOT NULL,
	"payload" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
ALTER TABLE "audit_checkpoints" ADD CONSTRAINT "audit_checkpoints_run_id_audit_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."audit_runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_checkpoints" ADD CONSTRAINT "audit_checkpoints_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;
