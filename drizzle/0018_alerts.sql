CREATE TABLE "alert_settings" (
  "project_id" uuid PRIMARY KEY NOT NULL REFERENCES "projects"("id") ON DELETE cascade,
  "rank_drop_positions" integer DEFAULT 5 NOT NULL,
  "health_drop_points" numeric(8, 2) DEFAULT 5 NOT NULL,
  "traffic_drop_pct" numeric(8, 2) DEFAULT 20 NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "notifications" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "project_id" uuid NOT NULL REFERENCES "projects"("id") ON DELETE cascade,
  "kind" text NOT NULL,
  "fingerprint" text NOT NULL,
  "title" text NOT NULL,
  "body" text NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "read_at" timestamp with time zone
);

CREATE UNIQUE INDEX "notifications_project_fingerprint" ON "notifications" ("project_id", "fingerprint");
CREATE INDEX "notifications_project_created" ON "notifications" ("project_id", "created_at");
