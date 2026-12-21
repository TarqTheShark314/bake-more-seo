/** Plain-language text for each audit rule: a name, why it matters, and what to do. */
export type IssueCopy = { title: string; why: string; fix: string };

const COPY: Record<string, IssueCopy> = {
  ai_crawler_blocked: { title: "AI crawlers are blocked", why: "Assistants cannot cite a page their crawler may not read.", fix: "Allow the listed crawlers in robots.txt and in any firewall or CDN bot rule, unless the block is on purpose." },
  ai_generic_anchor: { title: "Links say things like \"click here\"", why: "Link text tells people and search engines what the next page is about.", fix: "Rewrite the link text to name the page it opens." },
  ai_last_modified_missing: { title: "No Last-Modified header", why: "For information. The header helps crawlers see what changed, but many platforms never send it.", fix: "Turn it on if the host or CDN allows it. Otherwise leave it." },
  ai_page_short: { title: "Short page for AI answers", why: "A page with little text gives an assistant little to quote.", fix: "Add the facts a customer would ask about. Leave pages that are short by design, such as contact." },
  ai_semantic_html: { title: "No main or article element", why: "These elements show crawlers where the real content starts.", fix: "Wrap the page content in a main element in the theme template. One change usually fixes every page." },
  answer_first_heading: { title: "Does not open with a clear answer", why: "Search features and assistants favor a page that answers early.", fix: "Start with a heading that names the question and a short answer below it." },
  broken_external_link: { title: "Broken links to other sites", why: "Visitors who click them reach an error.", fix: "Update or remove the link. The evidence shows the address." },
  broken_internal_link: { title: "Broken links inside the site", why: "Visitors reach an error, and search engines waste visits on it.", fix: "Point the link at a live page, or redirect the missing address." },
  canonical_mismatch: { title: "Canonical points somewhere else", why: "The tag asks search engines to rank a different address instead of this page.", fix: "Set the canonical to this page's own address, unless the other page is meant to rank." },
  crawl_depth: { title: "Many clicks from the home page", why: "Pages buried deep are found less often by people and crawlers.", fix: "Link to them from a menu, category or related page." },
  dead_end_page: { title: "No links out of the page", why: "A visitor has nowhere to go next.", fix: "Add links to related pages or the next step." },
  duplicate_meta_description: { title: "Same description on several pages", why: "Search results for these pages look alike.", fix: "Write a description for each page, starting with the ones that get traffic." },
  duplicate_title: { title: "Same title on several pages", why: "Search engines cannot tell which page fits a search.", fix: "Give each page its own title, or combine pages that cover the same thing." },
  entity_inconsistency: { title: "Business name differs in structured data", why: "Mixed names make it harder to connect the site to one business.", fix: "Use the same organization name in every schema block." },
  faq_without_schema: { title: "FAQ page without FAQ markup", why: "Markup labels each question and answer. Google shows FAQ results for few sites, so this is a small gain.", fix: "Add FAQPage schema that matches the visible questions." },
  fetch_failed: { title: "Page could not be loaded", why: "If our crawler gets no reply, visitors and search engines may not either.", fix: "Open the page. If it loads, run the audit again. If not, check the host." },
  fetch_rate_limited: { title: "Page not checked", why: "The site asked the crawler to slow down, even after retries. This is a gap in the audit, not a site problem.", fix: "Run the audit again later, or allow the crawler in the firewall." },
  howto_without_schema: { title: "How-to page without markup", why: "Markup labels the steps. Google no longer shows how-to results, so this is optional.", fix: "Add HowTo schema only if it is easy to keep up to date." },
  http_link: { title: "Links to insecure addresses", why: "An http link sends visitors through an extra redirect or to an insecure page.", fix: "Change the link to https." },
  crawl_blocked: { title: "Site blocked the crawler", why: "No page could be read, so no other check could run. The score stays empty until a crawl gets through.", fix: "In Cloudflare (or the site's bot protection), add a WAF custom rule that skips bot checks when the x-bmp-audit header equals our audit token, then run the audit again." },
  http_status: { title: "Page returns an error", why: "Visitors and search engines cannot read it. Pages that stay broken drop out of search.", fix: "Restore the page, or redirect it to the closest live one. Remove links that point to it." },
  image_missing_alt: { title: "Images without alt text", why: "Screen readers and image search rely on it.", fix: "Describe what each image shows. Leave alt empty only for decoration." },
  invalid_jsonld: { title: "Structured data cannot be read", why: "Broken markup is ignored, so the page loses any rich result it could earn.", fix: "Correct the JSON. The evidence shows what failed." },
  js_render_required: { title: "Content needs JavaScript", why: "Crawlers that do not run scripts see an almost empty page.", fix: "Serve the main content in the HTML, or turn on rendering below to check these pages." },
  llms_txt_missing: { title: "No llms.txt file", why: "An optional file that points assistants to key pages. Search rankings do not depend on it.", fix: "Add one if AI visibility is a goal for this client." },
  low_text_ratio: { title: "Little text compared with code", why: "A hint that a page is thin or heavy. It does not hurt rankings by itself.", fix: "Look at the thin pages first. Ignore it on pages that read well." },
  low_word_count: { title: "Low word count", why: "The page may not cover its topic well enough to rank.", fix: "Add what a customer needs to decide. Do not pad." },
  meta_description_length: { title: "Description is too long", why: "Search results cut it off.", fix: "Shorten it and put the important part first." },
  meta_noindex: { title: "Hidden from search engines", why: "A noindex tag keeps the page out of search results.", fix: "Remove the tag if the page should rank. Keep it on carts, thank-you pages and similar." },
  missing_canonical: { title: "No canonical tag", why: "Search engines may pick a different version of the address to rank.", fix: "Add a canonical that points to the page itself. Most SEO plugins do this." },
  missing_h1: { title: "No main heading", why: "The H1 tells visitors and search engines what the page is about.", fix: "Add one H1 that says what the page offers." },
  missing_hsts: { title: "No HSTS header", why: "The header makes browsers always use the secure version of the site.", fix: "Turn on Strict-Transport-Security at the host or CDN." },
  missing_jsonld: { title: "No structured data", why: "Structured data tells search engines what the page describes, and some rich results need it.", fix: "Add the schema type that fits, such as Product, Service or Article." },
  missing_meta_description: { title: "No meta description", why: "Search engines pick their own snippet, which may not sell the page.", fix: "Write one or two sentences that say what the page offers." },
  missing_sitemap: { title: "No sitemap found", why: "A sitemap helps search engines find new and deep pages.", fix: "Publish one and name it in robots.txt." },
  missing_title: { title: "No page title", why: "The title is the headline in search results.", fix: "Write a unique title that names the product, service or topic." },
  multiple_h1: { title: "More than one main heading", why: "Several H1s blur what the page is about.", fix: "Keep one H1 and turn the rest into H2s. Check the theme header first." },
  not_https: { title: "Page is not secure", why: "Browsers warn visitors, and search engines prefer https.", fix: "Redirect every http address to https." },
  orphan_page: { title: "No internal links to the page", why: "People cannot reach it by browsing, and search engines treat it as less important.", fix: "Link to it from a menu, category or related page. Remove it if it is no longer needed." },
  recipe_without_schema: { title: "Recipe without markup", why: "Recipe results in Google need Recipe schema.", fix: "Add Recipe schema with the visible ingredients, time and steps." },
  redirect_chain: { title: "Redirect goes through several steps", why: "Each extra step slows the visitor down.", fix: "Point the first address straight at the final page." },
  redirect_off_host: { title: "Redirect leaves the site", why: "Visitors and link value go to another domain.", fix: "Confirm it is on purpose. If not, redirect to a page on this site." },
  robots_ai_bots: { title: "AI crawlers blocked on the home page", why: "Assistants that respect robots.txt cannot read the site.", fix: "Remove the disallow rule for the listed crawlers, unless the block is on purpose." },
  robots_disallowed: { title: "Linked page is blocked by robots.txt", why: "Search engines follow the link but may not read the page.", fix: "Unblock it if it should rank. Keep the block on carts and account pages." },
  schema_faq: { title: "No FAQ markup on the site", why: "Question and answer markup is easy for assistants to read.", fix: "Add FAQPage schema where the site already answers questions." },
  schema_localbusiness: { title: "No local business markup", why: "It connects the site to a name, address and phone number.", fix: "Add LocalBusiness schema if the client has a physical location. Ignore this if not." },
  schema_markup_error: { title: "Structured data has errors", why: "Missing or wrong fields can cost the page its rich result.", fix: "Correct the fields named in the evidence, then test the page in Google's Rich Results Test." },
  schema_org: { title: "No organization markup", why: "It tells search engines who runs the site.", fix: "Add Organization schema to the home page with the name, logo and profiles." },
  schema_product: { title: "No product markup on the site", why: "Price and stock in search results need Product schema.", fix: "Add it to product pages. Ignore this if the client sells no products online." },
  single_internal_link: { title: "Only one internal link to the page", why: "Pages with few links are seen as less important.", fix: "Link to it from two or three related pages." },
  sitemap_incorrect: { title: "Sitemap lists pages it should not", why: "Errors, redirects and hidden pages in a sitemap waste crawler visits.", fix: "Leave only live pages that should rank." },
  thin_content: { title: "Very little content", why: "Search engines rarely rank a page that says almost nothing.", fix: "Expand it, combine it with a related page, or remove it." },
  title_too_long: { title: "Title is too long", why: "Search results may cut it off.", fix: "Shorten it and keep the important words first." },
  title_too_short: { title: "Title is too short", why: "It leaves out words people search for.", fix: "Add the product, service or place." },
  too_many_url_parameters: { title: "Address has many parameters", why: "They create copies of one page and waste crawler visits.", fix: "Link to the clean address and set it as the canonical." },
  unclear_answer_block: { title: "Long opening with no subheadings", why: "People and assistants struggle to find the answer in a wall of text.", fix: "Break it up with H2s and open with a short summary." },
  url_too_long: { title: "Address is very long", why: "Long addresses are hard to read and share.", fix: "Use short addresses for new pages. Change an old one only with a redirect." },
};

export function issueCopy(code: string): IssueCopy | null {
  return COPY[code] ?? null;
}

export function issueTitle(code: string): string {
  const title = COPY[code]?.title;
  if (title) return title;
  const words = code.replaceAll("_", " ").trim();
  return words ? words[0]!.toUpperCase() + words.slice(1) : code;
}
