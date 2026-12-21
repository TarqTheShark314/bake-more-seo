-- Safe to apply BEFORE the Quick Wins code in this pull request is deployed.
-- Apply order: 0022_rank_serp_top is already applied. Apply 0023_report_share_versions
-- (share links, reserved spend, physical location) before this 0024.
-- These columns have defaults, so the current project save keeps working.
-- Own brand phrases and competitor brand phrases for Quick Wins and report highlights.
ALTER TABLE "projects" ADD COLUMN "brand_terms" text[] DEFAULT '{}'::text[] NOT NULL;
--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "competitor_brand_terms" text[] DEFAULT '{}'::text[] NOT NULL;
