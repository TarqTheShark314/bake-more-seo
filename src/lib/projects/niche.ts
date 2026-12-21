export type ProjectNiche = {
  seedKeywords: readonly string[];
  businessSummary: string | null;
  /** Product and collection names from a stored crawl or sitemap. */
  catalogPhrases?: readonly string[];
};

const STOPWORDS = new Set([
  "a",
  "an",
  "the",
  "and",
  "or",
  "of",
  "for",
  "to",
  "in",
  "on",
  "at",
  "by",
  "with",
  "from",
  "as",
  "is",
  "are",
  "was",
  "were",
  "be",
  "been",
  "being",
  "it",
  "its",
  "this",
  "that",
  "these",
  "those",
  "not",
  "no",
  "do",
  "does",
  "did",
  "into",
  "than",
  "then",
  "so",
  "if",
  "but",
  "about",
  "over",
  "under",
  "per",
  "via",
  "vs",
  "we",
  "you",
  "they",
  "our",
  "your",
  "their",
  "what",
  "which",
  "who",
  "how",
  "when",
  "where",
  "can",
  "will",
  "just",
  "them",
  "his",
  "her",
  "she",
  "he",
  "me",
  "my",
  "also",
  "too",
  "very",
]);

export function normalizeSeedList(seeds: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const seed of seeds) {
    const cleaned = seed.trim().replace(/\s+/g, " ");
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(cleaned);
  }
  return out;
}

export function textTokens(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((token) => token.length >= 2 && !STOPWORDS.has(token));
}

export function nicheTokenSet(niche: ProjectNiche): Set<string> {
  const tokens = new Set<string>();
  for (const seed of normalizeSeedList(niche.seedKeywords)) {
    for (const token of textTokens(seed)) tokens.add(token);
  }
  if (niche.businessSummary) {
    for (const token of textTokens(niche.businessSummary)) tokens.add(token);
  }
  return tokens;
}

export function hasNicheContext(niche: ProjectNiche): boolean {
  return nicheTokenSet(niche).size > 0;
}

/** Path words that show up on any storefront. Food words stay distinctive unless this project already uses them. */
const STRUCTURAL_CATALOG_TOKENS = new Set([
  "shop",
  "store",
  "online",
  "best",
  "local",
  "near",
  "buy",
  "sale",
  "free",
  "home",
  "page",
  "product",
  "products",
  "collection",
  "collections",
  "all",
  "new",
]);

const RECIPE_MARKERS = new Set([
  "recipe",
  "recipes",
  "ingredient",
  "ingredients",
  "stroganoff",
  "casserole",
  "meatloaf",
  "goulash",
  "bourguignon",
  "wellington",
  "bolognese",
  "lasagna",
  "chili",
  "chilli",
  "stew",
  "soup",
  "meatball",
  "meatballs",
  "taco",
  "tacos",
  "burger",
  "burgers",
  "marinade",
  "cook",
  "cooking",
  "cooked",
]);

export function catalogPhrasesFromUrls(urls: readonly string[], titles: readonly (string | null | undefined)[] = []): string[] {
  const phrases: string[] = [];
  const seen = new Set<string>();
  const push = (value: string) => {
    const cleaned = value.trim().replace(/\s+/g, " ");
    const key = cleaned.toLowerCase();
    if (cleaned.length < 2 || seen.has(key)) return;
    seen.add(key);
    phrases.push(cleaned);
  };
  for (const url of urls) {
    const phrase = phraseFromCatalogUrl(url);
    if (phrase) push(phrase);
  }
  for (const title of titles) {
    if (!title) continue;
    const head = title.split(/[|–—-]/)[0]?.trim() ?? "";
    if (head) push(head);
  }
  return phrases;
}

export function isCatalogUrl(url: string): boolean {
  return phraseFromCatalogUrl(url) !== null;
}

