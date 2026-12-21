# M9 AI Visibility / AEO — Design Spec

**Date:** 2026-10-28
**Status:** Approved (product owner). Implement mock-first.
**Owner:** Bake More Pies SEO platform
**Source:** Semrush cutoff plan v2 §5b and the M9 row. M1 design (`docs/superpowers/specs/2026-10-28-rank-tracking-m1-design.md`) for AI Overview reuse. One implementation ships the prompt panel, mention volume, and crawler checks together.

## Goal

Show, per project, whether answer engines mention and cite the brand, how that mention share compares with the tracked competitors, and whether the owned site is ready for those engines.

Three surfaces, one build:

1. **LLM prompt panel.** Up to 40 buyer-style prompts, run monthly across six engines. Each result stores mentioned, cited URL, rank in the answer, competitors named, and a short excerpt.
2. **Mention volume and share of voice.** One monthly snapshot per engine: the brand's mention count and its share against the rank competitors.
3. **Crawler AEO readiness.** New issue codes on the owned audit. The AEO page rolls the latest audit into a pass/fail score. No second crawler.

The demo must be clickable with `DATAFORSEO_MODE=mock`. Do not flip that flag to live. Live LLM calls may exist behind the flag. They are not required to demo, seed, or test.

## Non-goals

- Flipping `DATAFORSEO_MODE` to live.
- M10 report sections for AEO. The AEO page is the MVP surface.
- LiveConnect sync, Semrush AI Visibility import, and draft scoring (M8).
- Map packs and local-grid AEO.
- Google AI Mode. Cutoff §5b item 1 names that SERP endpoint. This build reads AI Overview fields M1 already stores and does not call `serp/google/ai_mode`.
- AI Keyword Data (`ai_search_volume`). Mention counts are the volume metric. A vendor payload that includes `ai_search_volume` is ignored.
- Sentiment. The excerpt is the only stored answer text.
- A Kinsta API. Bot access is whatever `robots.txt` says.
- CMS apply for the new audit codes. Title and meta drafts stay on the codes that already support them. Pushing fixes through the helper plugin stays optional downstream (cutoff §5b item 5) and is not part of this build.
- A new competitor list. Share of voice reads `projects.rank_competitor_domains` (max 3), the same list the Ranks page saves.

## Users and scale

Agency operators checking one client at a time, plus a monthly n8n job across the roster.

Cutoff volume (not this demo): about 25 clients × 20–40 prompts × 6 engines, once a month. A project may store at most 40 prompts, including inactive ones. Share of voice uses at most 3 rank-competitor domains.

## Architecture

Same four layers as the rest of seo-platform:

1. **Ingest** — DataForSEO LLM Responses for four engines, LLM Mentions for ChatGPT and Google AI Overview volume, M1 rank rows for Google AIO prompt results, and the owned crawler for readiness. Mock mode never leaves the process. Grok has no DataForSEO LLM Responses model, so Grok rows are always the mock hasher.
2. **Store** — Neon tables for prompts, monthly checks, per-engine results, and mention snapshots. Postgres is the system of record. Readiness is not a new table. It is computed from `audit_issues` on the latest completed audit.
3. **App** — Next.js project page at `/projects/[projectId]/aeo`.
4. **Ops** — n8n calls `POST /api/schedule/aeo` the same way it calls ranks. Bearer `SCHEDULE_SECRET`. Page with `offset` / `limit` (max 5).

```text
[n8n monthly] ──► POST /api/schedule/aeo
                        │
                        ▼
                 run AEO check
                        │
     ┌──────────────────┼──────────────────┐
     ▼                  ▼                  ▼
 [mock hasher]   [llm_responses live]  [M1 rank_results
     │            chatgpt, claude,       aio + aio_cited_url]
     │            gemini, perplexity]          │
     └──────────────────┼──────────────────────┘
                        ▼
              aeo_checks + aeo_results
                        │
                        ▼
              aeo_mention_snapshots
              (vendor for chatgpt + google_aio when live,
               otherwise counted from aeo_results)
                        ▼
                Project → AEO UI

[owned audit crawl] ──► audit_issues (aeo codes)
                        ▼
                readiness score on the AEO page
```

