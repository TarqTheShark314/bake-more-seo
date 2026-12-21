CREATE TABLE IF NOT EXISTS "project_render_settings" (
  "project_id" uuid PRIMARY KEY NOT NULL REFERENCES "projects"("id") ON DELETE CASCADE,
  "opt_in" boolean DEFAULT false NOT NULL,
  "viewport" text DEFAULT 'desktop' NOT NULL,
  "updated_at" timestamptz DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "audit_render_pages" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "project_id" uuid NOT NULL REFERENCES "projects"("id") ON DELETE CASCADE,
  "run_id" uuid NOT NULL REFERENCES "audit_runs"("id") ON DELETE CASCADE,
  "url" text NOT NULL,
  "render_state" text NOT NULL,
  "detail" text,
  "created_at" timestamptz DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "audit_render_pages_run_url" ON "audit_render_pages" ("run_id", "url");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "aeo_site_retrievals" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "project_id" uuid NOT NULL REFERENCES "projects"("id") ON DELETE CASCADE,
  "run_id" uuid NOT NULL REFERENCES "audit_runs"("id") ON DELETE CASCADE,
  "prompt_text" text NOT NULL,
  "method_id" text NOT NULL,
  "state" text NOT NULL,
  "trace" jsonb NOT NULL,
  "created_at" timestamptz DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "aeo_site_retrievals_project_run" ON "aeo_site_retrievals" ("project_id", "run_id");
