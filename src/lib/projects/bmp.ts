import type { ProjectNiche } from "@/lib/projects/niche";

export const BMP_NAME = "Bake More Pies";
export const BMP_DOMAIN = "bakemorepies.com";
export const BMP_SEED_KEYWORDS = ["seo agency", "answer engine optimization", "local seo", "content marketing", "aeo"] as const;
export const BMP_BUSINESS_SUMMARY =
  "Marketing agency selling search engine optimization, local SEO, content marketing, and answer engine optimization for client websites.";

export const BMP_NICHE: ProjectNiche = {
  seedKeywords: BMP_SEED_KEYWORDS,
  businessSummary: BMP_BUSINESS_SUMMARY,
};
