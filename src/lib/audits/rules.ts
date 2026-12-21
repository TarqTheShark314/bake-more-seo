import type { FetchedText } from "@/lib/audits/crawl";
import { aiCrawlerReport } from "@/lib/audits/ai-crawlers";
import { parseHit } from "@/lib/audits/parse";
import { parseRobots } from "@/lib/audits/robots";
import { titleLength } from "@/lib/audits/title";
import type { AuditFinding, CrawlHit, ParsedPage } from "@/lib/audits/types";
import { canonicalizeUrl, documentKey, isQueryVariantOf, sameSite, snippet } from "@/lib/audits/url";
import { brandToken, containsWholeWord, mentionsBrand } from "@/lib/aeo/text";
import { AUDIT_USER_AGENT } from "@/lib/audits/constants";

export type BlockedUrl = { url: string; fromSitemap: boolean };

export type PreparedHit = { hit: CrawlHit; parsed: ParsedPage | null };

export function evaluateAudit(input: {
  domain: string;
  pages: CrawlHit[];
  blocked: BlockedUrl[];
  sitemapFound: boolean;
  robots: FetchedText;
  llmsTxt: FetchedText;
  /**
   * Parsed pages from an earlier pass. When set, these are scored instead of
   * calling parseHit on `pages` (whose bodies may already have been discarded).
   */
  prepared?: PreparedHit[];
  /** External URLs already probed and found broken. Absent means the probe was skipped. */
  brokenExternalUrls?: Set<string>;
  /**
   * The crawl stopped early, hit the page cap with URLs still queued, or was saved as partial.
   * An orphan flag from that crawl is not evidence the page has no inlinks.
   */
  crawlPartial?: boolean;
}): AuditFinding[] {
  const findings: AuditFinding[] = [];
  const statusByUrl = new Map<string, number>();
  /** Pages the site would not serve. Their links are unknown, so inlink counts are too. */
  let unreadPages = 0;
  const content: ParsedPage[] = [];
  const seenContent = new Set<string>();
  const parsedByRequested = new Map<string, ParsedPage>();
  const prepared = input.prepared ?? input.pages.map((hit) => ({ hit, parsed: null as ParsedPage | null }));

  for (const item of prepared) {
    const hit = item.hit;
    if (hit.offHost) {
      findings.push(
        finding(
          hit.requestedUrl,
          "technical",
          "high",
          "redirect_off_host",
          "Redirect leaves the project domain.",
          `Redirect target ${hit.finalUrl} was not fetched.`,
        ),
      );
      continue;
    }
    if (hit.fetchFailed) {
      findings.push(
        finding(
          hit.requestedUrl,
          "technical",
          "high",
          "fetch_failed",
          "The crawler could not fetch this URL.",
          hit.error ?? "Request failed.",
        ),
      );
      continue;
    }
    if (isRateLimited(hit)) {
      unreadPages += 1;
      findings.push(
        finding(
          hit.requestedUrl,
          "technical",
          "low",
          "fetch_rate_limited",
          "The site rate-limited the crawler, so this page was not checked.",
          `HTTP ${hit.status} after retries.`,
        ),
      );
      continue;
    }
    rememberStatus(statusByUrl, hit.requestedUrl, hit.status);
    rememberStatus(statusByUrl, hit.finalUrl, hit.status);
    if (hit.redirectChain.length >= 2) {
      findings.push(
        finding(
          hit.requestedUrl,
          "technical",
          "high",
          "redirect_chain",
          "Redirect chain is longer than one hop.",
          formatRedirect(hit),
        ),
      );
    } else if (hit.redirectChain.length === 1) {
      const status = hit.redirectStatuses[0] ?? 0;
      const temporary = status === 302 || status === 303 || status === 307;
      findings.push(
        finding(
          hit.requestedUrl,
          "technical",
          "medium",
          temporary ? "redirect_temporary" : "redirect_permanent",
          temporary ? "Page temporarily redirects before it responds." : "Page permanently redirects before it responds.",
          formatRedirect(hit),
        ),
      );
    }
    if (hit.jsRenderFailed) {
      findings.push(
        finding(
          hit.finalUrl,
          "technical",
          "medium",
          "js_render_required",
          "Page looks like a JavaScript shell and was not rendered.",
          hit.renderReason || "AUDIT_RENDER is off, so this JavaScript shell was not rendered. HTTP HTML had almost no visible text.",
        ),
      );
      continue;
    }
    if (hit.status >= 400) {
      findings.push(
        finding(
          hit.finalUrl,
          "technical",
          "high",
          "http_status",
          `Page returned HTTP ${hit.status}.`,
          hit.fromSitemap ? `HTTP ${hit.status}. URL is listed in the sitemap.` : `HTTP ${hit.status}.`,
        ),
      );
      continue;
    }
    if (hit.status < 200 || hit.status >= 300) continue;
    const page = item.parsed ?? parseHit(hit, input.domain);
    parsedByRequested.set(hit.requestedUrl, page);
    const canonicalKey = sameSiteCanonical(page, input.domain);
    const key = canonicalKey ? documentKey(canonicalKey) ?? canonicalKey : documentKey(page.finalUrl) ?? page.finalUrl;
    const existing = content.findIndex((candidate) => {
      const candidateCanonical = sameSiteCanonical(candidate, input.domain);
      const candidateKey = candidateCanonical ? documentKey(candidateCanonical) ?? candidateCanonical : documentKey(candidate.finalUrl) ?? candidate.finalUrl;
      return candidateKey === key;
    });
    if (existing >= 0) {
      const current = content[existing]!;
      const target = canonicalKey ?? canonicalizeUrl(page.finalUrl) ?? page.finalUrl;
      const self = canonicalizeUrl(page.finalUrl) ?? page.finalUrl;
      const currentSelf = canonicalizeUrl(current.finalUrl) ?? current.finalUrl;
      if (self === target && currentSelf !== target) content[existing] = page;
      continue;
    }
    seenContent.add(key);
    content.push(page);
  }

  for (const page of content) {
    if (!page.https) {
      findings.push(
        finding(page.finalUrl, "technical", "high", "not_https", "Page is not served over HTTPS.", page.finalUrl),
      );
      continue;
    }
    if (!page.html) continue;
    if (page.noindex) {
      findings.push(
        finding(
          page.finalUrl,
          "technical",
          isHome(page.finalUrl, input.domain) ? "high" : "medium",
          "meta_noindex",
          "Page asks search engines not to index it.",
          "robots noindex",
        ),
      );
      continue;
    }
    findings.push(...pageFindings(page, input.domain));
  }

  if (content.length === 0 && prepared.length > 0) {
    // Nothing was readable (bot protection, outage). Site-wide "missing" checks would all be false alarms.
    const statuses = [...new Set(prepared.map((item) => item.hit.status).filter((status) => typeof status === "number" && status >= 400))];
    findings.push(
      finding(
        `https://${input.domain}/`,
        "technical",
        "high",
        "crawl_blocked",
        "The site did not let the crawler read any page.",
        statuses.length > 0
          ? `Every page returned HTTP ${statuses.join(", ")}. Allow our crawler in the firewall or bot protection (skip rule on the x-bmp-audit header, or the ${AUDIT_USER_AGENT} user agent), then run the audit again.`
          : "No page could be read. Check that the site is up, then run the audit again.",
      ),
    );
    findings.push(...aiCrawlerFindings(input.domain, input.robots, input.pages));
    return findings;
  }

  findings.push(...duplicateTitles(content, input.domain));
  findings.push(...duplicateMetaDescriptions(content, input.domain));
  findings.push(...brokenLinks(content, statusByUrl));
  findings.push(...brokenExternalLinks(content, input.domain, input.brokenExternalUrls ?? new Set()));
  findings.push(...orphansAndDeadEnds(content, input.domain, input.crawlPartial === true, unreadPages > 0));
  if (unreadPages === 0) findings.push(...crawlDepthFindings(content, input.domain));
  findings.push(...missingHsts(content, input.domain));
  findings.push(...sitemapIncorrect(prepared.map((item) => item.hit), parsedByRequested, input.domain));

  for (const blocked of input.blocked) {
    findings.push(
      finding(
        blocked.url,
        "technical",
        blocked.fromSitemap ? "medium" : "low",
        "robots_disallowed",
        "Linked URL is disallowed by robots.txt.",
        blocked.fromSitemap ? "Listed in the sitemap and disallowed for SEOPlatformAudit." : "Disallowed for SEOPlatformAudit.",
      ),
    );
  }

  if (!input.sitemapFound) {
    findings.push(
      finding(
        `https://${input.domain}/`,
        "technical",
        "medium",
        "missing_sitemap",
        "No sitemap was found.",
        "Checked robots.txt Sitemap directives and /sitemap.xml.",
      ),
    );
  }

  findings.push(...aeoReadiness(content, input.domain, input.robots, input.llmsTxt));
  findings.push(...aiSearchPageChecks(content, input.domain));
  findings.push(...aiCrawlerFindings(input.domain, input.robots, input.pages));

  return findings;
}

