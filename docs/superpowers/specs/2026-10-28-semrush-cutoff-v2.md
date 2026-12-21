# Semrush Cutoff: Feature Inventory → Replacement Map (v2, seo-platform)

Bake More Pies · October 2026 · Revision 2

**"Our platform" = seo-platform.** That means the BMP-branded Next.js dashboard on Vercel, Neon Postgres as the system of record, n8n jobs that write into Neon, DataForSEO pay-as-you-go for keywords, competitors and traffic, and the owned site-audit crawler.

LiveConnect is an **optional later sync** for client-facing books and dashboards. Nothing in this plan has to live there to cancel Semrush.

The helper plugin and Claude are optional consumers of seo-platform data, not where it lives.

---

## 1. Executive cutoff verdict

**Yes, one full cancel is still realistic.** Most of what the first audit counted as blockers is already in seo-platform: projects, keyword research, competitors, owned site audits, reports, spend tracking and traffic estimates. What's left is a short list.

**Real remaining cutoff blockers (Missing today):**

1. **M1 Rank tracking, plus M2 imported history.** There's no SERP position tracking in seo-platform yet, and Semrush rank history disappears on cancel unless it's exported into Neon first.
2. **M9 AEO / AI visibility tracking.** Your top stated priority, and nothing exists yet for AI Overview capture or the LLM prompt panel.
3. **M11 Purge Semrush from n8n.** Any workflow still calling the Semrush API or MCP breaks on cancel day.

**Smaller gaps to close before the cancel date (Partial or small Missing):**

- **M5–M7.** Domain overview history and top pages, organic positions and pages, and keyword gap (domain intersection) on top of the shipped Competitors module.
- **M6 GSC quick wins.** This needs a GSC → n8n → Neon job if GSC isn't already wired in.
- **M8 Content brief.** A small build; a lightweight brief is enough for cutoff.
- **M10 Reports.** Add rank and AEO sections to the shipped Reports module once M1 and M9 exist.
- **Mock → live.** Every shipped module that's still on mock data has to run on live DataForSEO and crawler data for all active projects.

**Still no reason to keep Semrush.** The only thing with no cheap equivalent is **competitor backlink depth** (N1, deferred). For pitches that need it before backlinks land, use DataForSEO Backlinks on demand, or a single month of a cheap specialist, rather than keeping Semrush.

**Rough run cost:** about $100–350/mo. That covers DataForSEO PAYG, LLM API calls for AEO and an optional ~$100/mo Backlinks minimum later. Vercel and Neon hosting come on top. Compare ~$1,200/mo for Semrush today. These are estimates; verify on DataForSEO pricing and check them against seo-platform's Spend tracking after the first live month.

---

## 2. Already covered — do not rebuild

These exist in seo-platform today. Finish wiring them to live data where they're still on mock data; don't rebuild them.

- **Projects / client registry (M12).** Projects module in Neon, sized for ~80 projects.
- **Keyword research (M4).** Volume, KD, CPC, intent and ideas via DataForSEO PAYG.
- **Competitors (M6 competitor discovery, part of M5/M7).** DataForSEO Labs competitor data.
- **Traffic estimates.** DataForSEO PAYG estimated organic traffic. This covers what the Semrush Traffic Analytics (.Trends) add-on was used for in pitches.
- **Site Audit (M3).** The owned crawler is the primary path. DataForSEO OnPage and Screaming Frog are supplements only.
- **Reports (M10).** BMP-branded reports in seo-platform. They need rank and AEO sections added, but the module itself stays.
- **Spend tracking.** Tracks DataForSEO PAYG spend, and replaces "cost per Semrush seat/unit" thinking.
- **Schedules.** n8n is already the job runner writing into Neon. New jobs (rank, AEO, GSC) plug into the same pattern.

---

## 3. Must-have table (cutoff blockers)

Status legend: **Shipped** = exists in seo-platform (mock or live-ready). **Partial** = some of the capability exists (the gap is noted). **Missing** = not built.

