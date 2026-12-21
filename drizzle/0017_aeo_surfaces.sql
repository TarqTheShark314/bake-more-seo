CREATE TABLE "aeo_surface_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"status" text NOT NULL,
	"mode" text NOT NULL,
	"target" text DEFAULT '' NOT NULL,
	"cost_usd" numeric(12, 6),
	"cost_state" text NOT NULL,
	"summary" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "aeo_surface_runs" ADD CONSTRAINT "aeo_surface_runs_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "aeo_surface_runs_project_created" ON "aeo_surface_runs" USING btree ("project_id","created_at");