const AI_BOTS = ["GPTBot", "OAI-SearchBot", "PerplexityBot", "Google-Extended", "ClaudeBot"] as const;
const ORG_TYPES = ["Organization", "Corporation", "OnlineStore"];
const LOCAL_TYPES = ["LocalBusiness", "Bakery", "FoodEstablishment", "Store", "Restaurant"];
const NAME_TYPES = new Set([...ORG_TYPES, ...LOCAL_TYPES].map((type) => type.toLowerCase()));

function aiSearchPageChecks(pages: ParsedPage[], domain: string): AuditFinding[] {
  const found: AuditFinding[] = [];
  for (const page of pages) {
    if (!indexable(page, domain)) continue;
    if (page.wordCount < 300) {
      found.push(
        finding(
          page.finalUrl,
          "aeo",
          "low",
          "ai_page_short",
          "Page has under 300 words, which is short for an AI-search answer.",
          `${page.wordCount} words of main content.`,
        ),
      );
    }
    if (page.lastModified !== undefined && !page.lastModified) {
      found.push(
        finding(
          page.finalUrl,
          "aeo",
          "low",
          "ai_last_modified_missing",
          "Page response has no Last-Modified date.",
          "The Last-Modified header was absent. The date was not assumed.",
        ),
      );
    }
    if (page.hasMain === false && page.hasArticle === false) {
      found.push(
        finding(
          page.finalUrl,
          "aeo",
          "low",
          "ai_semantic_html",
          "Page has no main or article element.",
          "AI search checks look for a main or article landmark.",
        ),
      );
    }
    if (page.genericAnchors && page.genericAnchors.length > 0) {
      found.push(
        finding(
          page.finalUrl,
          "aeo",
          "low",
          "ai_generic_anchor",
          "Page uses generic anchor text.",
          page.genericAnchors.join(", "),
        ),
      );
    }
  }
  return found;
}