AEO rows are not stored in `api_cache`. The 30-day interval is the freshness rule. The API ledger still records the run so spend tracking sees it.

### How cutoff §5b maps

| §5b | This build |
| --- | --- |
| 1. AI Overview / AI Mode | Read `rank_results.aio` and `rank_results.aio_cited_url` from the latest completed rank check. No second SERP store. AI Mode is a non-goal. |
| 2. LLM prompt panel | `aeo_prompts` + monthly `llmResponses` for ChatGPT, Perplexity, Gemini, and Claude. Grok uses the mock hasher. Google AIO uses the M1 fields when they exist. |
| 3. LLM mention volume | `llmMentions` for ChatGPT (`chat_gpt`) and Google AIO (`google`). The other four engines roll up the prompt results from the same check. |
| 4. On-site AEO readiness | Eight explicit issue codes on the owned audit. |
| 5. Fix loop | The checklist links to the Audit tab. No new apply path. |

## Competitor list

No new project columns. Mention share uses `rank_competitor_domains`, already capped at 3 and edited on the Ranks page. The AEO page reads that list and does not write it.

Domains equal to the primary domain are dropped. Order is the saved order. An empty list means the brand share is 100% when the brand mention count is greater than 0, and 0% when the count is 0.

The brand token used in text matching is the first label of `primary_domain`, lowercased. `riverbend.example` → `riverbend`. The project display name is not the brand token. "Riverbend (demo)" is not compared to schema names or answer text.

## Tables

### `aeo_prompts`

One row per saved prompt.

| Column | Notes |
| --- | --- |
| `id` | uuid |
| `project_id` | fk `projects`, cascade delete |
| `text` | trimmed, internal whitespace collapsed, 1–500 characters (the DataForSEO `user_prompt` limit) |
| `intent` | null, or `informational` \| `commercial` \| `transactional` \| `navigational` |
| `active` | boolean, default true. Inactive rows are kept and are not sent |
| `created_at` | timestamptz |

Unique `(project_id, text)` using the lowercased text. At most 40 rows per project, active and inactive together.

Replacing the set keeps rows whose lowercased text still matches and deletes the rest. `aeo_results.prompt_id` is `ON DELETE SET NULL` so a prior month survives an edit. Display text is denormalized on the result.

Saving rejects an empty text, a text over 500 characters, a duplicate, an unknown intent, or a 41st row, and leaves the stored set unchanged.

### `aeo_checks`

One monthly run for one project.

| Column | Notes |
| --- | --- |
| `id` | uuid |
| `project_id` | fk, cascade |
| `status` | `running` \| `completed` \| `failed` |
| `mode` | `mock` \| `live` |
| `prompt_count` | active prompts considered |
| `cost_usd` | vendor cost summed for the run; `0` in mock |
| `error` | null on success |
| `started_at` / `finished_at` | timestamptz |

A project with no active prompts is skipped. It does not insert a check.

If the latest **completed** check finished less than 30 days before `now`, the job skips unless the caller passes `force`. The schedule route refuses `force` while DataForSEO mode is live, matching ranks, so a cron cannot double-spend. The on-demand button does not send `force`. The demo seed writes two completed checks 30 days apart by calling the runner at those timestamps. Exactly 30 days is old enough to run. A shorter gap skips.

### `aeo_results`

One row per active prompt × engine for one check. Engine order is fixed: `chatgpt`, `perplexity`, `gemini`, `google_aio`, `claude`, `grok`.

| Column | Notes |
| --- | --- |
| `id` | uuid |
| `project_id` | fk, cascade |
| `check_id` | fk `aeo_checks`, cascade |
| `prompt_id` | fk `aeo_prompts`, `ON DELETE SET NULL`, nullable |
| `prompt` | denormalized text |
| `engine` | one of the six ids |
| `origin` | `live` \| `mock` \| `rank_aio` |
| `mentioned` | boolean |
| `cited_url` | text or null |
| `rank_in_answer` | integer or null. Mock values are 1–5. Live values are the 1-based citation index |
| `competitors_named` | jsonb string array. Subset of `rank_competitor_domains`, saved order |
| `excerpt` | text or null, at most 240 characters |

