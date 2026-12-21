CREATE TABLE "local_profiles" (
  "project_id" uuid PRIMARY KEY NOT NULL REFERENCES "projects"("id") ON DELETE cascade,
  "kind" text DEFAULT 'dealership' NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "local_locations" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "project_id" uuid NOT NULL REFERENCES "projects"("id") ON DELETE cascade,
  "label" text NOT NULL,
  "business_name" text NOT NULL,
  "keyword" text NOT NULL,
  "address" text NOT NULL,
  "phone" text NOT NULL,
  "latitude" numeric(9, 6) NOT NULL,
  "longitude" numeric(9, 6) NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE INDEX "local_locations_project" ON "local_locations" ("project_id");
