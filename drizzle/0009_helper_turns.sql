-- Platform Helper turns. Does not alter content_brief_jobs or any other table.
CREATE TABLE "helper_turns" (
	"id" text PRIMARY KEY NOT NULL,
	"session_id" text NOT NULL,
	"status" text NOT NULL,
	"user_message" text NOT NULL,
	"path" text NOT NULL,
	"project_id" text,
	"domain" text,
	"proposal" jsonb,
	"reply_text" text,
	"error" text,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE INDEX "helper_turns_created_at" ON "helper_turns" USING btree ("created_at");