function aiCrawlerFindings(domain: string, robots: FetchedText, pages: CrawlHit[]): AuditFinding[] {
  const urls = pages.filter((page) => !page.offHost && !page.fetchFailed).map((page) => page.finalUrl);
  const report = aiCrawlerReport(robots, urls);
  const url = `https://${domain}/robots.txt`;
  if (report.state === "unknown") {
    return [finding(url, "aeo", "medium", "ai_crawler_blocked", "AI crawler block counts are unknown.", report.reason)];
  }
  const blocked = report.crawlers.filter((row) => (row.blocked ?? 0) > 0);
  // Nothing blocked is a pass, not an issue.
  if (blocked.length === 0) return [];
  const evidence = blocked.map((row) => `${row.crawler} ${row.blocked}`).join(", ");
  return [
    finding(
      url,
      "aeo",
      "medium",
      "ai_crawler_blocked",
      "At least one AI crawler is blocked from crawled URLs.",
      evidence,
    ),
  ];
}

function aeoReadiness(pages: ParsedPage[], domain: string, robots: FetchedText, llmsTxt: FetchedText): AuditFinding[] {
  const found: AuditFinding[] = [];
  const indexablePages = pages.filter((page) => indexable(page, domain));
  const home = homepageUrl(pages, domain);
  const hasType = (types: string[]) => indexablePages.some((page) => types.some((type) => hasSchemaType(page, type)));

  if (!hasType(ORG_TYPES)) {
    found.push(
      finding(
        home,
        "aeo",
        "high",
        "schema_org",
        "No indexable page has Organization, Corporation, or OnlineStore schema.",
        "LocalBusiness does not satisfy this check.",
      ),
    );
  }
  if (!hasType(["FAQPage"])) {
    found.push(finding(home, "aeo", "medium", "schema_faq", "No indexable page has FAQPage schema.", "No FAQPage JSON-LD on an indexable page."));
  }
  if (!hasType(["Product", "ProductGroup"])) {
    found.push(
      finding(home, "aeo", "low", "schema_product", "No indexable page has Product or ProductGroup schema.", "No Product JSON-LD on an indexable page."),
    );
  }
  if (!hasType(LOCAL_TYPES)) {
    found.push(
      finding(
        home,
        "aeo",
        "medium",
        "schema_localbusiness",
        "No indexable page has LocalBusiness, Bakery, FoodEstablishment, Store, or Restaurant schema.",
        "No local-business JSON-LD on an indexable page.",
      ),
    );
  }

  found.push(...robotsAiBots(domain, robots));
  found.push(...llmsTxtIssue(domain, llmsTxt));

  for (const page of indexablePages) {
    if (page.wordCount < 150 || (page.h2.length > 0 && page.leadWords <= 40)) continue;
    found.push(
      finding(
        page.finalUrl,
        "aeo",
        "medium",
        "answer_first_heading",
        "Page does not lead with a short answer heading.",
        `${page.leadWords} words in the first paragraph and ${page.h2.length} H2 headings.`,
      ),
    );
  }

  const names = distinctNames(indexablePages);
  const token = brandToken(domain);
  const brandMissing = names.length > 0 && names.every((name) => !mentionsBrand(name, domain));
  if (names.length >= 2 || brandMissing) {
    found.push(
      finding(home, "aeo", "medium", "entity_inconsistency", "Organization names do not match the brand.", names.join(" | ")),
    );
  }
  return found;
}

function robotsAiBots(domain: string, robots: FetchedText): AuditFinding[] {
  const url = `https://${domain}/robots.txt`;
  if (robots.fetchFailed) return [];
  if (robots.status !== null && robots.status >= 400) return [];
  const blocked = AI_BOTS.filter((token) => !parseRobots(robots.body ?? "", token).isAllowed(`https://${domain}/`));
  if (blocked.length === 0) return [];
  return [
    finding(
      url,
      "aeo",
      "high",
      "robots_ai_bots",
      "An AI crawler is disallowed for the homepage.",
      blocked.map((token) => `${token} is disallowed for /`).join(" "),
    ),
  ];
}

function llmsTxtIssue(domain: string, llmsTxt: FetchedText): AuditFinding[] {
  const url = `https://${domain}/llms.txt`;
  const message = "llms.txt is missing or empty.";
  if (llmsTxt.fetchFailed) {
    return [finding(url, "aeo", "medium", "llms_txt_missing", message, "llms.txt could not be fetched.")];
  }
  if (llmsTxt.status !== 200) {
    return [finding(url, "aeo", "medium", "llms_txt_missing", message, `HTTP ${llmsTxt.status}.`)];
  }
  if (!(llmsTxt.body ?? "").trim()) {
    return [finding(url, "aeo", "medium", "llms_txt_missing", message, "llms.txt body is empty.")];
  }
  return [];
}

