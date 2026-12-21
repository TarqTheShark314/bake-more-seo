# M8 Content Brief + Draft Scoring — Design Spec

**Date:** 2026-11-02
**Status:** Approved (product owner). Approach A: one Research → Content page with Generate and Paste score. Implement mock-first.
**Owner:** Bake More Pies SEO platform
**Source:** Semrush cutoff plan v2, M8 row and N15, plus the approved decisions for this build. One implementation ships the brief and the draft score together.

The cutoff file `docs/superpowers/specs/2026-10-28-semrush-cutoff-v2.md` says "Draft-scoring is v2" on the M8 row. This spec replaces that sentence. Brief and draft scoring both ship in v1. N15 (the Google Docs and WordPress plugins) stays deferred.

## Goal

Staff can, inside seo-platform and without Semrush, generate a content brief for one keyword and score a pasted draft against that saved brief.

The demo must be clickable with `DATAFORSEO_MODE=mock`. Do not change that env var, and do not flip it to live. The content SERP, the rival HTML, and the brief enrichment each have a mock fixture. Scoring does not read `DATAFORSEO_MODE` and does not call DataForSEO.

## Non-goals

- Flipping `DATAFORSEO_MODE`, editing the `DATAFORSEO_MODE` line in `.env` / `.env.example`, or changing `resolveDataForSeoConfig`. Unset mode with credentials still means live. This build assumes the deployed env stays `mock`.
- Adding the content SERP, the HTML fetch, or the LLM call to `planProjectRefresh`. The monthly research plan stays the five Labs endpoints it has today. Briefs are on demand.
- Any edit under `src/lib/audits/`, the audit route, the audit page, or `AUDIT_MODE`. Rival HTML is a new fetcher. It does not import the audit crawler, Playwright, or `AUDIT_USER_AGENT`.
- Google Docs plugin, WordPress plugin, and any in-editor add-on (cutoff N15).
- Backlink outreach list, originality or plagiarism, a tone-of-voice score, live-as-you-type scoring, and AI Compose or Rephrase.
- A mobile SERP, a device picker, and a second Labs call (`keyword_ideas`, `related_keywords`, or OnPage `content_parsing`) inside the brief.
- DataForSEO, an LLM call, or an `api_spend` row on the score path.
- An n8n schedule, a schedule route, or an M10 report section for briefs.
- Briefs on the Prospects system project.
- Deleting briefs, CSV export, storing rival HTML, and rendering rival JavaScript.
- An art-bot branding pass. See Follow-up. This feature uses the classes that already exist. It does not add rules to `globals.css` and does not change shared tokens, the sidebar, or other tabs.
- Rank-tracker changes. `serpOrganic` stays depth 100, uncached, and on the spend id `serp.google_organic`.

## Decisions locked

| Question | Decision |
| --- | --- |
| Where does the feature live? | Research → Content, route `/projects/[id]/content`. One page. Generate on top, paste score below. |
| What is v1? | Brief and draft scoring together. Scoring is not a later milestone. |
| What feeds the brief? | One desktop SERP, depth 10, through `runCachedQuery`, then HTML for those URLs, then an LLM overlay on a deterministic skeleton. |
| What does scoring compare? | The pasted title, meta, and body against the selected saved brief. No Docs or WordPress plugin. |
| Which score axes? | SEO (keyword coverage and one stuffing warning) and Readability (Flesch, length versus target, title and meta checks). Overall is `0.6 × SEO + 0.4 × Readability`, rounded, 0–100. Tone and originality are later. |
| Where is it stored? | `content_briefs` and `content_draft_scores`. Stored draft text is capped. |
| What if SERP, fetch, or the LLM fails? | SERP and fetch fail soft. An LLM failure still saves the skeleton and marks the brief incomplete. |
| How long may generate run? | The Content page exports `maxDuration = 60`. The content SERP timeout is 20 seconds. No DataForSEO call on score. |
| What stays mock? | `DATAFORSEO_MODE` stays `mock`. Mock mode does not call DataForSEO or the LLM host. |

## Users and scale

Agency operators, one client and one keyword at a time. The cutoff examples are blog programs such as ATIC and Jerger.

A cold brief is one SERP. The guard is `$0.002`. HTML fetch and the LLM are outside `api_spend`. A cache hit on the same keyword, market, and device is `$0` and still runs fetch plus the LLM. Scoring is local.

No monthly job. Do not raise the research schedule route above 300.

## Architecture

```text
Research → Content
        │
        ▼
  generateContentBriefAction
        │
        ├── runCachedQuery  endpoint serp.content_top10
        │         └── DataForSeoClient.serpContentTop10
        │               live: /v3/serp/google/organic/live/advanced  depth 10
        │               mock: buildMockContentSerp
        │
        ├── fetch rival HTML (new module, not the audit crawler)
        │
        ├── deterministic skeleton
        │
        └── LLM overlay (mock fixture while DATAFORSEO_MODE=mock)
                    │
                    ▼
              content_briefs

  scoreContentDraftAction
        │
        └── pure score against the saved brief
                    │
                    ▼
              content_draft_scores
              (draft text capped; no DataForSEO; no LLM; no api_spend)
```

The Content page reads `content_briefs` and `content_draft_scores`. It does not call `loadLatest` or `selectPanelEntry` for `serp.content_top10`. Those helpers reopen Labs panels. A content SERP has no `target` field, so it would look like an unscoped keyword lookup.

