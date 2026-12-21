-- Safe to apply BEFORE the code in this pull request is deployed.
-- Apply order: 0022_rank_serp_top is already applied. Apply this 0023 next.
-- 0024_project_brand_terms (Quick Wins) comes after this one.
-- Old code keeps working: it still saves one monthly report per project and period,
-- and it never writes cost_state = 'reserved' or the new project columns.

-- Reserved holds are real rows. Migration 0016 only allowed measured and unknown,
-- so a reserved insert would fail the check and every paid call would error.
ALTER TABLE "api_spend" DROP CONSTRAINT "api_spend_cost_state_check";--> statement-breakpoint
ALTER TABLE "api_spend" ADD CONSTRAINT "api_spend_cost_state_check" CHECK (
  ("cost_state" = 'measured' AND "cost_usd" IS NOT NULL)
  OR ("cost_state" = 'unknown' AND "cost_usd" IS NULL)
  OR ("cost_state" = 'reserved' AND "cost_usd" IS NOT NULL)
);--> statement-breakpoint

-- Nullable columns. The previous save path does not name them, so it keeps working.
ALTER TABLE "monthly_reports" ADD COLUMN "revoked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "monthly_reports" ADD COLUMN "expires_at" timestamp with time zone;--> statement-breakpoint

-- Keep monthly_reports_project_period. The deployed save still relies on one row
-- per project and period. Frozen share links live in a new table the old code ignores.
CREATE TABLE "monthly_report_shares" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "project_id" uuid NOT NULL,
  "period" text NOT NULL,
  "token" text NOT NULL,
  "snapshot" jsonb NOT NULL,
  "created_at" timestamp with time zone NOT NULL,
  "revoked_at" timestamp with time zone,
  "expires_at" timestamp with time zone
);--> statement-breakpoint
ALTER TABLE "monthly_report_shares" ADD CONSTRAINT "monthly_report_shares_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "monthly_report_shares_token" ON "monthly_report_shares" USING btree ("token");--> statement-breakpoint

-- A farm, shop, or office can use Local without being marked as a dealership.
-- Old inserts omit these columns. The boolean defaults to false.
ALTER TABLE "projects" ADD COLUMN "has_physical_location" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "physical_address" text;--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "physical_city" text;
