import type { Stores } from "@/lib/store/types";
import { catalogPhrasesFromUrls } from "@/lib/projects/niche";

/** Product and collection names from the URLs already stored on the latest completed crawl. */
export async function loadCatalogPhrases(stores: Stores, projectId: string): Promise<string[]> {
  const run = await stores.audits.latestCompleted(projectId);
  if (!run?.fetchedUrls || run.fetchedUrls.length === 0) return [];
  return catalogPhrasesFromUrls(run.fetchedUrls);
}