Unique `(check_id, prompt, engine)` using the lowercased prompt.

### `aeo_mention_snapshots`

One row per engine for one check.

| Column | Notes |
| --- | --- |
| `id` | uuid |
| `project_id` | fk, cascade |
| `check_id` | fk `aeo_checks`, cascade |
| `engine` | one of the six ids |
| `origin` | `vendor` \| `derived` |
| `mention_count` | integer. Brand mentions for that engine |
| `competitors` | jsonb array of `{ domain, mentionCount }` in saved rank-competitor order |

Unique `(check_id, engine)`. Share of voice is computed when the page and the tests read the row. It is not a second stored definition.

Vendor snapshots exist only for `chatgpt` and `google_aio`, and only when the check mode is live. Every other snapshot is derived from that check's `aeo_results`. A live ChatGPT snapshot can disagree with the ChatGPT prompt rows: the prompt panel is the saved prompt set, and the vendor count is DataForSEO's broader mention index. The page shows both and does not blend them.

## LLM client

`DataForSeoClient.llmResponses` and `DataForSeoClient.llmMentions`.

```ts
type AeoEngine = "chatgpt" | "perplexity" | "gemini" | "google_aio" | "claude" | "grok";

type LlmResponseTask = {
  engine: "chatgpt" | "perplexity" | "gemini" | "claude";
  user_prompt: string;
};

type LlmMentionsTask = {
  platform: "chat_gpt" | "google";
  location_code: number;
  language_code: string;
  targets: Array<{ key: string; domain: string }>;
};
```

- **misconfigured:** throw `VendorError`. No network call.
- **mock:** return the mock envelope below. Cost field is `0`. `llmMentions` in mock mode is not used by the runner. Mock snapshots are derived from results.
- **live:** one POST, one attempt, no paid retry, fail closed without credentials, same as the SERP client. Timeout 120 seconds. Labs and SERP stay at 60 seconds. Do not require live credentials for demo or CI.

Live response URLs, from the DataForSEO LLM Responses docs:

| Engine | URL | `model_name` |
| --- | --- | --- |
| `chatgpt` | `https://api.dataforseo.com/v3/ai_optimization/chat_gpt/llm_responses/live` | `gpt-4.1-mini` |
| `gemini` | `https://api.dataforseo.com/v3/ai_optimization/gemini/llm_responses/live` | `gemini-2.5-flash` |
| `perplexity` | `https://api.dataforseo.com/v3/ai_optimization/perplexity/llm_responses/live` | `sonar` |
| `claude` | `https://api.dataforseo.com/v3/ai_optimization/claude/llm_responses/live` | `claude-opus-4-0` |

`claude-opus-4-0` is the basic name the Claude live doc says resolves to a dated snapshot. DataForSEO does not document a Grok LLM Responses model, so the runner never calls one.

Shared live body fields: `user_prompt`, `model_name`, `max_output_tokens` 512, `temperature` 0.2, `web_search_country_iso_code` `US`. ChatGPT, Gemini, and Claude also send `web_search: true`. Perplexity's Sonar models search by default, and that endpoint has no `web_search` field, so the client omits it. Do not send `top_p` (it conflicts with `temperature`). Do not send a system message or a message chain.

Live mention URLs:

- Two or more targets (primary plus at least one competitor): `POST https://api.dataforseo.com/v3/ai_optimization/llm_mentions/multi_target_metrics/live`
- Primary only: `POST https://api.dataforseo.com/v3/ai_optimization/llm_mentions/aggregated_metrics/live`

Each target is `{ domain, search_filter: "include", include_subdomains: true }`. Keys are `primary` and the competitor domain. `platform` is `chat_gpt` or `google`. `location_code` and `language_code` are the project's. ChatGPT mention data at the vendor is United States / English. This client still sends the project values. A vendor error fails the check.

The runner calls mentions only in live mode, and only for those two platforms. Perplexity, Gemini, Claude, and Grok snapshots are derived.

### Google AIO prompt rows

`google_aio` never calls `llmResponses`.