function phraseFromCatalogUrl(url: string): string | null {
  let path = url;
  try {
    path = new URL(url).pathname;
  } catch {
    if (!url.startsWith("/")) return null;
  }
  const match = path.match(/\/(?:products?|collections?|product-category|product_cat|shop)\/([^/?#]+)/i);
  const slug = match?.[1];
  if (!slug) return null;
  const phrase = decodeURIComponent(slug).replace(/\.[a-z0-9]+$/i, "").replace(/[-_+]+/g, " ").trim();
  return phrase.length >= 2 ? phrase : null;
}

export function isRecipeQuery(text: string): boolean {
  if (/how to (cook|make|bake|grill|roast|prepare)\b/i.test(text)) return true;
  return textTokens(text).some((token) => RECIPE_MARKERS.has(token));
}

function distinctiveTokens(text: string, nicheTokens: ReadonlySet<string>): string[] {
  return textTokens(text).filter((token) => token.length >= 4 && !STRUCTURAL_CATALOG_TOKENS.has(token) && !nicheTokens.has(token));
}

function sharesCatalogPhrase(text: string, phrases: readonly string[], nicheTokens: ReadonlySet<string>): boolean {
  const tokens = new Set(distinctiveTokens(text, nicheTokens));
  if (tokens.size === 0) return false;
  return phrases.some((phrase) => distinctiveTokens(phrase, nicheTokens).some((token) => tokens.has(token)));
}

function projectTalksAboutRecipes(niche: ProjectNiche): boolean {
  return isRecipeQuery([...niche.seedKeywords, niche.businessSummary ?? ""].join(" "));
}

/** Empty niche cannot be judged, so every row stays on-niche. Recipe queries stay off only when this project does not sell that kind of food. */
export function textOverlapsNiche(text: string, niche: ProjectNiche): boolean {
  const catalog = niche.catalogPhrases ?? [];
  const tokens = nicheTokenSet(niche);
  if (tokens.size === 0 && catalog.length === 0) return true;
  if (!projectTalksAboutRecipes(niche) && isRecipeQuery(text)) {
    return sharesCatalogPhrase(text, catalog.filter((phrase) => isRecipeQuery(phrase)), tokens);
  }
  if (sharesCatalogPhrase(text, catalog, tokens)) return true;
  if (tokens.size === 0) return false;
  return textTokens(text).some((token) => tokens.has(token));
}

export function flagOffNiche<T extends { keyword: string }>(rows: T[], niche: ProjectNiche): Array<T & { offNiche: boolean }> {
  return rows.map((row) => ({ ...row, offNiche: !textOverlapsNiche(row.keyword, niche) }));
}

export const SEED_KEYWORD_MODIFIERS = ["reviews", "pricing", "services", "cost", "guide", "software", "alternative", "blog", "login"] as const;

/** Seeds first, then the same modifiers on each seed, until `limit` unique phrases. */
export function expandSeedKeywords(seeds: readonly string[], limit: number): string[] {
  const base = normalizeSeedList(seeds).slice(0, 5);
  const out: string[] = [];
  const push = (phrase: string) => {
    const cleaned = phrase.trim().replace(/\s+/g, " ");
    if (!cleaned) return;
    if (out.some((item) => item.toLowerCase() === cleaned.toLowerCase())) return;
    out.push(cleaned);
  };
  for (const seed of base) push(seed);
  for (const modifier of SEED_KEYWORD_MODIFIERS) {
    for (const seed of base) {
      if (out.length >= limit) return out;
      push(`${seed} ${modifier}`);
    }
  }
  return out.slice(0, limit);
}

const PLURALS = { idea: "ideas", keyword: "keywords", prompt: "prompts" } as const;

export function offNicheLabel(count: number, noun: keyof typeof PLURALS): string {
  const word = count === 1 ? noun : PLURALS[noun];
  const verb = count === 1 ? "looks" : "look";
  return `${count} ${word} ${verb} off-niche`;
}

export function projectNiche(project: {
  seedKeywords?: readonly string[] | null;
  businessSummary?: string | null;
  catalogPhrases?: readonly string[] | null;
}): ProjectNiche {
  return {
    seedKeywords: project.seedKeywords ?? [],
    businessSummary: project.businessSummary ?? null,
    catalogPhrases: project.catalogPhrases ?? [],
  };
}
