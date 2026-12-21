CREATE TABLE "disavow_decisions" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "project_id" uuid NOT NULL REFERENCES "projects"("id") ON DELETE cascade,
  "domain_from" text NOT NULL,
  "spam_score" integer,
  "decision" text DEFAULT 'review' NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE UNIQUE INDEX "disavow_decisions_project_domain" ON "disavow_decisions" ("project_id", "domain_from");