Take the latest completed rank check with `finished_at` less than or equal to the AEO check's `started_at`. Keep primary-role rows with `aio` true. Collapse to one row per keyword, preferring `desktop` over `mobile`. Sort by keyword.

When that list is empty, every `google_aio` result uses the mock hasher and `origin = mock`.

When it is not empty, prompts are sorted by `created_at`, then `id`. Prompt index `i` uses AIO row `i % list.length`:

- `cited_url` = `aio_cited_url` (null stays null)
- `mentioned` = the cited host equals the primary domain (lowercase, leading `www.` removed)
- `rank_in_answer` = 1 when mentioned, else null. M1 stores the first citation only, so a brand citation is position 1
- `competitors_named` = the rank competitor whose host equals the cited host, or `[]`
- `excerpt` = null
- `origin` = `rank_aio`

A cited host of `example.com` (the M1 mock fallback when the primary domain is outside the top 10) is not the brand and not a competitor.

### Mock algorithm

Use the M1 `hash32` (FNV-1a 32-bit, offset `2166136261`, prime `16777619`, `Math.imul`, then `>>> 0`). Do not add a second hash.

`monthStamp` is the first UTC day of the check, `YYYY-MM-DD`. The prompt slug is the M1 `keywordSlug` of the prompt text.

```text
key  = `${domain}|${prompt}|${engine}|${monthStamp}`
hash = hash32(key)
mentioned = (hash % 3) !== 0
citedOwn  = mentioned && (hash % 2) === 0
citedOther = !citedOwn && (hash % 5) === 0
rank = mentioned ? (hash % 5) + 1 : null
named = competitors.filter((_, i) => ((hash >> (i + 1)) & 1) === 1)
```

The `>>` is JavaScript's signed shift, which is what the pinned vectors use.

`cited_url` is `https://${domain}/${slug}` when `citedOwn`. When `citedOther` and the competitor list is non-empty, it is `https://${competitors[hash % competitors.length]}/${slug}`, and that host is included in `competitors_named` if the bit filter missed it. Otherwise `cited_url` is null. `origin` is `mock`.

When `mentioned` is true, `excerpt` is `` `${domain} is named in the answer for ${prompt}.` `` cut at 240 characters. Otherwise null.

The same inputs always return the same row. A different month moves it.

Pinned vectors for `riverbend.example` and prompt `Where can I buy a fresh apple pie near me?`, competitors `homeschoolhive.example`, `piedough.example`, `crustlab.example`:

| Month | Engine | Mentioned | Rank | Cited host | Competitors named |
| --- | --- | --- | --- | --- | --- |
| 2026-09-01 | `chatgpt` | yes | 1 | `piedough.example` | `piedough.example`, `crustlab.example` |
| 2026-10-01 | `chatgpt` | yes | 5 | none | `homeschoolhive.example`, `piedough.example` |
| 2026-10-01 | `grok` | yes | 5 | none | `homeschoolhive.example` |
| 2026-10-01 | `google_aio` | no | null | `homeschoolhive.example` | all three, saved order |

Own-domain citation pin: prompt `Is homemade pie better than a bakery pie?`, engine `chatgpt`, month `2026-10-01` → mentioned yes, rank 5, cited `https://riverbend.example/is-homemade-pie-better-than-a-bakery-pie`, competitors named `crustlab.example`.

October hasher totals for the eight Riverbend seed prompts × all six engines (48 rows), used when `google_aio` is not synthesized: 32 mentioned, 12 cited on the primary host, all 6 engines mention the brand at least once. Derived ChatGPT snapshot for that set: brand `5`, competitors `4`, `5`, `4` in saved order.

The mock payload uses the DataForSEO envelope (`status_code` 20000, `cost` 0, `tasks[0].result[0]`). The message item's section `text` is the excerpt, or empty when there is none. Annotations are the cited URL when one exists, then one `{ url }` for each named competitor not already included, in saved order. The same message item carries `mock_mentioned`, `mock_rank`, `mock_cited_url`, `mock_competitors`, and `mock_excerpt` copied from the hasher. `mock_cited_url` and `mock_rank` may be null. Live payloads omit `mock_mentioned`.

