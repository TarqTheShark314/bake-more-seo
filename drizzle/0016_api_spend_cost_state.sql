ALTER TABLE "api_spend" ALTER COLUMN "cost_usd" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "api_spend" ADD COLUMN "cost_state" text DEFAULT 'measured' NOT NULL;--> statement-breakpoint
ALTER TABLE "api_spend" ADD CONSTRAINT "api_spend_cost_state_check" CHECK (
  ("cost_state" = 'measured' AND "cost_usd" IS NOT NULL)
  OR ("cost_state" = 'unknown' AND "cost_usd" IS NULL)
);