## How cutoff M8 maps

| Cutoff item | This build |
| --- | --- |
| SEO Content Template | Keyword in → saved brief with the fields in Brief fields. |
| SEO Writing Assistant score | Paste score on the same page, two axes, overall 0–100. |
| Docs / WP plugins (N15) | Out of scope. |
| Topic Research (N6) | Not a separate tool. PAA questions and related terms from the top 10 are the ideation this brief carries. |

## What already exists

Do not rebuild these.

- Research subtabs Overview, Domain, Keywords, Competitors in `src/components/project-nav.tsx`. `/keywords`, `/domain`, and `/competitors` are Research paths. `/content` is not, yet.
- `runCachedQuery` in `src/lib/research/run-query.ts`. Cache key, monthly budget, one vendor attempt, last-good cache on vendor error, `api_spend` row.
- `DataForSeoClient.serpOrganic` for rank checks. Depth 100. Mock is `buildMockSerp`. Spend id `serp.google_organic` is not an `EndpointId` and is not written to `api_cache`. Leave that path alone.
- `DataForSeoClient.post` and `PATHS` for Labs only. `postJson` defaults to a 60 second timeout. `LLM_TIMEOUT_MS` is 120 seconds and belongs to AEO. Do not change either default.
- `ENDPOINTS`, `CACHE_TTL_MS`, and `endpointLabel` in `src/lib/cache/ttl.ts`. Latest migration file is `drizzle/0005_research_partials.sql`.
- `cheerio` is already a dependency. Do not add an npm package. The LLM call is `fetch` to a chat-completions URL.
- Shell classes already in `src/app/globals.css`: `.card`, `.badge`, `.meter`, `.alert`, `.section-title`, `.data-table`, `.empty`. `.meter` is a bar whose inner `span` is the fill. It is unused in components today. Reuse it. Do not add CSS rules for this feature.
- Project layout already supplies the page header. The Content page does not invent a second header.
- Prospects is `system_key = prospects`. `clientProjectError` already blocks edit and delete. Content actions get their own refusal.

## SERP top 10

Add endpoint id `serp.content_top10` to `ENDPOINTS`, so it is an `EndpointId` and `runCachedQuery` can cache it. Add it to `CACHE_TTL_MS` at 7 days and to `endpointLabel` as `Content SERP`.

Split the Labs id type out of that union. `PATHS` and `DataForSeoClient.post` and `buildMockPayload` accept the Labs ids only. Do not add a Labs path for the content SERP, and do not add a `buildMockPayload` case that could fall through. Content mock is `buildMockContentSerp`.