When `mock_mentioned` is present, the normalizer stores those five fields and does not recompute them. A named competitor with a null citation stays null. A mock rank of 5 stays 5. Live items omit the field and use the rules below.

### Live response normalizer

Concatenate `text` sections on items with `type = message`. Annotations are objects with a `url` on those sections.

- **mentioned:** the brand token is a whole word in the lowercased text (`[^a-z0-9]` boundaries), or any annotation host equals the primary domain.
- **cited_url:** the first annotation whose host is the primary domain. If the brand is not cited, the first annotation URL. If there are no annotations, null.
- **rank_in_answer:** 1-based index of the first primary-domain annotation. Null when the brand is not cited, including a text-only mention.
- **competitors_named:** rank competitors, saved order, whose host is an annotation host or whose first label is a whole word in the text.
- **excerpt:** the message text cut at 240 characters, or null when it is empty.

Host compare is lowercase and strips a leading `www.`. The runner sets `origin`: `live` on a live response, `mock` on the hasher, `rank_aio` on M1 synthesis. The normalizer does not set `origin`.

### Mention counts

**Derived** (`origin = derived`): `mention_count` is the number of results for that engine with `mentioned` true. A competitor's `mentionCount` is the number of results whose `competitors_named` contains that domain. One prompt may increment the brand and more than one competitor.

**Vendor** (`origin = vendor`): read `mentions` from the platform group whose `key` is the requested platform (`chat_gpt` or `google`). On `multi_target_metrics`, that group is under `tasks[0].result[0].items[]` matched by `key` (`primary` or the domain). On `aggregated_metrics`, it is under `tasks[0].result[0].total.platform[]`, and the competitor array is empty. A missing group is count 0. Ignore `ai_search_volume`.

**Share of voice** for a domain:

```text
100 * domainMentions / (brandMentions + sum(competitor mention counts))
```

If the denominator is 0, every domain is 0%. Order: primary first, then competitors in saved order.

## Mention rate, citation rate, readiness

Latest completed AEO check. `slots` is `prompt_count × 6`. Zero slots → both rates null, shown as an em dash.

**Mention rate %**

```text
100 * (results with mentioned) / slots
```

**Engines covering the brand:** how many of the six engines have at least one mentioned result. Integer 0–6.

**Citation rate %**

```text
100 * (results whose cited host equals the primary domain) / slots
```

A competitor citation does not count. Round displayed percents to one decimal. Tests use exact division.

**Rank delta vs the previous completed check:** match on lowercased prompt + engine. Delta is `previousRank - currentRank` after treating null as 6 (one worse than the mock maximum of 5). Positive means the rank in the answer improved. If the previous check has no matching row, delta is null. The win badge is the existing one, used when delta is greater than 0.

**Mention-count delta:** current snapshot count minus the previous check's snapshot for the same engine. Null when the previous check has no snapshot for that engine.

**AEO readiness** is computed from the latest completed audit. It is not stored on `audit_runs`. No completed audit → null.

Eight codes, one point each. Severity and page count do not weight the score. A code passes when the latest completed run has zero issues with that code in status `open`. `resolved` and `ignored` pass. 

```text
100 * passedCodes / 8
```

## Crawler AEO readiness

Extend the owned audit. Do not add a parallel crawl. The crawl already fetches `robots.txt`. It also fetches `https://{domain}/llms.txt` once. That request is not a crawled page, does not enter the page cap, and is not parsed as HTML.

`evaluateAudit` receives the robots body and the llms.txt status and body. Existing codes stay in force and stay out of the readiness denominator: `missing_jsonld`, `invalid_jsonld`, `faq_without_schema`, `howto_without_schema`, `unclear_answer_block`. The new codes use category `aeo`. None of them are CMS-fixable.

Schema presence uses the existing JSON-LD walker. A block with a parse error does not count. Types are case-insensitive. `@graph` counts.

