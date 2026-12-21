ALTER TABLE "projects" ADD COLUMN "seed_keywords" text[] DEFAULT '{}'::text[] NOT NULL;
--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "business_summary" text;