`estimateContentSerp()` returns `0.002`. That guard is not an invoice. It is one live-advanced SERP, higher than `estimateSerp` (the rank planner's standard-queue rate). Do not change `estimateSerp`. Mock fixtures set `cost` to `0.002`. `runCachedQuery` stores that number with `source = mock` on a cold mock run, the same way Labs fixtures do. A cache hit stores `$0`. Live mode stores the vendor `cost`. Rank checks still record mock cost as `$0` inside the rank runner. Do not copy that rule into the content path.

### Task

`serpContentTop10` sends this live task. Mock receives the same object and does not send it to the network.

```ts
{
  keyword: string;          // collapsed whitespace, lowercased for the cache key
  location_code: number;
  language_code: string;
  device: "desktop";
  depth: 10;
}
```

Live body also sets `os: "windows"`, matching `serpOrganic`. Timeout for this method only is 20 seconds, passed into `postJson`. Depth on `serpOrganic` stays 100.

Cache params are that task object. Two casings of the same keyword share one cache row because the keyword in the task is lowercased. The brief row stores the keyword as the operator typed it, after trim and whitespace collapse.

### Normalized rows

`ContentOrganicRow`:

| Field | Source |
| --- | --- |
| `rank` | `rank_group` |
| `url` | `url` |
| `title` | `title`, or null |
| `description` | `description`, or null |

Keep items with `type === "organic"`, a numeric `rank_group` from 1 to 10, and a non-empty `url`. Sort by `rank` ascending, then `url` ascending. Keep 10. `meta.totalCount` and `meta.itemsCount` are that kept length.

`meta.paa` is a new optional `string[]` on `ResultMeta`. From each `people_also_ask` item, read nested `items[].title` in order. Trim, drop empties, keep 8. Other SERP types are ignored. AI Overview stays on the rank and AEO paths.

A missing organic list normalizes to zero rows and `paa: []`. It is not a thrown error.

### Mock fixture

`buildMockContentSerp` is used only for this endpoint. When the lowercased keyword is `apple pie`, the titles, headings, and bodies below are literal. For every other keyword, replace the phrase `apple pie` case-insensitively in those strings with the typed keyword, then run the same pipeline. Tests pin `apple pie` only.

Ten organic results, ranks 1 through 10, `device` desktop, `depth` 10. Descriptions are the title plus a period. URLs:

| Rank | URL | Title |
| --- | --- | --- |
| 1 | `https://content.example/apple-pie-recipe` | Apple Pie Recipe |
| 2 | `https://content.example/best-apple-pie` | Best Apple Pie |
| 3 | `https://content.example/apple-pie-filling` | Apple Pie Filling |
| 4 | `https://content.example/dutch-apple-pie` | Dutch Apple Pie |
| 5 | `https://content.example/apple-pie-spice` | Apple Pie Spice |
| 6 | `https://content.example/how-to-make-apple-pie` | How to Make Apple Pie |
| 7 | `https://content.example/apple-pie-crust` | Apple Pie Crust |
| 8 | `https://content.example/easy-apple-pie` | Easy Apple Pie |
| 9 | `https://content.example/apple-pie-bars` | Apple Pie Bars |
| 10 | `https://content.example/apple-pie-vs-pecan-pie` | Apple Pie vs Pecan Pie |

PAA titles, in order:

1. How long do you bake apple pie?
2. What apples are best for apple pie?
3. How do you keep apple pie from getting soggy?
4. Can you freeze apple pie?

Raw shape follows the rank mock envelope (`status_code` 20000, one task, `cost` 0.002) with items: one `people_also_ask` whose `items` are `{ type: "people_also_ask_element", title }`, then the ten organic items `{ type: "organic", rank_group, url, title, description, domain: "content.example" }`.

## Rival HTML

New module `src/lib/content/fetch-rivals.ts`. One exported function returns one result per input URL, in order, and does not throw.

```ts
type FetchedRival = {
  url: string;
  fetchStatus: "ok" | "failed";
  title: string | null;
  h2: string[];
  h3: string[];
  visibleText: string;
};
```

Mock mode (`resolveDataForSeoConfig` mode `mock`) never calls `fetch`. A URL whose path is one of the ten fixture paths returns the fixture. Any other URL is `failed` with empty fields.

Live mode:

- Protocol `http:` or `https:` only.
- Before the request and before every redirect hop, reject the host when it is `localhost`, ends with `.localhost` or `.local`, or is an IP literal in `0.0.0.0/8`, `10.0.0.0/8`, `127.0.0.0/8`, `169.254.0.0/16`, `172.16.0.0/12`, `192.168.0.0/16`, `100.64.0.0/10`, `::1`, `fc00::/7`, or `fe80::/10`. Resolve the hostname with DNS and reject the URL when any address falls in those ranges.
- Timeout 8 seconds for the whole redirect chain. At most 3 redirects. At most 4 fetches in flight. Read at most 500_000 bytes.
- User-Agent `BakeMorePies-ContentBrief/1.0`.
- Status 200 and a content-type that is missing, contains `text/html`, or contains `application/xhtml+xml`: parse. Everything else: `failed`.
- Do not execute JavaScript.

Parse with `cheerio`. Remove `script`, `style`, `noscript`, `svg`, `nav`, `footer`, and `form`. `h2` and `h3` are those elements' trimmed text, document order, max 40 each. Visible text is the text of `h1`, `h2`, `h3`, `p`, and `li`, in order, joined with a newline. Do not pull `<title>` into the word count when an `h1` exists. The rival `title` stored on the brief is the parsed `<title>`, then the `h1`, then the SERP title, then null.

### Fixture HTML

For each pinned page the document is:

```html
<!DOCTYPE html>
<html><head><title>TITLE</title></head>
<body><h1>TITLE</h1><h2>H2A</h2><h2>H2B</h2><p>BODY</p></body></html>
```

| Title | H2A | H2B | Body |
| --- | --- | --- | --- |
| Apple Pie Recipe | Pie crust | Apple filling | Warm apples bake in a flaky crust until the filling sets and the top turns gold. Bakers rest the dough so the crust stays tender and the slices hold. A pinch of spice keeps the fruit bright without turning the pie too sweet. |
| Best Apple Pie | Pie crust | Baking time | The best apple pie uses firm apples and a hot oven. Bake until the crust is deep gold and the filling bubbles at the edge. Cool the pie before you slice so the juices thicken. |
| Apple Pie Filling | Apple filling | Pie spice | Cook the apple filling on the stove before it goes into the crust. Sugar and spice coat the fruit. The filling should be thick enough to sit on a spoon. |
| Dutch Apple Pie | Pie crust | Crumb topping | Dutch apple pie swaps a full top crust for a crumb topping. Butter and sugar bake into a crisp layer. The apples underneath stay soft and the base crust holds the juice. |
| Apple Pie Spice | Pie spice | Apple filling | Apple pie spice is a blend of cinnamon nutmeg and allspice. Use a light hand so the apples still taste like apples. Stir the spice into the filling and not into the crust. |
| How to Make Apple Pie | Pie crust | Baking time | Make the crust first and chill it. Toss the apples with sugar and spice. Bake the pie on a lower rack until the filling is bubbling and the crust is firm. |
| Apple Pie Crust | Pie crust | Butter crust | A butter crust needs cold fat and a quick mix. Add water a spoon at a time until the dough just holds. Roll it out and keep the edge even so the pie bakes flat. |
| Easy Apple Pie | Apple filling | Baking time | An easy apple pie starts with a ready crust and sliced apples. Mix the filling in one bowl. Bake until the top is gold and a knife slides into the fruit. |
| Apple Pie Bars | Pie crust | Shortbread base | Apple pie bars use a shortbread base instead of a round pan. Press the crust into the tin. Spread the apples on top and bake until the edges are crisp. |
| Apple Pie vs Pecan Pie | Apple filling | Pecan pie | Apple pie and pecan pie bake in the same dish but the filling is not the same. Apples need spice and a thick juice. Pecans need a sweet custard that sets as it cools. |

No `h3` in the fixtures.

## Text metrics

Words: split on whitespace, strip leading and trailing characters that are not ASCII letters or digits, drop empties.

Sentences: split on `[.!?]+`, trim, drop empties. Zero sentences counts as one sentence. Do not invent periods between headings.

Syllables, per word: take the letters, lowercase. Count runs of `[aeiouy]`. If the letters end in `e` and the count is greater than 1, subtract 1. Minimum 1 when the word has a letter. A word with no letter counts as 1.

Flesch Reading Ease:

```text
206.835 − 1.015 × (words / sentences) − 84.6 × (syllables / words)
```

Clamp to 0–100, then round with JavaScript `Math.round`. Zero words → null. Do not score a null page into the median.

Pinned visible-text results for `apple pie` (h1 + two h2s + paragraph):

| Title | Words | Flesch |
| --- | --- | --- |
| Apple Pie Recipe | 50 | 87 |
| Best Apple Pie | 42 | 88 |
| Apple Pie Filling | 37 | 91 |
| Dutch Apple Pie | 39 | 92 |
| Apple Pie Spice | 40 | 88 |
| How to Make Apple Pie | 40 | 94 |
| Easy Apple Pie | 38 | 85 |
| Apple Pie Crust | 42 | 96 |
| Apple Pie Bars | 37 | 94 |
| Apple Pie vs Pecan Pie | 43 | 92 |

Sorted word counts: 37, 37, 38, 39, 40, 40, 42, 42, 43, 50. Median of an even count is the average of the two central values: 40. Nearest 50 is `Math.round(40 / 50) × 50 = 50`. Clamp that to 300–2500. **Word-count target is 300.**

Sorted Flesch: 85, 87, 88, 88, 91, 92, 92, 94, 94, 96. Median 91.5, `Math.round` 92, clamp 30–80. **Flesch target is 80.**

The clamp is the product rule. A median taken from short fixture pages is not left at 50 or 92.

Median sample for words: rivals with `fetchStatus === "ok"` and `wordCount >= 1`. Median sample for Flesch: those same rivals whose Flesch is not null. Each median is independent. When a sample has fewer than 3 values, that target is the default: word count 1200, Flesch 60. Then the word-count default is already inside 300–2500 and the Flesch default is already inside 30–80, so the clamp changes nothing. The LLM does not change either target.

## Brief fields

Stored on every brief, including incomplete ones.

| Field | v1 rule |
| --- | --- |
| Target keyword | The typed keyword, trimmed, internal whitespace collapsed to one space. |
| Related keywords | Up to 12 phrases from the deterministic extractor, unless a valid LLM list replaces them. |
| Word-count target | Deterministic median, or 1200. Integer. |
| Flesch target | Deterministic median, or 60. Integer. |
| Outline | 4–8 items `{ h2, h3s }`. `h3s` length 0–3. |
| PAA | The SERP questions, max 8. The LLM does not edit this list. |
| Entities | Up to 8 short names. |
| FAQ | Up to 8 `{ question, answerAngle }`. `answerAngle` may be null on the skeleton. |
| Schema suggestion | `FAQPage` when the saved FAQ has at least 2 questions. Otherwise `none`. |
| Rival cards | Up to 10 `{ url, title, wordCount, flesch, fetchStatus }`. The card shows title, URL, word count, and fetch status. |
| Title tip | One string, max 200 characters. |
| Meta tip | One string, max 240 characters. |

### Related keywords

Stopwords, split on whitespace:

```text
a an the and or but if then else when while of to in on for with from by at as is are was were be been being it this that these those your our their you we they how what why who which into over under about than too very can will just not no yes do does did doing have has had its vs
```

Source text is each fetched page's title and each of its `h2` and `h3` strings, as separate fields. Do not join fields before taking bigrams. Do not read the body.

Tokens: lowercase, split on characters that are not ASCII letters or digits, drop length under 3, drop stopwords.

Per field, take those unigrams and the adjacent bigrams. Drop a unigram when it is a token of the target keyword. Drop a bigram when it equals the lowercased target keyword. Union the remaining terms within the page, then count document frequency across pages.

Keep terms with frequency at least 2 when at least two pages were fetched. Otherwise keep frequency at least 1. Then drop a unigram when a kept bigram contains it as a token and the unigram's frequency is less than or equal to that bigram's frequency. If that drop empties the list, restore the list from before the drop. Sort by frequency descending, then by character length descending, then by term ascending. Keep 12.

Pinned `apple pie` list, in order: `pie crust`, `apple filling`, `baking time`, `pie spice`.

### Skeleton

Outline, before the LLM:

1. PAA questions in order, trailing `?` removed, trimmed, max 4, as H2s with `h3s: []`.
2. Rival H2 strings by frequency descending, then text ascending. Skip a string that equals an H2 already chosen, case-insensitive. Stop at 6 H2s total.
3. If fewer than 4 H2s remain, append these until there are 4: `What {keyword} means`, `How to use {keyword}`, `Common mistakes`, `{keyword} FAQ`.

Entities, before the LLM: from titles only, sequences of 2 or 3 consecutive tokens that are capitalized in the source and are not the first token of that title. Drop a sequence whose lowercase text equals the target keyword or contains the target keyword's tokens as a contiguous slice. Document frequency at least 2. Sort by frequency descending, then text ascending. Keep 8. The `apple pie` titles produce none. The skeleton entity list is empty.

FAQ, before the LLM: one item per PAA question, max 8, `answerAngle: null`.

Title tip, before the LLM: `Use the target keyword near the start. Aim for 50–60 characters.`

Meta tip, before the LLM: `Use the target keyword once in the first 120 characters. Aim for 140–160 characters.`

Pinned `apple pie` skeleton H2s: `How long do you bake apple pie`, `What apples are best for apple pie`, `How do you keep apple pie from getting soggy`, `Can you freeze apple pie`, `Pie crust`, `Apple filling`.

## LLM overlay

The overlay may replace related keywords, the outline, entities, the FAQ, the title tip, and the meta tip. It does not replace the keyword, the two targets, PAA, or the rival rows.

Provider: OpenAI-compatible `POST {CONTENT_LLM_BASE_URL}/chat/completions`. Default base URL `https://api.openai.com/v1`. Default model `gpt-4.1-mini` via `CONTENT_LLM_MODEL`. Secret `CONTENT_LLM_API_KEY`. All three are server-side. Never `NEXT_PUBLIC_`. The implementation adds the three names to `.env.example` as blank or commented lines and does not change the `DATAFORSEO_MODE=mock` line.

While `DATAFORSEO_MODE` resolves to `mock`, do not read the key and do not call the host. Use the mock overlay below. A cold mock brief is `complete` for `apple pie`.

While mode is `live` and the key is empty, skip the network. `llm_error` is `CONTENT_LLM_API_KEY is empty.`

While mode is `live` and the key is set: one attempt, timeout 15 seconds, `temperature: 0`, `response_format: { type: "json_object" }`, `max_tokens: 1200`. Authorization is `Bearer` plus the key. The key is not logged. A non-2xx response fails the overlay. The stored error is `LLM HTTP {status}` and does not include the body.

System prompt, exact:

```text
You write an SEO content brief as JSON. Use only the supplied SERP titles, headings, and questions. Do not invent statistics. Return one JSON object with keys relatedKeywords, outline, entities, faq, titleTip, metaTip. No markdown.
```

User message: JSON with `keyword`, `paa`, `rivals` (url, title, h2, h3 only), and the skeleton's related keywords, outline, entities, and FAQ. Do not send rival body text. Do not send a draft.

### Valid overlay

| Key | Accept | On reject |
| --- | --- | --- |
| `relatedKeywords` | 1–12 strings, each trimmed, 2–80 characters, unique case-insensitively, none equal to the target | Keep the deterministic list. This rejection alone does not mark the brief incomplete. |
| `outline` | 4–8 items. `h2` 3–120 characters. `h3s` 0–3 items, each 3–120 characters. | Keep the skeleton outline. Mark incomplete. |
| `entities` | 0–8 strings, each 2–60 characters. | Keep the skeleton entities. Mark incomplete. |
| `faq` | 0–8 items. `question` 3–160 characters. `answerAngle` a string of 1–240 characters, or null. | Keep the skeleton FAQ. Mark incomplete. |
| `titleTip` | Non-empty, at most 200 characters. | Keep the skeleton tip. Mark incomplete. |
| `metaTip` | Non-empty, at most 240 characters. | Keep the skeleton tip. Mark incomplete. |

A thrown error, a timeout, or a body that is not a JSON object discards the whole overlay. `llm_error` is the error message with newlines removed, cut at 300 characters. When the failure is validation rather than a throw, `llm_error` is `LLM response failed validation.`

### Mock overlay

Pure function of the skeleton and the keyword:

- `relatedKeywords`: the deterministic list, which may be empty. Do not add the target keyword to fill an empty list. For `apple pie` the list is the four phrases above.
- `outline`: the skeleton outline. When it has at least one H2, set that first item's `h3s` to `["Oven temperature", "Doneness"]`.
- `entities`: `["Granny Smith", "Honeycrisp"]`.
- `faq`: the skeleton questions, each with `answerAngle` `Answer in two sentences using the rival pages.` When the skeleton FAQ is empty, one item: question `What should a reader know about {keyword}?`, same answer angle.
- `titleTip`: `Start the title with {keyword}. Keep it between 50 and 60 characters.`
- `metaTip`: `Mention {keyword} once in the first 120 characters. Keep the description between 140 and 160 characters.`

For `apple pie` the saved FAQ has four questions, so `schema_suggestion` is `FAQPage`. The first H2 has those two H3s. Status is `complete`.

## Status

`complete` only when all of these hold:

- At least one organic result.
- At least three rivals with `fetchStatus === "ok"`.
- The overlay was applied and no section fell back to the skeleton, except a rejected related-keyword list, which keeps the deterministic list and still counts as complete.

Otherwise `incomplete`, and `incomplete_reason` is one of:

| Condition | Reason |
| --- | --- |
| Organic results are zero. Do not call the LLM. | `thin_sources` |
| Fewer than three fetched pages, overlay accepted | `thin_sources` |
| Fetches are sufficient, overlay failed | `llm_failed` |
| Fewer than three fetched pages, and the overlay failed | `llm_failed_and_thin_sources` |

`complete` stores `incomplete_reason` null and `llm_error` null.

Zero organic results still insert a brief. Do not call the LLM. Rivals are empty. Related keywords are empty. Targets are the defaults 1200 and 60. The outline, FAQ, and tips are the skeleton built from whatever PAA came back, then the generic H2 fillers when the outline is still under 4. `schema_suggestion` follows the saved FAQ length. Status is incomplete, reason `thin_sources`. The page shows that brief. This is the soft fail for an empty SERP. The page does not answer 500.

A SERP throw with a cached row uses the cached rows (`stale: true` from `runCachedQuery`) and continues. The action's `serpNote` is `Showing a cached SERP because the latest fetch failed.` A budget block with a cached row also continues, and `serpNote` is `Showing a cached SERP because this run was over the project budget.` A SERP throw with no cache, and a budget block with no cache, insert nothing. The action returns that error string. The rest of the page still renders. The page does not respond with HTTP 500.

A failed rival never aborts the brief. Its card shows fetch status failed, null word count, and null Flesch.

## Scoring

`scoreDraft` is a pure function. Inputs are the saved brief and the trimmed title, meta, and body. It does not take a fetch implementation, a DataForSEO client, or an LLM client.

Limits, after trim:

- Title at most 120 characters.
- Meta at most 200 characters.
- Body 1–80_000 characters. Empty body is `Paste a draft.` Over 80_000 is `Draft is too long.` No score row in either case.

Coverage and stuffing read the body only. Title and meta are the title checks.

A term matches when the body matches the case-insensitive JavaScript regex `\b${escaped}\b`. The term list is the target keyword plus `related_keywords`, in that order. `termCount` is that length, at least 1 because the target is always present.

```text
coverageRatio = coveredCount / termCount
```

Stuffing, first match wins:

1. Target phrase density `occurrences × keywordWordCount / draftWords > 0.03` → warning, term is the target, multiplier `0.85`.
2. Else a related term with density `> 0.04` → warning, term is the first such related term in list order, multiplier `0.85`.
3. Else multiplier `1` and no warning.

`draftWords` is the word count of the body. When `draftWords` is 0, the multiplier is `0.85` and the stuffing term is the target keyword. A body that trims to non-empty and still has zero words (punctuation only) is scored, not rejected.

```text
seo = round(coverageRatio × 100 × multiplier)
```

Readability parts, then one round:

- `fleschPoints`: 100 when draft Flesch is within 10 of the target. Otherwise `max(0, 100 − 5 × abs(draftFlesch − target))`. A null draft Flesch scores 0.
- `lengthPoints`: 100 when `draftWords / wordCountTarget` is from 0.80 through 1.20 inclusive. Below 0.80, `max(0, 100 − (0.80 − ratio) × 100)`. Above 1.20, `max(0, 100 − (ratio − 1.20) × 100)`. Do not round `lengthPoints` before the weighted sum.
- `titlePoints`, integers, sum at most 100:
  - Title non-empty: 30
  - Title matches the target with the same `\b` rule: 30
  - Title length 50–60 inclusive: 20
  - Meta non-empty: 10
  - Meta length 140–160 inclusive: 5
  - Meta matches the target: 5

```text
readability = round(0.5 × fleschPoints + 0.3 × lengthPoints + 0.2 × titlePoints)
overall = round(0.6 × seo + 0.4 × readability)
```

`round` is JavaScript `Math.round`.

### Pinned scores against the apple pie brief

Brief targets: word count 300, Flesch 80. Terms: `apple pie`, `pie crust`, `apple filling`, `baking time`, `pie spice`.

**Coverage draft.** Title `Apple pie recipe for a flaky homemade crust` (length 43). Meta `Apple pie with a flaky pie crust, thick apple filling, careful baking time, and warm pie spice. Slice it after the juices set and serve it the same day.` (length 152). Body is the base sentence, one space, then the filler sentence twenty times, each pair separated by one space.

- Base: `Bakers bake apple pie with a pie crust and apple filling while the baking time and pie spice stay in balance.`
- Filler: `Warm fruit and a tender crust make a calm dessert for a weeknight table.`

Words 301. Flesch 90. All five terms covered once. No stuffing. `fleschPoints` 50. `lengthPoints` 100. `titlePoints` 80 (title present, keyword present, length 43 misses the 20, meta present, meta length in range, meta keyword present). Readability `round(0.5×50 + 0.3×100 + 0.2×80) = 71`. SEO 100. **Overall 88.**

**Stuffing draft.** Title and meta empty. Body is `apple pie` repeated 10 times, separated by single spaces (20 words, Flesch clamped to 100). Covered 1 of 5. Target density `10 × 2 / 20 = 1`. SEO `round(20 × 0.85) = 17`. `fleschPoints` 0. `lengthPoints` `100 − (0.80 − 20/300) × 100`. Readability 8. **Overall 13.** Stuffing term `apple pie`.

Stored breakdown on `content_draft_scores.breakdown`:

```ts
{
  covered: string[];
  missing: string[];
  termCount: number;
  draftWords: number;
  draftFlesch: number | null;
  fleschPoints: number;
  lengthPoints: number; // unrounded, before the weighted sum
  titlePoints: number;
  titleLength: number;
  metaLength: number;
  checks: {
    titlePresent: boolean;
    titleHasKeyword: boolean;
    titleLengthInRange: boolean;
    metaPresent: boolean;
    metaLengthInRange: boolean;
    metaHasKeyword: boolean;
  };
}
```

An incomplete brief can be scored. The score panel shows: `This brief is incomplete. Targets and outline may be the skeleton.`

## Neon

Add `drizzle/0006_content_briefs.sql` and the matching tables in `src/db/schema.ts`. Follow `0005_research_partials.sql`: SQL plus the Drizzle schema, no new snapshot under `drizzle/meta` unless the migrate script requires one. This design PR does not run the migration and does not change application code.

`content_briefs`:

| Column | Type |
| --- | --- |
| `id` | uuid pk default random |
| `project_id` | uuid not null, fk `projects.id` on delete cascade |
| `keyword` | text not null |
| `location_code` | integer not null |
| `language_code` | text not null |
| `device` | text not null, always `desktop` |
| `status` | text not null, `complete` or `incomplete` |
| `incomplete_reason` | text null |
| `word_count_target` | integer not null |
| `flesch_target` | integer not null |
| `related_keywords` | jsonb string array not null |
| `outline` | jsonb not null |
| `paa` | jsonb string array not null |
| `entities` | jsonb string array not null |
| `faq` | jsonb not null |
| `schema_suggestion` | text not null, `FAQPage` or `none` |
| `rivals` | jsonb not null |
| `title_tip` | text not null |
| `meta_tip` | text not null |
| `llm_error` | text null |
| `created_at` | timestamptz not null default now |

Index `(project_id, created_at)`.

`content_draft_scores`:

| Column | Type |
| --- | --- |
| `id` | uuid pk default random |
| `project_id` | uuid not null, fk cascade |
| `brief_id` | uuid not null, fk `content_briefs.id` cascade |
| `title` | text not null |
| `meta_description` | text not null |
| `draft_text` | text not null |
| `draft_chars` | integer not null |
| `draft_truncated` | boolean not null |
| `overall` | integer not null |
| `seo_score` | integer not null |
| `readability_score` | integer not null |
| `stuffing` | boolean not null |
| `stuffing_term` | text null |
| `breakdown` | jsonb not null |
| `created_at` | timestamptz not null default now |

Index `(brief_id, created_at)`.

`draft_text` is the trimmed body, cut at 20_000 UTF-16 code units. `draft_chars` is the trimmed length before the cut. `draft_truncated` is true when those differ. The score uses the full trimmed body, held only for the request. Title and meta are stored in full because they are already capped at 120 and 200.

A second generate for the same keyword inserts a new brief. It does not update the old row. Scores point at the brief id the operator selected.

Memory stores and Postgres stores both implement the new reads and writes. Unit tests use the memory stores.

Apply the migration to Neon after merge, the same way `0002` through `0005` were applied.

## UI

Research subtabs, in order: **Overview**, **Domain**, **Keywords**, **Competitors**, **Content**.

`project-nav.tsx` treats `/projects/[id]/content` as a Research path, the same way it treats `/keywords`. Otherwise the Content page drops the subtabs.

The page file `src/app/projects/[projectId]/content/page.tsx` exports `maxDuration = 60`. The client component is `src/components/content-brief.tsx`. Actions live in `src/app/actions/content.ts`. Generate returns `{ error, briefId, serpNote }`. Score returns `{ error, scoreId }`. A set `error` has a null id and means no row was written, except the budget and vendor spend rows `runCachedQuery` writes before the action returns.

Two sections on one page.

**Generate.** Keyword input, the existing market control, a refresh checkbox, and a primary button. Default market is the project's `location_code` and `language_code` when that pair is in `MARKETS`. Otherwise the select starts on United States · English and the operator chooses. Keyword shorter than 2 or longer than 80 characters after collapse is a form error and writes nothing. Refresh sets `runCachedQuery`'s `refresh` flag so a fresh SERP is fetched. It does not skip the LLM.

Errors use `.alert.alert-error`. A stale-SERP note uses `.alert.alert-note`. Neither error replaces the saved-brief list or the score form.

**Saved briefs.** The twenty newest. Each row shows keyword, market label, a `.badge` for complete or incomplete, and the created time. The selected brief is `?brief=` when that id belongs to the project. Otherwise the newest. The open brief shows related terms as `.badge` elements, the two targets, the outline as nested lists, PAA, entities, the FAQ with the schema line (`Suggest FAQPage schema for the questions below.` or `No FAQ schema. Fewer than two questions.`), the title tip, the meta tip, and one `.card` per rival. A failed rival card says `Not fetched`. Empty state when the project has no brief: `.empty` copy that a brief appears here after Generate.

**Paste score.** Title, meta, and body. The button is disabled when the project has no brief. The result shows the overall integer, a `.meter` whose inner `span` width is that percent as an inline style, the SEO integer, the Readability integer, the stuffing `.alert.alert-note` when `stuffing` is true (name the term), covered and missing terms, draft Flesch versus target, draft words versus target, and the six checks as pass or fail. Under the result, the ten newest scores for this brief use `.data-table` (overall, SEO, readability, time). Do not use `.meter.is-over`. That class means over budget.

Prospects: the subtab is visible. Generate and score return `Content briefs are not available on the Prospects project.` and write no row.

Secrets stay server-side. The client bundle never receives DataForSEO credentials, `CONTENT_LLM_API_KEY`, or `SCHEDULE_SECRET`.

## Spend and the monthly plan

A cold content SERP writes one `api_spend` row for `serp.content_top10`. A cache hit writes `$0`. HTML fetch writes nothing. The LLM writes nothing. Score writes nothing.

`planProjectRefresh` does not gain `serp.content_top10` or any other endpoint. A unit test locks the endpoint set:

`labs.ranked_keywords`, `labs.keyword_ideas`, `labs.keyword_overview`, `labs.domain_intersection`, `labs.bulk_traffic_estimation`.

There is no `POST /api/schedule/content`.

## Error handling

| Case | Result |
| --- | --- |
| Mode misconfigured | Action returns `config.message`. No `runCachedQuery`. No brief row. No spend row. |
| Unknown project, or not a uuid | `Project not found.` No row. |
| Prospects | The refusal above. No row. |
| Budget block, no cache | Budget reason from `evaluateBudget`. No brief row. Spend row is the one `runCachedQuery` already writes for a block. |
| Budget block, cached row | Continue with that SERP. `serpNote` is `Showing a cached SERP because this run was over the project budget.` |
| SERP throw, no cache | Vendor message. No brief row. |
| SERP throw, cached row | Continue. `serpNote` is `Showing a cached SERP because the latest fetch failed.` Brief saved. |
| Empty organic list | Incomplete brief, `thin_sources`. No LLM call. |
| Rival fetch failed | That card fails. The brief continues. |
| LLM throw, timeout, empty key in live mode, or invalid JSON | Skeleton kept. Brief saved. Status incomplete. |
| Score with no brief, or a brief from another project | `Brief not found.` No score row. |
| Score while `DATAFORSEO_MODE=live` | Still local. A test supplies a fetch that throws if called. |

Generate must finish inside the 60 second page budget: 20 seconds for the SERP, about 24 seconds for ten URLs at four-wide 8 second timeouts, 15 seconds for the LLM. Mock skips the network, so the demo is well inside that.

## Testing

Unit tests, memory stores, no Postgres required:

- `apple pie` normalizer returns ten organic rows in rank order and the four PAA questions. `cost` is `0.002`. A second keyword still returns ten URLs on `content.example` and does not call `buildMockSerp`.
- `serpOrganic` tasks used by ranks still send `depth: 100`. Content tasks send `depth: 10` and `device: "desktop"`.
- Fixture metrics match the word and Flesch table. Related terms are the four pinned phrases. Targets stored on the mock brief are 300 and 80. Schema is `FAQPage`. First H2 H3s are `Oven temperature` and `Doneness`. Status is `complete`.
- The orchestrator takes the rival fetcher and the LLM completer as arguments. Defaults are the mode-aware implementations. Tests pass substitutes. They do not add an env flag.
- A throwing completer, with the ten fixture fetches, saves a brief with status `incomplete`, `incomplete_reason` `llm_failed`, skeleton tips, and the deterministic related list. Word-count target stays 300.
- A fetcher that fails every URL, with the mock completer still succeeding, saves `incomplete` / `thin_sources`, targets 1200 and 60. The same fetcher with a throwing completer saves `llm_failed_and_thin_sources`.
- SERP throw with no cache inserts no brief. SERP throw with a cache row inserts a brief and sets `serpNote`.
- Score pins: the coverage draft is overall 88, SEO 100, readability 71, stuffing false. The stuffing draft is overall 13, SEO 17, readability 8, stuffing term `apple pie`.
- A 20_001 character body stores 20_000 characters, `draft_chars` 20_001, `draft_truncated` true, and the score counted the full body (assert with a term that appears only past index 20_000). An 80_001 character body inserts nothing.
- Prospects generate and score insert nothing. `planProjectRefresh` endpoint ids are only the five Labs ids. A score call with `DATAFORSEO_MODE=live` records no `api_spend` row and does not call fetch.
- `npm test`, `npm run typecheck`, and `npm run build` pass. Postgres integration tests stay skippable when local Postgres is down. The new migration applies when they run.

## Manual mock smoke

After deploy, with `DATAFORSEO_MODE` still `mock`:

- Open a client project, Research → Content. Generate `apple pie` for United States · English. The brief is complete. Related terms are the four phrases. Targets are 300 and 80. Six H2s. Four PAA questions. Ten rival cards with word counts.
- Paste the coverage draft. Overall 88. Paste the stuffing draft. Overall 13 and a stuffing warning that names `apple pie`.
- Generate again with refresh checked. A second brief row appears. The first row's scores stay on the first brief.
- Open Audit for that project and confirm the page is unchanged. Spend may show a mock `Content SERP` line at `$0.002` or `$0` on the second cached generate. It shows nothing for the score.

## Acceptance

- Staff can generate a brief and score a pasted draft without Semrush, on one Content subtab.
- The brief carries target and related keywords, a word-count target, a Flesch target, H2/H3s, PAA, entities, an FAQ schema suggestion, rival URL, title, and word count, and title and meta tips.
- The score is SEO plus Readability, overall 0–100, with a stuffing warning on the SEO axis.
- `DATAFORSEO_MODE` is still `mock`. The content SERP has a fixture. Scoring does not call DataForSEO.
- `planProjectRefresh` is unchanged. Audit code is unchanged.
- A failed LLM still leaves a saved skeleton marked incomplete. A failed rival does not drop the brief.

## Follow-up: art-bot branding

After this feature ships, a separate branding pass may restyle the Content page. That pass is not part of M8. This build does not change color tokens, the sidebar, other tabs, or `globals.css`. The score bar is the existing `.meter`. Rival blocks are the existing `.card`.

## Out of scope

Live flag flip, `planProjectRefresh` changes, audit crawler changes, Docs and WordPress plugins, backlink outreach, originality and plagiarism, tone of voice, live-as-you-type scoring, AI Compose and Rephrase, mobile SERP, extra Labs calls inside the brief, DataForSEO on score, an n8n content job, an M10 content section, Prospects briefs, delete, CSV, stored rival HTML, Playwright, rank-tracker changes, nullable `project_id`, and the art-bot branding pass.