| Code | Severity | When it fires | URL |
| --- | --- | --- | --- |
| `schema_org` | high | No indexable page has `Organization`, `Corporation`, or `OnlineStore`. `LocalBusiness` does not satisfy this code | homepage |
| `schema_faq` | medium | No indexable page has `FAQPage` | homepage |
| `schema_product` | low | No indexable page has `Product` or `ProductGroup` | homepage |
| `schema_localbusiness` | medium | No indexable page has `LocalBusiness`, `Bakery`, `FoodEstablishment`, `Store`, or `Restaurant` | homepage |
| `robots_ai_bots` | high | Any bot below is disallowed for `https://{domain}/` | `https://{domain}/robots.txt` |
| `llms_txt_missing` | medium | Status is not 200, or the trimmed body is empty, or the fetch threw | `https://{domain}/llms.txt` |
| `answer_first_heading` | medium | An indexable page has `wordCount >= 150`, and it has no H2 or its first paragraph is longer than 40 words. It passes when `wordCount < 150`, or when there is at least one H2 and `leadWords <= 40` | that page |
| `entity_inconsistency` | medium | Two or more distinct Organization or LocalBusiness `name` values, or at least one such name and none contains the brand token as a whole word | homepage |

One issue per site-level code. `answer_first_heading` is one issue per failing page. Homepage means the crawled homepage final URL, or `https://{domain}/` when the homepage was not crawled.

Bot tokens, in this order: `GPTBot`, `OAI-SearchBot`, `PerplexityBot`, `Google-Extended`, `ClaudeBot`. Grok has no token in this check. A bot is blocked when `parseRobots(body, token).isAllowed(homepage)` is false, which already lets a specific group win over `User-agent: *`. Evidence lists the blocked tokens in the order above, for example `GPTBot is disallowed for /.` A missing robots file (HTTP 400 or higher) is a pass. A thrown fetch is medium, not high, with evidence `robots.txt could not be fetched.`

`answer_first_heading` message: `Page does not lead with a short answer heading.` Evidence: `{leadWords} words in the first paragraph and {n} H2 headings.` This code can fire on the same page as `unclear_answer_block`. Both are kept. Only `answer_first_heading` affects the score.

Entity names are trimmed, whitespace-collapsed, and casefolded. The closed type list for names is the Organization list plus the LocalBusiness list above.

### Fixture contract

`createFixtureFetcher` gains two edits so the codes are reachable from the demo HTML:

- `robots.txt` adds a group `User-agent: GPTBot` / `Disallow: /`. The audit user-agent group is unchanged, so the crawl still fetches the same pages.
- `/about` includes JSON-LD `@type` `Organization`, `name` `Valley Pies`. The homepage Organization stays `Riverbend`.

On `riverbend.example` that fixture passes only `schema_org`. The other seven codes fail. `schema_faq`, `schema_product`, and `schema_localbusiness` fail because those types are absent. `robots_ai_bots` fails on GPTBot. `llms_txt_missing` fails because the fixture returns 404. `answer_first_heading` fails on `/` (180-word lead, even with two H2s). `entity_inconsistency` fails because `Riverbend` and `Valley Pies` both appear. Readiness is `100 * 1 / 8` = 12.5.

## Spend

Pre-flight estimate, rounded to 1e-6 USD. A guard, not an invoice. The ledger stores vendor `cost`.

| Call | Guard |
| --- | --- |
| ChatGPT, Gemini, or Perplexity response | `$0.03` (the ChatGPT live-doc example is `$0.029631`) |
| Claude response | `$0.12` (4× that example, because the pinned model is the documented Opus-class name) |
| One mention call, either endpoint | `$0.11` (the multi-target example cost is `$0.101`) |
| Grok row, Google AIO prompt row, derived snapshot | `$0` |

A full live check of 40 active prompts is `$0.03 × 40 × 3 + $0.12 × 40 + $0.11 × 2` = `$8.62`. The default `$6` project budget cannot cover that on top of a cold research snapshot, and cannot cover it alone. Riverbend's `$40` budget can. Every check computes this estimate. The hard stop runs only when mode is live. Mock success records `$0`. This build does not change project budgets.

Before any live call, sum the estimate for the whole project check and run the existing budget hard stop. A stop records one ledger row (`budgetBlocked`, cost 0, endpoint `aeo.llm_responses`, `estimatedCostUsd` = the whole-check estimate) and fails the check. No vendor calls.