function homepageUrl(pages: ParsedPage[], domain: string): string {
  const home = pages.find((page) => {
    try {
      return new URL(page.finalUrl).pathname === "/";
    } catch {
      return false;
    }
  });
  return home?.finalUrl ?? `https://${domain}/`;
}

function distinctNames(pages: ParsedPage[]): string[] {
  const names: string[] = [];
  for (const page of pages) {
    for (const block of page.jsonLd) {
      if (block.error) continue;
      collectNames(block.parsed, names);
    }
  }
  return names;
}

function collectNames(value: unknown, names: string[]) {
  if (Array.isArray(value)) {
    for (const item of value) collectNames(item, names);
    return;
  }
  if (!value || typeof value !== "object") return;
  const record = value as Record<string, unknown>;
  if (Array.isArray(record["@graph"])) collectNames(record["@graph"], names);
  const declared = record["@type"];
  const types = (Array.isArray(declared) ? declared : declared ? [declared] : []).map((item) => String(item).toLowerCase());
  if (types.some((type) => NAME_TYPES.has(type))) {
    const name = typeof record.name === "string" ? record.name.trim().replace(/\s+/g, " ").toLowerCase() : "";
    if (name && !names.includes(name)) names.push(name);
  }
}

function pageFindings(page: ParsedPage, domain: string): AuditFinding[] {
  const found: AuditFinding[] = [];
  const home = isHome(page.finalUrl, domain);
  if (!page.canonical) {
    found.push(finding(page.finalUrl, "technical", "medium", "missing_canonical", "Indexable page has no canonical.", "No rel=canonical."));
  } else {
    const resolved = canonicalizeUrl(page.canonical, page.finalUrl);
    const finalKey = canonicalizeUrl(page.finalUrl);
    if (!resolved || !sameSite(resolved, domain)) {
      found.push(
        finding(
          page.finalUrl,
          "technical",
          "high",
          "canonical_mismatch",
          "Canonical points at a different host.",
          `Canonical is ${page.canonical}.`,
        ),
      );
    } else if (resolved !== finalKey && !(finalKey && isQueryVariantOf(finalKey, resolved))) {
      found.push(
        finding(
          page.finalUrl,
          "technical",
          "medium",
          "canonical_mismatch",
          "Canonical points at a different URL on this host.",
          `Canonical is ${resolved}.`,
        ),
      );
    }
  }

  // Semrush parity: too short is ≤10. Too long is >70 (medium). 61–70 stays a low "may truncate" band.
  if (!page.title) {
    found.push(finding(page.finalUrl, "on_page", "high", "missing_title", "Page has no title.", "The title element is empty."));
  } else if (titleLength(page.title) <= 10) {
    found.push(finding(page.finalUrl, "on_page", "low", "title_too_short", "Title is 10 characters or shorter.", page.title));
  } else if (titleLength(page.title) > 70) {
    found.push(
      finding(page.finalUrl, "on_page", "medium", "title_too_long", "Title is longer than 70 characters.", `${titleLength(page.title)} characters.`),
    );
  } else if (titleLength(page.title) > 60) {
    found.push(
      finding(
        page.finalUrl,
        "on_page",
        "low",
        "title_too_long",
        "Title is 61–70 characters and may truncate in search results.",
        `${titleLength(page.title)} characters.`,
      ),
    );
  }

  if (!page.metaDescription) {
    found.push(
      finding(page.finalUrl, "on_page", "medium", "missing_meta_description", "Page has no meta description.", "No meta name=description."),
    );
  } else if (page.metaDescription.length > 165) {
    found.push(
      finding(
        page.finalUrl,
        "on_page",
        "low",
        "meta_description_length",
        "Meta description is longer than 165 characters.",
        `${page.metaDescription.length} characters.`,
      ),
    );
  }

  if (page.h1.length === 0) {
    found.push(finding(page.finalUrl, "on_page", "high", "missing_h1", "Page has no H1.", "No H1 element with text."));
  } else if (page.h1.length > 1) {
    found.push(finding(page.finalUrl, "on_page", "low", "multiple_h1", "Page has more than one H1.", page.h1.join(" | ")));
  }

  if (page.wordCount < 100) {
    found.push(
      finding(page.finalUrl, "on_page", "medium", "thin_content", "Page has under 100 words of main content.", `${page.wordCount} words.`),
    );
  }
  if (page.wordCount < 200) {
    found.push(
      finding(page.finalUrl, "on_page", "low", "low_word_count", "Page has under 200 words of main content.", `${page.wordCount} words.`),
    );
  }
  if (page.html && page.htmlCharacters > 0 && page.textCharacters / page.htmlCharacters < 0.1) {
    const percent = Math.round((page.textCharacters / page.htmlCharacters) * 1000) / 10;
    found.push(
      finding(
        page.finalUrl,
        "on_page",
        "low",
        "low_text_ratio",
        "Text to HTML ratio is under 10%.",
        `${percent}% (${page.textCharacters} text characters / ${page.htmlCharacters} HTML characters).`,
      ),
    );
  }
  if (page.https && page.httpLinks.length > 0) {
    const targets = [...new Set(page.httpLinks)].slice(0, 5);
    found.push(
      finding(page.finalUrl, "technical", "medium", "http_link", "Page links to an HTTP URL.", targets.join(" ")),
    );
  }

  if (page.imagesMissingAlt > 0) {
    found.push(
      finding(
        page.finalUrl,
        "on_page",
        page.imagesMissingAlt >= 3 ? "medium" : "low",
        "image_missing_alt",
        "Images are missing alt text.",
        `${page.imagesMissingAlt} image${page.imagesMissingAlt === 1 ? "" : "s"} without an alt attribute.`,
      ),
    );
  }

  const invalid = page.jsonLd.filter((block) => block.error || !nodesHaveType(block.parsed));
  if (page.jsonLd.length === 0 && page.wordCount >= 100) {
    found.push(
      finding(
        page.finalUrl,
        "aeo",
        home ? "medium" : "low",
        "missing_jsonld",
        "Indexable page has no JSON-LD.",
        "No application/ld+json script.",
      ),
    );
  } else if (invalid.length > 0) {
    const evidence = invalid
      .map((block) => block.error ?? "JSON-LD object is missing @type.")
      .join(" ");
    found.push(finding(page.finalUrl, "aeo", "high", "invalid_jsonld", "JSON-LD is missing or invalid.", evidence));
  }

  if (recipeSignal(page)) {
    if (!hasSchemaType(page, "Recipe")) {
      found.push(
        finding(
          page.finalUrl,
          "aeo",
          "medium",
          "recipe_without_schema",
          "Page looks like a recipe but has no Recipe schema.",
          "Recipe content without Recipe JSON-LD.",
        ),
      );
    }
  } else if (faqSignal(page) && !hasSchemaType(page, "FAQPage")) {
    found.push(
      finding(
        page.finalUrl,
        "aeo",
        "medium",
        "faq_without_schema",
        "Page looks like an FAQ but has no FAQPage schema.",
        "Question headings without FAQPage JSON-LD.",
      ),
    );
  }
  if (!recipeSignal(page) && howToSignal(page) && !hasSchemaType(page, "HowTo")) {
    found.push(
      finding(
        page.finalUrl,
        "aeo",
        "medium",
        "howto_without_schema",
        "Page looks like a how-to but has no HowTo schema.",
        "How-to heading or steps without HowTo JSON-LD.",
      ),
    );
  }
  if (page.wordCount >= 150 && page.h2.length === 0 && page.leadWords >= 60) {
    found.push(
      finding(
        page.finalUrl,
        "aeo",
        "medium",
        "unclear_answer_block",
        "Long page has no H2 and opens with a long paragraph.",
        `${page.leadWords} words in the first paragraph and no H2.`,
      ),
    );
  }

  const parameters = urlParameterCount(page.finalUrl);
  if (parameters > 4) {
    found.push(
      finding(
        page.finalUrl,
        "technical",
        "low",
        "too_many_url_parameters",
        "URL has more than four parameters.",
        `${parameters} parameters.`,
      ),
    );
  }
  if (page.finalUrl.length > 200) {
    found.push(
      finding(
        page.finalUrl,
        "technical",
        "low",
        "url_too_long",
        "URL is longer than 200 characters.",
        `${page.finalUrl.length} characters.`,
      ),
    );
  }
  const schemaProblems = schemaMarkupProblems(page);
  if (schemaProblems.length > 0) {
    found.push(
      finding(
        page.finalUrl,
        "technical",
        "medium",
        "schema_markup_error",
        "Structured data has a markup error.",
        schemaProblems.slice(0, 4).join(" "),
      ),
    );
  }

  return found;
}

