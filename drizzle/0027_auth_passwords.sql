ALTER TABLE "auth_users" ADD COLUMN "password_hash" text;
--> statement-breakpoint
CREATE TABLE "auth_login_lockouts" (
  "bucket" text PRIMARY KEY NOT NULL,
  "failures" integer NOT NULL,
  "locked_until" timestamp with time zone,
  "updated_at" timestamp with time zone NOT NULL
);