- **Live success:** two `api_spend` rows. `aeo.llm_responses` sums the response `cost` fields. `aeo.llm_mentions` sums the mention `cost` fields. `source = live`.
- **Mock success:** the same two rows, `source = mock`, `costUsd = 0`. Month mock spend stays 0.
- **Skip** (fresh check, or no active prompts): no ledger row.
- **Vendor failure:** no result rows and no snapshots. One `$0` ledger row on `aeo.llm_responses` with `error`. Calls that already returned are not replayed and are not stored as a partial cost. Same failure shape as a rank check.

`aeo.llm_responses` and `aeo.llm_mentions` are spend endpoints only. They are not Labs cache endpoints and are not added to the Labs `post()` path map.

## Jobs

`POST /api/schedule/aeo`

- Auth: `authorizeSchedule`. Empty secret → 503. Bad bearer → 401.
- Misconfigured DataForSEO mode → 503, same as ranks, before any check is inserted.
- Body: same parser as research, audits, and ranks (`offset`, `limit` 1–5, optional `projectId` / `projectIds`).
- `force: true` while mode is live → 400. Error: `force is refused while DataForSEO is live. The monthly AEO job waits 30 days so a cron cannot pull the same prompts twice.`
- Walks projects in id order. Response includes `ran`, `skipped`, `failed`, `promptCount`, `costUsd`, `durationMs`, and per-project status, plus the same `batch` object ranks return.
- Interval: 30 days (`AEO_SCHEDULE_INTERVAL_DAYS`).

Per project, in order: load active prompts, apply the 30-day skip, create the check, build every result (live responses, then Grok mock, then Google AIO synthesis or mock), then in live mode call mentions for `chat_gpt` and `google`. Insert results and snapshots only after every step has succeeded. Finish the check `completed`.

n8n workflow `n8n/monthly-aeo.workflow.json` mirrors weekly ranks: inactive, 80 pages of `limit: 1`, bearer placeholder, timeout 300s, concurrency 1. The trigger is 06:00 on the 1st of each month, the same schedule as the research refresh. The sticky note tells the operator not to send `force` and to leave `DATAFORSEO_MODE=mock`. Import notes are a short section in `docs/n8n-monthly-refresh.md`, next to the weekly rank section.

On-demand: the AEO page posts a server action that runs the same function for one project with `force: false`.

## Demo seed

`db:seed` keeps the Riverbend demo project. After the rank seed and the audit seed, when Riverbend has no completed AEO check:

- Eight active prompts, in this order: `Where can I buy a fresh apple pie near me?` (transactional), `What is the best pie shop for pecan pie?` (commercial), `How do I make a flaky pie crust?` (informational), `Which bakery delivers pumpkin pie?` (transactional), `Is homemade pie better than a bakery pie?` (commercial), `Who sells apple pie for a family dinner?` (commercial), `What pie shop has good reviews for crust?` (commercial), `Where should I order a pecan pie this week?` (transactional).
- Two mock checks. The later timestamp is 12:00 UTC on the first day of the current month. The earlier timestamp is exactly 30 days before that. The runner is called at those instants with `DATAFORSEO_MODE=mock`. Exactly 30 days is outside the skip window, so the second call does not need `force`.
- Mention snapshots derived from those results, using the rank competitors the rank seed already saved (`homeschoolhive.example`, `piedough.example`, `crustlab.example`). The AEO seed does not rewrite that list.
- An audit that contains the eight AEO codes. The existing seed already runs one mock audit when none exists. If the latest completed audit has none of the eight codes, run one more mock audit (`AUDIT_MODE=mock`, `AUDIT_PLAYWRIGHT=0`) so a database seeded before this build still shows the checklist. Do not crawl when those codes are already present.

No network calls. Google AIO rows use `rank_aio` when a completed rank check is already finished at or before the AEO timestamp, and the hasher otherwise. Unit tests that pin the October hasher totals call the hasher directly. They do not read the seed clock.

## UI