function duplicateTitles(pages: ParsedPage[], domain: string): AuditFinding[] {
  return duplicateField(pages, domain, (page) => page.title, "duplicate_title", "Title is duplicated on another indexable page.", "Same title as");
}

function duplicateMetaDescriptions(pages: ParsedPage[], domain: string): AuditFinding[] {
  return duplicateField(
    pages,
    domain,
    (page) => page.metaDescription,
    "duplicate_meta_description",
    "Meta description is duplicated on another indexable page.",
    "Same meta description as",
  );
}

/**
 * One representative per canonical target. Parameter URLs that point at a clean
 * path collapse into that target so they are not duplicates of it.
 * Paginated archives (`/page/N/`, `?page=2`, rel=prev) are left out.
 */
function duplicateField(
  pages: ParsedPage[],
  domain: string,
  valueOf: (page: ParsedPage) => string | null,
  code: string,
  message: string,
  evidencePrefix: string,
): AuditFinding[] {
  const representatives = new Map<string, ParsedPage>();
  for (const page of pages) {
    const value = valueOf(page);
    if (!indexable(page, domain) || !value || isPaginatedArchive(page)) continue;
    const self = canonicalizeUrl(page.finalUrl) ?? page.finalUrl;
    const target = sameSiteCanonical(page, domain) ?? self;
    const current = representatives.get(target);
    if (!current) {
      representatives.set(target, page);
      continue;
    }
    const currentSelf = canonicalizeUrl(current.finalUrl) ?? current.finalUrl;
    if (self === target && currentSelf !== target) representatives.set(target, page);
  }
  const groups = new Map<string, ParsedPage[]>();
  for (const page of representatives.values()) {
    const value = valueOf(page);
    if (!value) continue;
    const key = value.toLowerCase();
    groups.set(key, [...(groups.get(key) ?? []), page]);
  }
  const found: AuditFinding[] = [];
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    for (const page of group) {
      const others = group
        .filter((other) => other.finalUrl !== page.finalUrl)
        .map((other) => other.finalUrl)
        .sort();
      found.push(finding(page.finalUrl, "on_page", "medium", code, message, `${evidencePrefix} ${others.join(", ")}.`));
    }
  }
  return found;
}

