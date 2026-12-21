ALTER TABLE "api_spend" ADD COLUMN "provider" text;--> statement-breakpoint
ALTER TABLE "api_spend" ADD COLUMN "params_hash" text;--> statement-breakpoint
ALTER TABLE "api_spend" ADD COLUMN "status" text;--> statement-breakpoint
ALTER TABLE "api_spend" ADD COLUMN "run_id" text;--> statement-breakpoint
ALTER TABLE "api_spend" ADD COLUMN "flag" text;--> statement-breakpoint
ALTER TABLE "api_spend" ADD CONSTRAINT "api_spend_status_check" CHECK (
  "status" IS NULL OR "status" IN ('ok', 'aborted-after-send', 'failed', 'cached-hit')
);--> statement-breakpoint
ALTER TABLE "api_spend" ADD CONSTRAINT "api_spend_flag_check" CHECK (
  "flag" IS NULL OR "flag" IN ('duplicate', 'aborted-after-send', 'retry-rebuy', 'intentional')
);--> statement-breakpoint
CREATE INDEX "api_spend_project_fingerprint" ON "api_spend" USING btree ("project_id","params_hash","created_at");--> statement-breakpoint
CREATE TABLE "paid_call_locks" (
  "project_id" uuid NOT NULL,
  "fingerprint" text NOT NULL,
  "endpoint" text NOT NULL,
  "estimated_cost_usd" numeric(12, 6) NOT NULL,
  "run_id" text,
  "acquired_at" timestamp with time zone NOT NULL,
  CONSTRAINT "paid_call_locks_pkey" PRIMARY KEY ("project_id","fingerprint")
);--> statement-breakpoint
ALTER TABLE "paid_call_locks" ADD CONSTRAINT "paid_call_locks_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;