Project nav gains an **AEO** tab (`/projects/[id]/aeo`) immediately after Ranks and before Audit. It is not inside the research subnav. The shell already keeps the path suffix when switching projects.

The page uses the existing dark shell: `KpiStrip` + `Stat`, `EmptyState` (BMP mark), badges, `data-table` (160ms row fade, disabled under `prefers-reduced-motion`). The project layout already supplies `PageHeader`. Do not invent a second visual system. Do not add a chart library. Mention volume and competitor share reuse the Ranks share-of-voice cards. Each engine card shows the brand count, and a bar whose width is that count divided by the largest brand count on the check (the largest is 100% width). Share cards under each engine show the primary domain and up to 3 competitors.

When there is no completed check, `EmptyState` explains that a monthly check has not run. The prompt editor is still on the page. Mention rate, engines covering the brand, and citation rate render as em dashes. Readiness does not wait for an AEO check.

When there is no completed audit, the readiness stat is an em dash and the checklist `EmptyState` links to the Audit tab.

When a check exists:

- KPI strip: mention rate %, engines covering the brand (0–6), AEO readiness score, citation rate %
- Prompt editor: up to 40 rows, text, optional intent, active checkbox. **Save prompts** replaces the set. **Run monthly check** calls the on-demand action. If the latest check is under 30 days old, the action returns a skip message and the table stays
- Results table: prompt, engine, mentioned, cited URL, rank in the answer, change vs the previous monthly check, competitors named. Sort by prompt, then the fixed engine order
- Mention volume cards per engine, with the count delta vs the previous check when that snapshot exists
- Competitor share of voice per engine
- Readiness checklist: one row per code, pass or fail, open count, worst open severity. Each row links to `/projects/[id]/audit`. The audit page has no code filter. This build does not add one
- A line for check time, mode (`mock` or `live`), prompt count, and cost

## Error handling

- Vendor failure: mark the check `failed`, store the error, write the `$0` ledger row, insert no results and no snapshots.
- Budget stop: no vendor call, check `failed` with the budget reason, ledger `budgetBlocked`.
- Unknown project on the schedule body: 404, same as audits and ranks.
- Prompt save validation: the form shows the existing error alert and does not write a partial set.
- Secrets stay server-side. The client bundle never receives DataForSEO credentials.

## Testing

Unit tests (memory stores, no Postgres required):

- Pinned mock rows, including the own-domain citation, and the October totals (32/48 mentioned, 12/48 cited on the primary host, 6 engines).
- Mention rate, citation rate, rank delta (null → 6), and derived share (`5 / 18` for the October ChatGPT snapshot).
- Google AIO synthesis: a rank row with `aio` and `aio_cited_url` on the primary host becomes `origin = rank_aio`, mentioned, rank 1. A cited competitor becomes mentioned false and `competitors_named` of that domain. No AIO rows → the hasher.
- Mock run writes a completed check, 6 × prompt results, and six derived snapshots, logs `$0` on both spend endpoints, skips inside 30 days, and runs again once the interval has passed.
- No active prompts → skipped, no check, no spend.
- Schedule handler rejects a bad bearer and does not touch stores. `force: true` with live mode returns 400 and does not run.
- Live client posts each billable engine once per active prompt, posts mention calls for `chat_gpt` and `google`, records vendor cost, and does not call when the budget cannot cover the estimate. Grok and Google AIO prompt rows make no HTTP call.
- Crawler codes on the Riverbend fixture HTML: the seven failures and the `schema_org` pass above. Readiness is 12.5. Marking every open issue of one failing code as `ignored` raises the score by `100 / 8`.
- Existing audit codes still fire on that fixture (`faq_without_schema`, `unclear_answer_block`, and the current technical and on-page codes).

`npm test`, `npm run typecheck`, and `npm run build` pass. Postgres integration tests stay skippable when local Postgres is down. The new migration applies when they run.

## Out of scope reminder

Live flag flip, M10 AEO report sections, LiveConnect, Semrush AI Visibility import, draft scoring, map and local AEO, the Google AI Mode SERP endpoint, AI keyword volume, sentiment, a Kinsta integration, and CMS apply for the new audit codes.
