-- Live Search Console connections and removal of the Riverbend pie-query fixture.
-- Safe to run once on Neon. Refresh tokens in gsc_connections are AES-256-GCM ciphertext, never plaintext.
ALTER TABLE "gsc_query_snapshots" ADD COLUMN "source" text DEFAULT 'manual' NOT NULL;--> statement-breakpoint
CREATE TABLE "gsc_connections" (
	"project_id" uuid PRIMARY KEY NOT NULL,
	"refresh_token" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_sync_at" timestamp with time zone,
	"last_sync_status" text,
	"last_sync_error" text
);--> statement-breakpoint
ALTER TABLE "gsc_connections" ADD CONSTRAINT "gsc_connections_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
DELETE FROM "gsc_query_snapshots" AS g
USING "projects" AS p
WHERE g.project_id = p.id
  AND g.query IN (
    'apple pie near me',
    'pecan pie',
    'order pumpkin pie',
    'pie shop',
    'bakery',
    'best pie',
    'pie crust recipe'
  )
  AND (
    p.primary_domain IN ('riverbendcattlecompany.com', 'riverbend.example')
    OR p.id = '6feaada2-12b8-4c55-93fb-544add06a7b2'
    OR p.gsc_property IN (
      'sc-domain:riverbend.example',
      'sc-domain:riverbendcattlecompany.com',
      'https://www.riverbendcattlecompany.com/',
      'https://www.riverbendcattlecompany.com'
    )
  )
  AND (
    g.period = '2026-10'
    OR p.id = '6feaada2-12b8-4c55-93fb-544add06a7b2'
  );