function sameSiteCanonical(page: ParsedPage, domain: string): string | null {
  if (!page.canonical) return null;
  const resolved = canonicalizeUrl(page.canonical, page.finalUrl);
  if (!resolved || !sameSite(resolved, domain)) return null;
  return resolved;
}

function brokenLinks(pages: ParsedPage[], statusByUrl: Map<string, number>): AuditFinding[] {
  const found: AuditFinding[] = [];
  for (const page of pages) {
    if (page.status !== 200 || !page.html) continue;
    const reported = new Set<string>();
    for (const link of page.internalLinks) {
      const key = documentKey(link) ?? link;
      if (reported.has(key)) continue;
      const status = statusByUrl.get(key);
      if (status === undefined || status < 400 || status === 429 || status === 503) continue;
      reported.add(key);
      found.push(
        finding(page.finalUrl, "technical", "high", "broken_internal_link", "Page links to a URL that returns an error.", `${key} returned HTTP ${status}.`),
      );
      if (reported.size >= 8) break;
    }
  }
  return found;
}

function orphansAndDeadEnds(pages: ParsedPage[], domain: string, crawlPartial: boolean, linksIncomplete: boolean): AuditFinding[] {
  const suppressOrphans = crawlPartial || linksIncomplete;
  const inlinks = new Map<string, number>();
  for (const page of pages) {
    if (page.status !== 200 || !page.html) continue;
    const self = documentKey(page.finalUrl);
    for (const link of page.internalLinks) {
      const key = documentKey(link) ?? link;
      if (self && key === self) continue;
      inlinks.set(key, (inlinks.get(key) ?? 0) + 1);
    }
  }
  const found: AuditFinding[] = [];
  for (const page of pages) {
    if (!indexable(page, domain)) continue;
    const key = documentKey(page.finalUrl) ?? page.finalUrl;
    const inbound = inlinks.get(key) ?? 0;
    if (!isHome(page.finalUrl, domain) && inbound === 0 && !suppressOrphans) {
      const evidence = page.fromSitemap
        ? "Listed in the sitemap and zero inlinks from crawled HTML."
        : "Zero inlinks from crawled HTML.";
      found.push(
        finding(
          page.finalUrl,
          "on_page",
          "medium",
          "orphan_page",
          "Indexable page has zero inlinks in the crawled HTML. This is not a count of Semrush orphaned sitemap pages.",
          evidence,
        ),
      );
    } else if (!isHome(page.finalUrl, domain) && inbound === 1 && !linksIncomplete) {
      found.push(
        finding(
          page.finalUrl,
          "on_page",
          "low",
          "single_internal_link",
          "Page has only one internal link pointing at it.",
          "One inlink from crawled HTML.",
        ),
      );
    }
    if (page.internalLinks.length === 0) {
      found.push(
        finding(page.finalUrl, "on_page", "low", "dead_end_page", "Page has no internal links out.", "No same-site anchors."),
      );
    }
  }
  return found;
}

function indexable(page: ParsedPage, domain: string): boolean {
  return page.status === 200 && page.html && page.https && !page.noindex && sameSite(page.finalUrl, domain);
}

function isHome(url: string, domain: string): boolean {
  try {
    return sameSite(url, domain) && new URL(url).pathname === "/";
  } catch {
    return false;
  }
}

function recipeSignal(page: ParsedPage): boolean {
  if (hasSchemaType(page, "Recipe")) return true;
  const path = (() => {
    try {
      return new URL(page.finalUrl).pathname.toLowerCase();
    } catch {
      return "";
    }
  })();
  const headings = `${page.title ?? ""} ${page.h1.join(" ")} ${page.h2.join(" ")}`.toLowerCase();
  const mentionsRecipe = path.includes("/recipe") || /\brecipe\b/.test(headings);
  const hasIngredients = page.h2.some((heading) => /ingredient/i.test(heading));
  const hasMethod = page.h2.some((heading) => /instruction|direction|method/i.test(heading)) || page.orderedSteps >= 3;
  return mentionsRecipe && (hasIngredients || hasMethod);
}

function faqSignal(page: ParsedPage): boolean {
  let path = "";
  try {
    path = new URL(page.finalUrl).pathname.toLowerCase();
  } catch {
    path = "";
  }
  if (path.includes("faq")) return true;
  const questions = page.h2.filter((heading) => /\?$/.test(heading.trim()) || /^(what|when|how|why|where|who|can|do|does|is|are)\b/i.test(heading.trim()));
  return questions.length >= 2;
}

function howToSignal(page: ParsedPage): boolean {
  const heading = `${page.title ?? ""} ${page.h1.join(" ")}`;
  if (/\bhow to\b/i.test(heading)) return true;
  return page.orderedSteps >= 3 && page.h2.some((headingText) => /\bstep\b/i.test(headingText));
}