| # | Semrush feature (where) | What it does | How you use it today | Replacement path | seo-platform today | System of record | MVP for cutoff | Cost note |
|---|---|---|---|---|---|---|---|---|
| M1 | **Position Tracking** (SEO › Rank Tracking › Projects) | Tracks rankings for a keyword set per domain, device and location. Shows visibility %, SERP features, competitor share of voice and cannibalization. | Core monthly report metric for every SEO client, plus "SEO wins" emails (e.g., Hillside). | **DataForSEO SERP API (rent)** → n8n weekly job → Neon → seo-platform UI | **Missing** | seo-platform Neon *(Later: LiveConnect sync)* | Weekly desktop + mobile checks, top 100, city-level location (dealers need Birmingham or Orlando, not just the US). Store rank, URL and SERP features (AIO, snippet, local pack, PAA) per check. Show visibility % and top 3/10/20 counts per project. Track 3 competitors per project. | ~25 clients × 100 kw × 2 devices × 4 weeks ≈ 20k SERPs a month. On the standard queue that's roughly $12–20/mo (verify on DataForSEO pricing). Daily tracking costs about 7× that, so stay weekly. Rent this; don't own a scraper. |
| M2 | **Position Tracking history** | Holds historical rank data inside each Semrush project | Month-over-month comparisons in reports | **One-time export** from Semrush → import into Neon, mapped to seo-platform projects | **Missing** | seo-platform Neon | Export every project's full rank history to CSV and import it into the same Neon table M1 writes to, tagged `source = semrush_import`. Do this *before* cancelling, or the first post-cutoff report has no baseline. | $0. Do it once. |
| M3 | **Site Audit** (SEO › On Page & Tech SEO) | Crawls a site and flags broken links, 4xx/5xx errors, redirect chains, missing or duplicate titles and metas, canonicals, hreflang, orphans, CWV and schema errors. Gives a health score. | Monthly technical pass, and the source of broken-link fixes. | **Owned crawler in seo-platform (default)**. PSI/CrUX API (**free**) covers CWV. Optional supplements: DataForSEO OnPage for JS-heavy Shopify/Shogun pages, and a Screaming Frog licence (~$279/yr) for ad-hoc deep dives. | **Shipped** (confirm the new-vs-fixed diff and the AEO-readiness checks from §5b; otherwise those parts are Partial) | seo-platform Neon | Scheduled monthly crawl of every active project. Issue list with severity, a "new vs fixed since last crawl" diff, and an exportable broken-link list. Pushing fixes to WP/Shopify through the helper plugin is optional downstream, not a cutoff gate. | Owned crawler costs only hosting/compute. OnPage only when needed, a few dollars a month. |
| M4 | **Keyword Magic Tool / Keyword Overview / Keyword Difficulty** (SEO › Keyword Research) | Gives volume, KD, CPC, intent, SERP features and trend for seeds, and expands seeds into related, question and long-tail lists. | Choosing target keywords, onboarding keyword sets, and content planning | **DataForSEO Labs (rent)** via the seo-platform Keyword research module | **Shipped** | seo-platform Neon | Seed in → saved list in the project with volume, KD, intent, CPC and SERP features, plus CSV export. Usable by non-SEO staff. | Cents per call. Likely $10–30/mo across all clients (verify on DataForSEO pricing). |
| M5 | **Domain Overview** (SEO › Competitive Research) | One-page snapshot of a domain's organic keywords, estimated traffic, top pages, history and authority | Prospect audits and pitches (Redstone-style), quarterly client check-ins | **DataForSEO Labs (rent)** via seo-platform Competitors + traffic estimates | **Partial**: traffic estimates and competitor data exist. Confirm 12-month history (`historical_rank_overview`) and top pages/top keywords. | seo-platform Neon | Domain in → keyword count, estimated traffic, 12-mo history, top pages and top keywords. Works for non-client prospects without creating a full project. | Pay per lookup, about $0.05–0.20 per audit (verify on DataForSEO pricing) |
| M6 | **Organic Research › Positions / Pages / Competitors** | Every keyword a domain ranks for (Positions), its top pages, and the domains it competes with organically | Finding quick wins (positions 4–20) and naming real competitors at onboarding | **DataForSEO Labs (rent)** for competitors' data. **GSC (free)** via an n8n → Neon job for the client's own site. | **Partial**: Competitors is shipped. Missing: ranked keywords (`ranked_keywords`), top pages (`relevant_pages`), and GSC quick wins if GSC isn't yet synced to Neon. | seo-platform Neon | Quick-wins view from GSC (queries at position 4–20 with impressions). Competitor ranked keywords and pages from Labs. Auto-discover competitors when a project is created. | GSC is free. Labs is cents. |
| M7 | **Keyword Gap** (Competitive Research) | Compares up to 5 domains: missing, weak and untapped keywords | Monthly content-idea generation and pitch decks | **DataForSEO Labs `domain_intersection` (rent)** inside the Competitors module | **Partial**: competitor sets exist per project; gap/intersection view still to confirm or build | seo-platform Neon | Project + 2–3 competitors → Missing/Weak list ranked by volume ÷ KD, saved to the project and exportable | Cents |
| M8 | **SEO Content Template / SEO Writing Assistant** (Content › Content Toolkit) | Builds a brief from the top-10 SERP (terms, length, headings, readability) and scores drafts against it. Plugins for Google Docs and WP. | Blog programs (ATIC, Jerger) and on-page rewrites | **Own build in seo-platform**: DataForSEO SERP top 10 + page parsing (owned crawler can fetch the top-10 URLs) → LLM brief, stored per project | **Missing** (keyword research data exists to seed it, so it's a small build) | seo-platform Neon | Keyword in → brief with target terms, headings, PAA questions, entities and an FAQ/schema suggestion, saved to the project. Draft-scoring is v2. | LLM tokens plus cents. Owning this lets AEO structure be built into every brief. |
| M9 | **AI Visibility / AI SEO Toolkit** (AI › Brand Performance, prompt tracking) | Tracks how often a brand is mentioned or cited by ChatGPT, Perplexity, Gemini and Google AI Overviews / AI Mode, and how it's sentiment-framed | Your top stated priority. Semrush coverage is a paid add-on and only per-domain. See §5b. | **DataForSEO AI Optimization API (rent)** + an own prompt panel via n8n → Neon, plus AIO capture from the M1 SERP pulls | **Missing** | seo-platform Neon *(Later: LiveConnect sync)* | 20–40 prompts per project, run monthly across ChatGPT, Perplexity, Gemini and Google AIO/AI Mode. Store mentioned Y/N, cited URL, position in the answer and competitors named. Show a per-project AEO view and trend. | Probably $20–80/mo total (verify on DataForSEO and LLM pricing). This is where owning the data beats Semrush most. |
| M10 | **My Reports / scheduled PDF / white-label** (Agency › Reports) | Branded multi-source PDF reports emailed on a schedule | Monthly client reporting | **seo-platform Reports module** (BMP-branded). LiveConnect books are a later optional export. | **Partial**: Reports is shipped. It needs rank (M1), AEO (M9) and audit-diff (M3) sections, and scheduled delivery via n8n if that isn't in place yet. | seo-platform Neon *(Later: LiveConnect sync)* | One report template per project pulling M1 ranks, M3 audit deltas, M9 AEO, keyword/competitor highlights and GSC clicks/impressions, generated monthly with a PDF/link for the client | $0 incremental |
| M11 | **Semrush API / MCP / Looker Studio connector** (Subscription › API units, App Center) | Programmatic access to all of the above | Your n8n SEO automation and Claude calls run on the Semrush MCP today. Some Looker reports may use the connector. | **Repoint to seo-platform**: n8n jobs call DataForSEO and write to Neon; anything that needs SEO data reads seo-platform/Neon instead of Semrush | **Missing** (purge not done) | seo-platform Neon | Audit every n8n workflow, credential, Looker/Sheets source and Claude connector for Semrush. **Zero Semrush dependencies remain**, and the Semrush credential is deleted from n8n. This is the silent blocker. | Engineering time only |
| M12 | **Projects (client container)** | Groups domain, keywords, competitors and locations per client | Organizing ~25–50 clients (capacity ~80) | **seo-platform Projects module** | **Shipped** (confirm each project carries domain, CMS, GSC property, location code, devices, tracked keywords, competitors and AEO prompts; add any missing fields) | seo-platform Neon | Every active SEO/AEO client is a project with the fields above. Every n8n job reads its config from Neon projects, not from n8n data tables or Sheets. | $0 |

---

## 4. Nice-to-have table

None of these block the cancel.

| # | Semrush feature (where) | What it does | Why nice-to-have, not must | Replacement | seo-platform today | System of record | MVP / note | Cost |
|---|---|---|---|---|---|---|---|---|
| N1 | **Backlink Analytics / Backlink Gap / Bulk Analysis** (SEO › Link Building) | Referring domains, new/lost links, anchors, authority; compares link profiles | Deferred by plan. Clients rarely act on it monthly; it matters for audits and pitches. | Own sites: **Ahrefs Webmaster Tools (free for verified sites)** + GSC Links. Later: **DataForSEO Backlinks API (rent)** for page-level and competitor data. | **Missing** (deferred) | seo-platform Neon (when built) | Interim: monthly RD count + new/lost from AWT, logged manually or by import. Competitor gap on demand. | AWT is free. DataForSEO Backlinks has a monthly minimum (around $100, verify on DataForSEO pricing); turn it on only when pitches need it. |
| N2 | **Backlink Audit (toxic score) / Disavow** | Scores "toxic" links and builds a disavow file | Google mostly ignores spam links. Only used for penalty cases. | DataForSEO `bulk_spam_score` on demand | **Missing** | seo-platform Neon (when built) | Manual-penalty clients only | Cents |
| N3 | **Map Rank Tracker** (Local › geogrid) | Rank on a geo-grid in Google Maps | Valuable for multi-location and local clients (Northfield, dealers, a pavers company), not all | **Keep a cheap specialist** (Local Falcon, ~pay-per-scan) or **own** via DataForSEO Maps SERP at grid coordinates → Neon | **Missing** | Local Falcon (interim); seo-platform Neon if built | Monthly 5×5 grid for local clients only | A few dollars per client |
| N4 | **Listing Management** (Local, per-location fee) | Pushes NAP to directories and monitors duplicates | Only if you actually use it for clients. It's a per-location add-on, usually cheaper to drop. | GBP native (**free**) + **BrightLocal/Whitespark** citation builds as one-off projects | **Missing** (out of scope for seo-platform) | GBP / specialist tool | Inventory locations currently on it *before* cancel; listings may revert | Specialist one-off fees |
| N5 | **Review Management / GBP optimization** (Local) | Aggregates reviews and suggests reply/GBP improvements | Useful, not blocking | DataForSEO Business Data (reviews) → Neon, or GBP native | **Missing** | seo-platform Neon (when built) | Monthly review count/rating per location shown on the project | Cents |
| N6 | **Topic Research** (Content) | Subtopics, headlines and questions around a theme | Content ideation. M4 + M7 + M8 cover most of it. | Labs `keyword_ideas` + PAA from SERP + LLM clustering | **Partial** (keyword research ideas exist) | seo-platform Neon | Folded into M8 | — |
| N7 | **Keyword Strategy Builder / Keyword Manager** (clustering) | Groups keywords into topic clusters and pillar pages | Helpful at onboarding | Own: SERP-overlap clustering + LLM | **Partial** (keyword lists exist per project; clustering doesn't) | seo-platform Neon | Onboarding job only | Cents |
| N8 | **On Page SEO Checker** | Per-page idea list (semantic terms, backlinks, UX) vs top 10 | Overlaps M3 + M8 | Owned crawler issues + M8 brief per URL | **Partial** (site audit covers the technical side) | seo-platform Neon | — | — |
| N9 | **Cannibalization report** (inside Position Tracking) | Flags multiple URLs ranking for one keyword | Easy win, low frequency | **GSC (free)** via n8n → Neon: query → >1 page with impressions; or from M1 rank data | **Missing** | seo-platform Neon | Monthly flag list per project | $0 |
| N10 | **Organic Traffic Insights** (GSC + GA4 join) | Unlocks "not provided" keywords per landing page | Useful context in reports | GSC + GA4 APIs via n8n → Neon | **Partial** (traffic estimates exist; first-party GSC/GA4 sync to confirm) | seo-platform Neon *(Later: LiveConnect sync)* | GSC clicks/impressions per project feeding M6 and M10 | $0 |
| N11 | **Brand Monitoring** (Content/App) | Web and news mentions of a brand | Some clients care, most don't | DataForSEO Content Analysis API or Google Alerts (**free**) | **Missing** | seo-platform Neon (when built) | Weekly mention digest for opted-in clients | Cents |
| N12 | **Alerts** (Position Tracking drops, Site Audit triggers) | Emails on rank drops or new errors | Cheap to build and catches problems early | n8n rules reading Neon → email/Asana | **Partial** (n8n schedules exist; alert rules don't) | seo-platform Neon (alert log) | Alert on >5-position drop on priority keywords, new 5xx/4xx, site down | $0 |
| N13 | **Social Poster / Social Tracker / Social Analytics** (Social) | Schedule posts, track competitor social | Only if the social team uses Poster; confirm before cutoff | Meta Business Suite (**free**) or **Buffer** (cheap) | **Missing** (out of scope for seo-platform) | Native social tools | Confirm usage; migrate scheduled queue | ~$0–15/channel |
| N14 | **Advertising Research / PLA Research / Ads History** (Advertising) | Competitor paid keywords, ad copy, shopping ads | PPC only, useful to Tim | Google **Ads Transparency Center** + Keyword Planner (**free**); Labs paid keywords if needed | **Missing** (out of scope) | Google Ads native | Ask Tim what he pulls from Semrush | Free–cents |
| N15 | **SEO Writing Assistant Google Docs/WP add-on** | Live in-editor scoring | Writers may like it; M8 brief covers the essentials | v2 of M8 (draft scoring in seo-platform; plugin surface optional) | **Missing** | seo-platform Neon | — | — |

---

## 5. Skip list

- **Traffic Analytics / Market Explorer / EyeOn (.Trends)**: an expensive add-on with clickstream estimates. Traffic estimates are already shipped in seo-platform via DataForSEO PAYG.
- **Semrush Sensor / Trends**: SERP volatility is free elsewhere (Google Search Status Dashboard, Mozcast).
- **Log File Analyzer**: rarely needed at client-site scale. Pull Kinsta logs ad hoc.
- **Link Building Tool / outreach CRM**: agencies seldom run outreach from it.
- **ContentShake AI / Content Marketplace / Semrush Copilot**: M8 and LLM tooling replace these.
- **Content Audit / Post Tracking**: superseded by GSC data in seo-platform (N10).
- **Client Portal / Agency CRM / Lead Gen widget**: seo-platform Reports + Bakernaut cover these. One check first: whether the **Agency Partners directory listing** sends BMP leads, since that disappears on cancel.
- **PPC Keyword Tool / Ad Builder / AdClarity**: Google Ads native does this better.
- **App Center apps**: cancel each one; none are core.
- **Domain vs Domain / Compare Domains (legacy)**: duplicates Keyword Gap (M7).

### 5b. AEO / answer-engine needs (Semrush covers these thinly)

Semrush's AI toolkit tracks mentions, but it's per-domain, priced as an add-on, and doesn't change anything on the site. In seo-platform, all of the following land in Neon and show per project:

1. **AI Overview / AI Mode presence.** Capture `ai_overview` items and cited URLs from the M1 SERP pulls at no extra cost, plus the Google AI Mode SERP endpoint for priority queries.
2. **LLM prompt panel.** Per project, 20–40 buyer-style prompts run monthly through ChatGPT, Perplexity and Gemini (DataForSEO `llm_responses` or direct APIs, scheduled by n8n). Record mention, citation URL, rank-in-answer and competitors named.
3. **LLM mention volume.** DataForSEO `llm_mentions` and AI keyword volume for share-of-voice trends.
4. **On-site AEO readiness as owned-crawler checks (M3).** Schema validity (FAQ, Org, Product, LocalBusiness), crawler access for AI bots in robots.txt and Kinsta bot rules (GPTBot, PerplexityBot, Google-Extended), llms.txt presence, answer-first headings, entity consistency.
5. **Fix loop.** Recommendations come out of seo-platform. Pushing changes to WP/Shopify through the helper plugin is optional downstream.

---

## 6. Build order (one cancel date)

Order follows dependencies. Everything lands in seo-platform (Neon + UI); n8n is the scheduler.

| Phase | Build | Depends on |
|---|---|---|
| 0 | **Freeze and export.** From Semrush, pull keyword lists, competitors and locations per project; full Position Tracking history; last Site Audit per site (baseline only); backlink RD baselines; any Listing Management locations. List every n8n, Looker, Sheets and Claude-connector Semrush dependency. Note the Semrush renewal date and contract terms. | — |
| 1 | **Finish the shipped foundation.** Complete project fields (M12), switch every shipped module from mock to live data for all active projects, import Semrush rank history into Neon (M2), and connect GSC → n8n → Neon if it isn't already. | 0 |
| 2 | **Rank tracker (M1)** with AIO and SERP-feature capture, writing to the same Neon table as the M2 import. **Run it in parallel with Semrush for 2–3 weeks** to check that numbers line up. | 1 |
| 3 | **Close the research partials (M5–M7).** Domain history and top pages, ranked keywords and pages, keyword gap. Add GSC quick wins (M6). | 1 |
| 4 | **AEO tracker (M9 / §5b).** Prompt panel + LLM mentions via n8n → Neon; AIO data from M1; AEO-readiness checks added to the owned crawler (M3). | 2 |
| 5 | **Content brief (M8).** | 1 (3 helps, not required) |
| 6 | **Purge Semrush (M11).** Repoint every remaining Semrush call to DataForSEO/Neon and delete the Semrush credential from n8n. | 2, 3, 4 |
| 7 | **Reports (M10).** Add M1, M9 and M3-diff sections to the seo-platform Reports module. Generate one month of real client reports from seo-platform. | 2, 4, 6 |
| 8 | **Cancel Semrush.** Nice-to-haves (backlinks, local grid, alerts, brand monitoring) and the optional LiveConnect sync can land after, since none block client work. | Checklist below |

---

## 7. Data/API map

| Semrush report | Replacement source | Lands in |
|---|---|---|
| Domain Overview | DataForSEO Labs `domain_rank_overview` + `historical_rank_overview` | seo-platform Neon (Competitors / traffic) |
| Organic Research › Positions | Labs `ranked_keywords` (own site: GSC Search Analytics API via n8n) | seo-platform Neon |
| Organic Research › Pages | Labs `relevant_pages` (own site: GSC by page) | seo-platform Neon |
| Organic Research › Competitors | Labs `competitors_domain` | seo-platform Neon (Competitors, shipped) |
| Keyword Gap | Labs `domain_intersection` | seo-platform Neon |
| Keyword Overview | Labs `keyword_overview` / Keywords Data `google_ads/search_volume` | seo-platform Neon (Keyword research, shipped) |
| Keyword Magic Tool | Labs `keyword_ideas`, `keyword_suggestions`, `related_keywords` | seo-platform Neon (Keyword research, shipped) |
| Keyword Difficulty / Intent | Labs `bulk_keyword_difficulty`, `search_intent` | seo-platform Neon (Keyword research, shipped) |
| Traffic Analytics (rough) | Labs `bulk_traffic_estimation` | seo-platform Neon (traffic estimates, shipped) |
| SERP snapshot / features | SERP API `google/organic` (advanced) | seo-platform Neon |
| Position Tracking | SERP API `google/organic/task_post` (standard queue, `location_code`, device) → n8n | seo-platform Neon |
| Position Tracking history | Semrush CSV export (one-time import) | seo-platform Neon |
| Local pack / Map Rank Tracker | SERP API `google/maps`, `local_finder` (grid = own n8n job), or Local Falcon | seo-platform Neon / Local Falcon |
| Cannibalization | GSC Search Analytics (query × page) or M1 rank data | seo-platform Neon |
| Site Audit | **Owned crawler (primary)** + PSI/CrUX API. Optional: OnPage API `task_post`, `summary`, `pages`, `links`, `lighthouse` for JS-heavy pages. | seo-platform Neon (Site Audits, shipped) |
| SEO Content Template | SERP top 10 + owned crawler fetch of the top-10 URLs (or OnPage `content_parsing`) → LLM | seo-platform Neon |
| Backlink Analytics (deferred) | AWT (own sites); later DataForSEO Backlinks `summary`, `referring_domains`, `timeseries_new_lost_summary` | seo-platform Neon (when built) |
| Backlink Gap (deferred) | Backlinks `domain_intersection` | seo-platform Neon (when built) |
| Backlink Audit | Backlinks `bulk_spam_score` | seo-platform Neon (when built) |
| Brand Monitoring | Content Analysis `search` / Google Alerts | seo-platform Neon (when built) |
| AI Visibility | AI Optimization `llm_responses`, `llm_mentions`, AI keyword data; SERP `ai_overview` items; Google AI Mode SERP | seo-platform Neon |
| Reviews / GBP | Business Data `google/reviews`, `my_business_info`; GBP native | seo-platform Neon (when built) |
| Advertising Research | Ads Transparency Center, Keyword Planner; Labs paid keywords | Out of scope |
| Organic Traffic Insights | GSC + GA4 APIs via n8n | seo-platform Neon *(Later: LiveConnect sync)* |
| My Reports | seo-platform Reports module | seo-platform Neon *(Later: LiveConnect books export)* |
| Alerts | n8n rules reading Neon → email/Asana | seo-platform Neon (alert log) |

---

## 8. Acceptance checklist: "we can cancel Semrush when…"

Each item can be checked in seo-platform, Neon, or the n8n execution log.

**Foundation**

- [ ] Every active SEO/AEO client exists as a seo-platform project with domain, CMS, GSC property, location code, devices, tracked keywords, competitors and AEO prompts filled in.
- [ ] Keyword research, Competitors, traffic estimates, Site Audits and Reports show **live** (not mock) data for every active project.
- [ ] Spend tracking shows the last 30 days of DataForSEO spend, and it's within the budget estimate.

**Blockers**

- [ ] Semrush rank history for every project has been imported into Neon and shows as the baseline in each project's rank view (M2).
- [ ] The n8n rank job has completed ≥2 weekly runs for all active projects, with results visible in seo-platform. Top-10 counts are within a reasonable band of Semrush for the same keywords, locations and devices (M1).
- [ ] AI Overview presence and cited URL appear on tracked keywords in seo-platform (M1/M9).
- [ ] The AEO prompt panel has run once for every active project, with mention, citation and competitor results visible per project in seo-platform (M9).
- [ ] A search of n8n workflows and credentials, Looker/Sheets sources and Claude connectors finds zero Semrush references, and the Semrush credential has been deleted from n8n (M11).

**Coverage**

- [ ] Every active project has a completed owned-crawler audit in seo-platform with an issue list, a broken-link export, and a new-vs-fixed diff against the previous crawl (M3).
- [ ] Staff can run, inside seo-platform without Semrush: keyword research, domain overview (with 12-mo history), organic competitors, ranked keywords/pages, and keyword gap (M4–M7).
- [ ] GSC quick wins (positions 4–20) show for every project with a connected GSC property (M6).
- [ ] A content brief has been generated in seo-platform and used for at least one real ATIC or Jerger post (M8).
- [ ] One full month of client reports was generated from the seo-platform Reports module with rank, AEO and audit sections and no Semrush data (M10).

**Housekeeping**

- [ ] Listing Management locations (if any) are migrated or confirmed safe to drop (N4).
- [ ] Tim and the social team confirm they don't need Advertising or Social toolkit data, or have their replacement (N13, N14).
- [ ] The Agency Partners directory listing has been checked for lead value.
- [ ] The cancel date is set before the next Semrush renewal, with all Phase 0 exports downloaded first.

*Not a cancel gate:* the LiveConnect sync, backlinks (N1), the local grid (N3) and alerts (N12).

---

### Sources

- [DataForSEO pricing update](https://dataforseo.com/update/pricing-update-in-dataforseo-apis)
- [DataForSEO SERP API pricing (CostBench)](https://costbench.com/software/ai-search-apis/dataforseo-serp-api/)
- [Best SEO Data APIs 2026](https://diyai.io/ai-tools/seo/seo-data-apis/)
