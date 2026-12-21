CREATE TABLE IF NOT EXISTS "aeo_engine_claims" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "project_id" uuid NOT NULL REFERENCES "projects"("id") ON DELETE CASCADE,
  "check_id" uuid REFERENCES "aeo_checks"("id") ON DELETE CASCADE,
  "prompt_key" text NOT NULL,
  "engine" text NOT NULL,
  "created_at" timestamptz DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "aeo_engine_claims_project_prompt_engine" ON "aeo_engine_claims" ("project_id", "prompt_key", "engine");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "aeo_engine_claims_check_id" ON "aeo_engine_claims" ("check_id");
--> statement-breakpoint
ALTER TABLE "aeo_engine_claims" ALTER COLUMN "check_id" DROP NOT NULL;
