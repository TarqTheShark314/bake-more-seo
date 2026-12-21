ALTER TABLE "rank_results" ADD COLUMN "serp_top" jsonb DEFAULT '[]'::jsonb NOT NULL;