function hasSchemaType(page: ParsedPage, type: string): boolean {
  return page.jsonLd.some((block) => !block.error && containsType(block.parsed, type));
}

function containsType(value: unknown, type: string): boolean {
  if (Array.isArray(value)) return value.some((item) => containsType(item, type));
  if (!value || typeof value !== "object") return false;
  const record = value as Record<string, unknown>;
  const declared = record["@type"];
  const types = Array.isArray(declared) ? declared : declared ? [declared] : [];
  if (types.some((item) => String(item).toLowerCase() === type.toLowerCase())) return true;
  if (Array.isArray(record["@graph"])) return containsType(record["@graph"], type);
  return false;
}

function nodesHaveType(value: unknown): boolean {
  if (Array.isArray(value)) return value.length > 0 && value.every((item) => nodesHaveType(item));
  if (!value || typeof value !== "object") return false;
  const record = value as Record<string, unknown>;
  if (Array.isArray(record["@graph"])) return nodesHaveType(record["@graph"]);
  const declared = record["@type"];
  if (typeof declared === "string" && declared.trim()) return true;
  return Array.isArray(declared) && declared.length > 0;
}

function formatRedirect(hit: CrawlHit): string {
  const hops = hit.redirectChain.map((url, index) => {
    const status = hit.redirectStatuses[index];
    return status ? `HTTP ${status} ${url}` : url;
  });
  if (hit.finalUrl) hops.push(hit.finalUrl);
  return hops.join(" → ");
}

function crawlDepthFindings(pages: ParsedPage[], domain: string): AuditFinding[] {
  const depths = linkDepths(pages, domain);
  const found: AuditFinding[] = [];
  for (const page of pages) {
    if (!indexable(page, domain)) continue;
    const key = documentKey(page.finalUrl) ?? page.finalUrl;
    const depth = depths.get(key);
    if (depth === undefined || depth <= 3) continue;
    found.push(
      finding(page.finalUrl, "on_page", "low", "crawl_depth", "Page is more than 3 clicks from the homepage.", `Crawl depth ${depth}.`),
    );
  }
  return found;
}

function linkDepths(pages: ParsedPage[], domain: string): Map<string, number> {
  const byKey = new Map<string, ParsedPage>();
  for (const page of pages) {
    if (page.status !== 200 || !page.html) continue;
    byKey.set(documentKey(page.finalUrl) ?? page.finalUrl, page);
  }
  const homes = [...byKey.values()].filter((page) => isHome(page.finalUrl, domain));
  const home = homes.find((page) => {
    try {
      return new URL(page.finalUrl).search === "";
    } catch {
      return false;
    }
  }) ?? homes[0];
  const depths = new Map<string, number>();
  if (!home) return depths;
  const homeKey = documentKey(home.finalUrl) ?? home.finalUrl;
  const queue: Array<{ key: string; depth: number }> = [{ key: homeKey, depth: 0 }];
  depths.set(homeKey, 0);
  while (queue.length > 0) {
    const item = queue.shift();
    if (!item) break;
    const page = byKey.get(item.key);
    if (!page) continue;
    for (const link of page.internalLinks) {
      const key = documentKey(link) ?? link;
      if (depths.has(key) || !byKey.has(key)) continue;
      depths.set(key, item.depth + 1);
      queue.push({ key, depth: item.depth + 1 });
    }
  }
  return depths;
}

function missingHsts(pages: ParsedPage[], domain: string): AuditFinding[] {
  const hosts = new Map<string, { sample: string; present: boolean }>();
  for (const page of pages) {
    if (!page.https || page.status < 200 || page.status >= 300) continue;
    let host = "";
    try {
      host = new URL(page.finalUrl).host;
    } catch {
      continue;
    }
    const entry = hosts.get(host) ?? { sample: page.finalUrl, present: false };
    if (isHome(page.finalUrl, domain)) entry.sample = page.finalUrl;
    if (page.hsts) entry.present = true;
    hosts.set(host, entry);
  }
  const found: AuditFinding[] = [];
  for (const entry of hosts.values()) {
    if (entry.present) continue;
    found.push(
      finding(
        entry.sample,
        "technical",
        "low",
        "missing_hsts",
        "HTTPS responses do not send Strict-Transport-Security.",
        "No crawled HTTPS response on this host included a Strict-Transport-Security header.",
      ),
    );
  }
  return found;
}

function sitemapIncorrect(hits: CrawlHit[], parsedByRequested: Map<string, ParsedPage>, domain: string): AuditFinding[] {
  const found: AuditFinding[] = [];
  for (const hit of hits) {
    if (!hit.fromSitemap || hit.offHost || hit.fetchFailed || isRateLimited(hit)) continue;
    const reasons: string[] = [];
    if (hit.redirectChain.length > 0) {
      const codes = hit.redirectStatuses.length > 0 ? hit.redirectStatuses.join("/") : "3xx";
      reasons.push(`redirects (${codes}) to ${hit.finalUrl}`);
    }
    if (hit.status >= 300) reasons.push(`HTTP ${hit.status}`);
    const page = parsedByRequested.get(hit.requestedUrl);
    if (hit.status === 200 && page?.noindex) reasons.push("noindex");
    const canonicalReason = sitemapCanonicalReason(hit, page, domain);
    if (canonicalReason) reasons.push(canonicalReason);
    if (reasons.length === 0) continue;
    found.push(
      finding(
        hit.requestedUrl,
        "technical",
        "medium",
        "sitemap_incorrect",
        "Sitemap lists a URL that is not an indexable 200.",
        reasons.join("; "),
      ),
    );
  }
  return found;
}

