CREATE TABLE "api_cache" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"endpoint" text NOT NULL,
	"params_hash" text NOT NULL,
	"params" jsonb NOT NULL,
	"raw_payload" jsonb NOT NULL,
	"normalized_rows" jsonb NOT NULL,
	"normalized_meta" jsonb NOT NULL,
	"cost_usd" numeric(12, 6) NOT NULL,
	"source" text NOT NULL,
	"fetched_at" timestamp with time zone NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "api_spend" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"endpoint" text NOT NULL,
	"cache_hit" boolean NOT NULL,
	"stale" boolean DEFAULT false NOT NULL,
	"budget_blocked" boolean DEFAULT false NOT NULL,
	"cost_usd" numeric(12, 6) NOT NULL,
	"estimated_cost_usd" numeric(12, 6) NOT NULL,
	"source" text NOT NULL,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "projects" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"primary_domain" text NOT NULL,
	"competitor_domains" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"monthly_api_budget_usd" numeric(12, 2),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "api_cache" ADD CONSTRAINT "api_cache_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "api_spend" ADD CONSTRAINT "api_spend_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "api_cache_project_endpoint_hash" ON "api_cache" USING btree ("project_id","endpoint","params_hash");--> statement-breakpoint
CREATE INDEX "api_cache_project_endpoint_fetched" ON "api_cache" USING btree ("project_id","endpoint","fetched_at");--> statement-breakpoint
CREATE INDEX "api_spend_project_created" ON "api_spend" USING btree ("project_id","created_at");