/**
 * 429 and 503 are transient. After the retry budget they are fetch_rate_limited,
 * not http_status or broken_internal_link, so a rate-limit storm is not scored as
 * a broken-link outage. A 404 or 500 is still a broken page.
 */
function isRateLimited(hit: Pick<CrawlHit, "status" | "rateLimited">): boolean {
  return hit.rateLimited === true || hit.status === 429 || hit.status === 503;
}

function rememberStatus(map: Map<string, number>, url: string, status: number) {
  const key = documentKey(url);
  if (key && status > 0) map.set(key, status);
}

function urlParameterCount(raw: string): number {
  try {
    return new Set([...new URL(raw).searchParams.keys()]).size;
  } catch {
    return 0;
  }
}

/** Page 2+ of an archive. Page 1 stays in the duplicate comparison. */
function isPaginatedArchive(page: ParsedPage): boolean {
  try {
    const url = new URL(page.finalUrl);
    if (/\/page\/\d+\/?$/i.test(url.pathname)) return true;
    const pageParam = url.searchParams.get("page") ?? url.searchParams.get("paged");
    if (pageParam && /^[1-9]\d*$/.test(pageParam) && Number(pageParam) >= 2) return true;
  } catch {
    return Boolean(page.relPrev);
  }
  return Boolean(page.relPrev);
}

const SCHEMA_REQUIRED: Record<string, string[]> = {
  faqpage: ["mainEntity"],
  question: ["name", "acceptedAnswer"],
  howto: ["name", "step"],
  product: ["name"],
  offer: ["price", "priceCurrency"],
  aggregaterating: ["ratingValue"],
  breadcrumblist: ["itemListElement"],
  article: ["headline"],
  blogposting: ["headline"],
  newsarticle: ["headline"],
};

function schemaMarkupProblems(page: ParsedPage): string[] {
  const problems: string[] = [];
  for (const block of page.jsonLd) {
    if (block.error || block.parsed == null) continue;
    collectSchemaProblems(block.parsed, problems, true);
  }
  return problems;
}

function collectSchemaProblems(value: unknown, problems: string[], root: boolean): void {
  if (Array.isArray(value)) {
    for (const item of value) collectSchemaProblems(item, problems, root);
    return;
  }
  if (!value || typeof value !== "object") return;
  const record = value as Record<string, unknown>;
  if (Array.isArray(record["@graph"])) {
    if (root && record["@context"] == null) problems.push("JSON-LD is missing @context.");
    for (const node of record["@graph"]) collectSchemaProblems(node, problems, false);
    return;
  }
  const declared = record["@type"];
  const types = (Array.isArray(declared) ? declared : declared ? [declared] : []).map((item) => String(item));
  if (root && types.length > 0 && record["@context"] == null) problems.push("JSON-LD is missing @context.");
  for (const type of types) {
    const required = SCHEMA_REQUIRED[type.toLowerCase()];
    if (!required) continue;
    const missing = required.filter((key) => {
      const field = record[key];
      return field == null || field === "" || (Array.isArray(field) && field.length === 0);
    });
    if (missing.length > 0) problems.push(`${type} is missing ${missing.join(", ")}.`);
  }
  for (const [key, child] of Object.entries(record)) {
    if (key === "@context" || key === "@type" || key === "@graph") continue;
    if (child && typeof child === "object") collectSchemaProblems(child, problems, false);
  }
}

function sitemapCanonicalReason(hit: CrawlHit, page: ParsedPage | undefined, domain: string): string | null {
  if (hit.status !== 200 || !page?.canonical) return null;
  const listed = documentKey(hit.requestedUrl) ?? documentKey(hit.finalUrl);
  const resolved = canonicalizeUrl(page.canonical, hit.finalUrl);
  if (!resolved || !sameSite(resolved, domain)) return `canonical is ${page.canonical}`;
  const canonicalKey = documentKey(resolved);
  if (!listed || !canonicalKey || canonicalKey !== listed) return `canonical points at ${canonicalKey ?? page.canonical}`;
  return null;
}

function brokenExternalLinks(pages: ParsedPage[], domain: string, broken: Set<string>): AuditFinding[] {
  if (broken.size === 0) return [];
  const found: AuditFinding[] = [];
  for (const page of pages) {
    if (!indexable(page, domain)) continue;
    const hits = [...new Set(page.externalLinks ?? [])].filter((url) => broken.has(url));
    if (hits.length === 0) continue;
    found.push(
      finding(
        page.finalUrl,
        "technical",
        "medium",
        "broken_external_link",
        "Page links to an external URL that returns an error.",
        hits.slice(0, 5).join(" "),
      ),
    );
  }
  return found;
}

function finding(
  url: string,
  category: AuditFinding["category"],
  severity: AuditFinding["severity"],
  code: string,
  message: string,
  evidence: string,
): AuditFinding {
  return { url, category, severity, code, message, evidence: snippet(evidence) };
}
