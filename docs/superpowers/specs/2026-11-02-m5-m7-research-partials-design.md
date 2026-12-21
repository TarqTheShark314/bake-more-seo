# M5–M7 Research Partials — Design Spec

**Date:** 2026-11-02
**Status:** Approved (product owner). Approach A: extend the Research tabs. Implement mock-first.
**Owner:** Bake More Pies SEO platform
**Source:** Semrush cutoff plan v2, M5, M6, and M7 rows, plus the 2026-10-28 exploration of the research module. One implementation ships domain overview, ranked keywords and pages, keyword gap, and GSC quick wins together.

## Goal

Staff can run, inside seo-platform and without Semrush, a domain overview with 12-month history, ranked keywords and top pages, and a keyword gap. Projects that have a Search Console property show quick wins from that property. Projects that do not fall back to Labs positions 4–20.

The demo must be clickable with `DATAFORSEO_MODE=mock`. Do not change that env var, and do not flip it to live. Every new Labs endpoint has a mock fixture. GSC does not read `DATAFORSEO_MODE`.

## Non-goals

- Flipping `DATAFORSEO_MODE`, editing `.env` / `.env.example`, or changing `resolveDataForSeoConfig`. Unset mode with credentials still means live. This build assumes the deployed env stays `mock`.
- Making `api_cache.project_id` or `api_spend.project_id` nullable.
- Adding the new Labs calls, the keyword-gap merge, or GSC ingest to `planProjectRefresh`. The monthly research plan stays the five endpoints it has today. M5–M7 lookups are on-demand and cached.
- `competitors_domain` auto-discover. Organic competitors for cutoff acceptance are the domains already saved on the project, shown by the existing Traffic panel.
- `page_intersection`, GA4, cannibalization (N9), and draft scoring (M8).
- A gap workflow (new / planned / ignored) and a gap-to-Asana handoff.
- A chart library. History is a table plus CSS bars, the same idea as the AEO share bars.
- M10 report sections for domain overview, gap, or GSC. The existing report cards stay. The reports index skips the Prospects project.
- Calling the existing n8n "SEO Agent – Search Console" webhook from this app. That webhook is not an ingest path.
- Quick-wins CSV. Keyword gap is the only new export.

## Decisions locked

These were open in the exploration notes. This spec closes them.

| Question | Decision |
| --- | --- |
| Where do prospect lookups live? | A seeded system project, `system_key = prospects`. `project_id` stays `NOT NULL`. |
| Where does a saved gap live? | `keyword_gap_runs` and `keyword_gap_items`. Not a jsonb blob on `projects`. The UI cap is not the stored set. |
| Which gap direction? | Keep `intersectionTargets`. Missing is competitor → primary, `intersections: false`. Weak is the overlap call, then `ourPosition > theirPosition`. |
| What feeds Quick wins? | `gsc_property` set → GSC rows in positions 4–20, even when that snapshot is empty. Property null → Labs `ranked_keywords` filtered to 4–20 on the primary domain. Never both. |
| Does GSC spend budget or follow the Labs mode? | No. No `api_spend` row. The ingest route does not call `resolveDataForSeoConfig`. |
| What happens to the monthly plan? | Unchanged. A test locks the endpoint set. |

## Users and scale

Agency operators, one client or one prospect at a time.

A domain overview is four Labs calls (about `$0.064` at the guards below). A keyword gap is two calls per selected competitor, at most six. At the interactive maximum of 200 rows that is `$0.18`. Neither run is added to the monthly snapshot, which already uses most of a `$6` project budget.

GSC is one POST per project per month, up to 2000 rows, from n8n. The app stores the rows. It does not call Google.

## Architecture

Same cache pipeline as keyword research. New Labs endpoints go through `runCachedQuery`. GSC and saved gap runs do not.

```text
Domain / Keywords / Competitors forms
        │
        ▼
  runCachedQuery  (budget, cache, last-good, api_spend)
        │
        ├── labs.domain_rank_overview
        ├── labs.historical_rank_overview
        ├── labs.relevant_pages
        ├── labs.ranked_keywords          (any target, optional position window)
        └── labs.domain_intersection      (existing; gap merge calls it 2 × N)
                    │
                    ▼
            api_cache + api_spend
            on the real project, or on the Prospects system project

Keyword gap Save ──► keyword_gap_runs + keyword_gap_items
                     └── GET csv of the full saved run

n8n (operator-wired) ──► POST /api/schedule/gsc
                              │  bearer SCHEDULE_SECRET
                              ▼
                         gsc_query_snapshots
                              │
                              ▼
                    Keywords → Quick wins
                    (GSC when gsc_property is set,
                     else Labs ranked 4–20)
```

`/domain-overview` and `/projects/[id]/domain` render one component. The global page resolves the Prospects project first. The project page uses the route project.

## How cutoff M5–M7 maps

| Cutoff row | This build |
| --- | --- |
| M5 Domain Overview | Domain subtab plus `/domain-overview`. KPIs, 12-month history, top pages, top keywords. Works for a typed domain with no client project. |
| M6 Positions | Keywords → Ranked. Domain selector and optional position window. Primary domain stays the default. |
| M6 Pages | `relevant_pages` on the Domain page and as Keywords → Top pages. |
| M6 Competitors | Unchanged Traffic panel over saved competitor domains. Auto-discover is a non-goal. |
| M6 Quick wins | GSC positions 4–20 when `projects.gsc_property` is set. Otherwise Labs ranked 4–20. |
| M7 Keyword Gap | Competitors → Keyword gap. One to three saved competitors. Missing and Weak, scored, saved, CSV. |

## What already exists

Do not rebuild these.

- Research subtabs Overview, Keywords, Competitors in `src/components/project-nav.tsx`. Keywords is Ranked, Lookup, and Ideas. Competitors is Traffic, Overlap, and a single-competitor Gap.
- `runCachedQuery` in `src/lib/research/run-query.ts`. Cache key, monthly budget, one vendor attempt, last-good cache on vendor error, `api_spend` row.
- Labs client `PATHS` for `keyword_overview`, `keyword_ideas`, `ranked_keywords`, `domain_intersection`, `bulk_traffic_estimation`. Mock, normalize, TTL, and estimate follow that set.
- `intersectionTargets`: overlap is primary ∩ competitor (`intersections: true`). Gap is competitor ranks and primary does not (`target1` = competitor, `target2` = primary, `intersections: false`). The monthly plan already uses this helper. Leave that direction alone.
- `selectPanelEntry` ignores scheduled pages (`offset > 0` or `limit >= 1000`) and, for `target`, only reopens the project's primary domain. That primary-only rule stays for the Keywords initial load. Domain overview and a Ranked query for any other host load by explicit target. Do not send those rows through `loadLatest`.
- `ResultFrame` (cache, budget, mock, stale, "showing N of total"), `EmptyState`, `data-table`.
- Schedule auth: `authorizeSchedule`, empty `SCHEDULE_SECRET` → 503, bad bearer → 401.
- No CSV export, no `gsc_property`, no GSC table, no saved gap table. Latest migration file is `drizzle/0004_audit_continuation.sql`.

## Labs endpoints

Add three endpoint ids. Each one gets a `PATHS` entry, a `CACHE_TTL_MS` entry, an `endpointLabel`, a task builder, a `buildMockPayload` case, a normalizer arm, and an estimate. `EndpointId` is the union. The spend switch stays exhaustive.

| Id | Path under `/v3/dataforseo_labs/google` | TTL | Guard |
| --- | --- | --- | --- |
| `labs.domain_rank_overview` | `domain_rank_overview/live` | 14 days | `$0.02` flat |
| `labs.historical_rank_overview` | `historical_rank_overview/live` | 14 days | `$0.02` flat |
| `labs.relevant_pages` | `relevant_pages/live` | 14 days | `$0.01 + $0.0001 × limit` |

Guards are not invoices. Mock fixtures use the existing `envelope()` helper and set `cost` to the guard, matching the other Labs fixtures. The ledger stores that number with `source = mock`. Live mode stores the vendor `cost`. A cache hit stores `$0`.

`ranked_keywords` and `domain_intersection` keep their current guards (`$0.01 + $0.0001 × limit`).

### Tasks

`domainRankOverviewTask` and `historicalRankOverviewTask`:

```ts
{
  target: string;          // normalizeDomain
  location_code: number;
  language_code: string;
}
```

No `limit`. One task, one result.

`relevantPagesTask`:

```ts
{
  target: string;
  location_code: number;
  language_code: string;
  limit: number;           // default 20, max 100
  order_by: ["metrics.organic.etv,desc"];
}
```

`LIMITS.pages = { default: 20, max: 100 }`. Domain overview and Keywords → Top pages both use this task, so the same target, market, and limit share one cache row.

### Normalized rows

`DomainOverviewRow` — one row from `items[0].metrics`:

| Field | Source |
| --- | --- |
| `target` | result `target` |
| `organicEtv` / `organicCount` | `metrics.organic.etv` / `count` |
| `organicPos1` | `metrics.organic.pos_1` |
| `organicPos2_3` | `metrics.organic.pos_2_3` |
| `organicPos4_10` | `metrics.organic.pos_4_10` |
| `organicPos11_20` | `metrics.organic.pos_11_20` |
| `paidEtv` / `paidCount` | `metrics.paid`, stored and not shown on the KPI strip |

Also set `meta.organicEtv` and `meta.organicCount`. `meta.totalCount` is 1 when a row exists.

`DomainHistoryRow` — one row per item that has a numeric `year` and `month`:

| Field | Source |
| --- | --- |
| `year`, `month` | item |
| `organicEtv`, `organicCount` | `metrics.organic` |

Sort ascending by year, then month. If the vendor returns more than 12, keep the latest 12. Do not invent missing months.

`RelevantPageRow`:

| Field | Source |
| --- | --- |
| `url` | `page_address` |
| `organicEtv`, `organicCount`, `organicPos1` | `metrics.organic` |

Drop items with no URL.

### Mock fixtures

Unfiltered `ranked_keywords` and the existing intersection fixture stay as they are, plus the one overlap row below. New cases:

**`riverbend.example` domain rank overview.** `organicCount` 244, `organicEtv` 1275, `pos_1` 8, `pos_2_3` 16, `pos_4_10` 40, `pos_11_20` 30. Paid etv 36, paid count 9.

**History.** Twelve items, `2025-11` through `2026-10`, not the clock. Index `i` from 0: `organicCount = 200 + i * 4`, `organicEtv = 1000 + i * 25`. October 2026 is count 244 and etv 1275, the same pair as the overview fixture.

**Relevant pages**, before the limit slice, in this order: `/` etv 500 count 40 pos_1 4; `/menu` etv 220 count 18 pos_1 2; `/order` etv 140 count 11 pos_1 1; `/about` etv 60 count 4 pos_1 0. URLs are `https://{target}{path}`.

**Overlap mock, one added phrase.** When `intersections` is not false, append one item the current four do not cover: keyword `` `${stem(target1)} weak spot` ``, keyword difficulty 44, volume from the existing `volume()` helper, `first_domain` `rank_group` 14, `second_domain` `rank_group` 4. The current four phrases stay (first rank `index + 2`, second rank `index + 5`). Weak keeps the extra row (`14 > 4`) and drops those four (`index + 2` is not greater than `index + 5`).

A missing `buildMockPayload` case must not fall through. The switch stays exhaustive.

## Ranked keywords

`rankedKeywordsTask` gains an optional position window. Callers that omit it, including `planProjectRefresh`, send the same task they send today. Do not add an empty `filters` array.

```ts
type PositionWindow = { min: number; max: number };

rankedKeywordsTask({
  target,          // any normalizeDomain result, not only the primary
  market,
  limit,
  position?: PositionWindow,
})
```

When `position` is set, both ends are integers, `1 <= min <= max <= 100`, and the task includes `filters` of `ranked_serp_element.serp_item.rank_group >= min` and `<= max`, joined with `and`. A 4–20 window is that pair with 4 and 20. An inverted or non-integer window is a form error and does not call the vendor.

The mock builds the current phrase list (ranks `index + 1`), then drops phrases outside the window when `filters` is present. `items_count` becomes the filtered length. The unfiltered list is still eight phrases for a limit of at least 8. For `riverbend.example` and window 4–20, the rows that remain are ranks 4, 5, 6, 7, and 8 (five rows).

`describeParams` appends `positions {min}–{max}` when those two rank_group bounds are present.

`runRankedKeywords` takes `target` and optional `position` from the action. The action no longer hard-codes `project.primaryDomain`.

Keywords → Ranked, on reload, still uses `selectPanelEntry`, and it drops candidates whose params include a `rank_group` filter before that selection. Quick wins and an explicit 4–20 run stay in the cache and do not become the reopened Ranked list. A Domain overview of the primary domain writes an unfiltered limit-20 ranked row. When that row is the newest interactive primary query, Ranked reopens it. That is the existing newest-interactive rule. Do not change `selectPanelEntry` itself. The in-memory action result still shows the target and window just submitted until reload.

## Domain overview

One server action runs four cached queries for one normalized target and one market:

1. `domain_rank_overview`
2. `historical_rank_overview`
3. `relevant_pages` at limit 20
4. `ranked_keywords` at limit 20, no position window

Default market is the project's `location_code` / `language_code` when that pair is in `MARKETS`. Otherwise United States · English. The form still posts a market, using the existing market fields.

**Budget, then parallel.** For each of the four tasks, a fresh cache row with refresh off counts as `$0` and is not part of the sum. Sum the other estimates and run `evaluateBudget` once. If the sum does not fit, call no vendor. Each cold panel returns the budget-stop outcome. Fresh rows are still returned. If the sum fits, run the four `runCachedQuery` calls with `Promise.all`. Each call already catches vendor errors and serves last-good cache when a row exists. One failed panel does not hide the other three.

The four panels are independent. Keyword gap, below, is not.

A blank domain, a domain that fails `normalizeDomain`, a missing market, or a misconfigured DataForSEO mode returns the form error and does not call the vendor.

## Prospects

`projects` gains `system_key` text, null on every client project. Unique where it is not null. The system row:

| Field | Value |
| --- | --- |
| `system_key` | `prospects` |
| `name` | `Prospects` |
| `primary_domain` | `prospects.example` |
| `competitor_domains` | `[]` |
| `monthly_api_budget_usd` | `20.00` |
| `crawl_page_cap` | `1` |
| `gsc_property` | null |

`prospects.example` passes `normalizeDomain` and is not a client host. The domain form does not submit it unless someone types it. The `$20` cap is this row's own budget. Mock Labs fixtures record the guard as `cost` with `source = mock`, and `monthSpend` counts that source, so a mock binge stops the same way a live one does. Cache hits stay `$0`. A blank client budget still means no cap. This row's budget is not blank.

`ensureProspectsProject(stores)` inserts that row when no `system_key = prospects` exists, and returns the existing row otherwise. It makes no vendor call. A unique-key race re-reads. `db:seed` calls it. `GET /domain-overview` calls it before rendering, so a database that has the migration and has not been reseeded still opens the page.

`ProjectDraft` from the project form cannot set `system_key`. Create and update leave it null. Update and delete of a system project return an error and write nothing.

`projects.list()` still returns the system row. These call sites skip `systemKey !== null`:

- The shell project switcher (`src/app/layout.tsx`)
- The project directory (`src/app/page.tsx`)
- The reports index (`src/lib/reports/load.ts`)
- All four schedule handlers in `src/lib/schedule/http.ts`, before `selectScheduleProjects`

An explicit schedule `projectId` for the Prospects row then fails the existing "Project not found." path. `ensureBacktestProjects` matches the roster by domain and does not rewrite this row.

`/projects/{prospectsId}` still resolves. The layout shows the name and does not offer delete. The directory never links it.

`/domain-overview` has no project nav. On first visit with an empty cache the domain field is empty and the panels are empty states. When a `domain_rank_overview` cache row exists on the Prospects project, the field reopens that row's `target` (newest interactive row, same interactive rule as `selectPanelEntry`: no `offset > 0`, no `limit >= 1000`) and the other three panels load that same target. Cache and spend use the Prospects id.

The project Domain page defaults the field to `primaryDomain` and reopens cache for that target only. It does not reopen a previously typed competitor after a reload. The last run stays on screen through the action result until reload.

Add a workspace link, label **Domain overview**, href `/domain-overview`, current when that path is active.

## Keyword gap

Replace the single-competitor Gap panel and `runGapAction`. Keep Traffic, Overlap, `runTrafficAction`, and `runOverlapAction`. Keep `loadSavedIntersection` for the reports card. The monthly plan still writes single-pair gap cache. The new panel does not display that cache as its result. It displays the merge, then the latest saved run on a fresh load.

### Calls

The operator picks 1–3 domains from `project.competitorDomains`. Zero competitors on the project is the existing empty state. Zero selected, four or more selected, or a domain that is not saved: form error, no vendor call. Selection order is the project's saved order, not click order.

For each selected competitor, two tasks, using `intersectionTargets` and the form limit (default 50, max 200, the existing intersection limits):

| List | `intersections` | Who is target1 |
| --- | --- | --- |
| Missing | `false` | competitor |
| Weak source | `true` | primary |

Same budget-then-`Promise.all` rule as domain overview, over this set (2 to 6 calls).

**All-or-nothing merge.** If any call returns an error and zero rows, do not merge. Show that error. Calls that succeeded stay in `api_cache` for the retry. A call that errors and still returns last-good rows is usable. Use those rows. If any usable call is stale, show the existing stale note once.

### Weak filter

On an overlap row, our position is `target1Position` and their position is `target2Position`. Keep the row only when both are non-null numbers and `ourPosition > theirPosition`. Equal positions are not weak. A null on either side is not weak.

On a missing row, their position is `target1Position` and our position is null. `second_domain_serp_element: null` stays `target2Position: null`, which the current normalizer already does.

### Merge

Missing and Weak are separate lists. A keyword that is missing against one competitor and weak against another stays on both lists. Do not dedupe across lists.

Within one list, group by the lowercased keyword.

- Volume, keyword difficulty, CPC, competition, and intent come from the row with the greatest `searchVolume`. Null volume counts as missing for that comparison, not as zero. A tie uses the earlier competitor in saved order.
- `ourPosition` on Missing is null. On Weak it is the smallest non-null our position in the group.
- `competitors` is `{ domain, position, url }[]` in saved order, only for competitors who contributed a row. `position` is their position. `url` is their ranking URL or null.
- `bestCompetitor` is the contributor with the lowest position. A tie uses the earlier saved domain.
- Score is `searchVolume / max(keywordDifficulty, 1)` when `searchVolume` is a number. Divisor is 1 when keyword difficulty is null or less than 1. Round half up to 4 decimal places and store that. When volume is null, score is null.
- Sort by score descending, null scores last, then keyword ascending.

Pinned score checks: volume 1000 and KD 20 → 50. KD 0 → 1000. KD null → 1000. Volume null → null.

Pinned merge: competitor A and competitor B, saved order A then B, both missing `pecan pie` at volume 1000. A has KD 20 and position 3. B has KD 25 and position 8. The merged missing row uses KD 20, best competitor A, position 3, score 50.

### Save and CSV

Run does not insert a gap run. It fills `api_cache` and returns the merge.

Save posts the same project, competitors, market, and limit. It re-reads those cache keys with refresh off. It does not call the vendor. If any required cache row is missing, Save returns "Run the gap again before saving." and writes nothing. Otherwise it inserts one run and its items.

`keyword_gap_runs`

| Column | Notes |
| --- | --- |
| `id` | uuid |
| `project_id` | fk `projects`, cascade |
| `competitors` | jsonb string array, 1–3, saved order |
| `location_code` | integer |
| `language_code` | text |
| `limit` | integer |
| `created_at` | timestamptz |

`keyword_gap_items`

| Column | Notes |
| --- | --- |
| `id` | uuid |
| `run_id` | fk `keyword_gap_runs`, cascade |
| `project_id` | fk `projects`, cascade |
| `list` | `missing` or `weak` |
| `keyword` | text |
| `search_volume` | integer, null |
| `keyword_difficulty` | numeric, null |
| `intent` | text, null |
| `our_position` | integer, null |
| `best_competitor` | text |
| `best_competitor_position` | integer, null |
| `competitors` | jsonb array of `{ domain, position, url }` |
| `score` | numeric, null |

Unique on `(run_id, list, lower(keyword))`. A plain unique on `keyword` would treat `Pie` and `pie` as two rows. Saving again inserts a new run. Older runs stay. The page reloads the latest run.

CSV is `GET /api/projects/[projectId]/keyword-gap/[runId]`. `Content-Type: text/csv`. 404 when the run is not on that project. The body is every item, Missing first, then Weak, each already sorted. Columns:

`list,keyword,search_volume,keyword_difficulty,intent,our_position,best_competitor,best_competitor_position,score,competitor_positions`

`competitor_positions` is `domain:position` joined with `; `. A cell that starts with `=`, `+`, `-`, or `@` is prefixed with a single quote. Filename `keyword-gap-{primaryDomain}-{YYYYMMDD}.csv` from the run's `created_at` in UTC.

The Export control downloads the latest saved run. It is inactive when the project has no run.

### What the panel shows

Each tab builds a synthetic `QueryOutcome` for `ResultFrame`. `rows` is the merged list sliced to 100. `meta.totalCount` is the unsliced merged length. `meta.itemsCount` is the sliced length. Cache-hit, budget, and mock badges reflect the underlying calls: budget stop if any call was budget-stopped, cache hit only when every call was a cache hit, mock when any call's source is mock.

The table pages those sliced rows, 50 per page. `ResultFrame` counts the cap against the full merge (`Showing 100 of {merged}`). The pager counts pages inside the cap. Ranked, top pages, and quick wins use that same 50-row pager over every row they are allowed to render. They do not use the gap's 100-row cap. Ranked already stops at its form limit (max 200). Top pages stop at 100. Quick wins stop at 100 after sorting.

## GSC

### Project field

`projects.gsc_property` text, null by default. The project form adds an optional field, label **Search Console property**, placeholder `sc-domain:example.com`. Blank on create or update stores null.

Accepted values, after trim:

- `sc-domain:` plus a host that passes `normalizeDomain`
- `http://` or `https://` URL-prefix, no spaces, length 1–200 after trim

Anything else is a form error and does not save. Unique among non-null values. A second project saving the same property is rejected with `That Search Console property is already on {name}.` Multiple nulls are allowed.

### `gsc_query_snapshots`

| Column | Notes |
| --- | --- |
| `id` | uuid |
| `project_id` | fk `projects`, cascade |
| `period` | text `YYYY-MM` |
| `query` | text, trimmed, 1–500 characters |
| `page` | text, null when the row is query-only |
| `clicks` | integer `>= 0` |
| `impressions` | integer `>= 0` |
| `ctr` | numeric, the Google fraction from 0 to 1, not a percent |
| `position` | numeric, the average position |

Conflict target is `(project_id, period, query, coalesce(page, ''))`. A plain unique on `page` does not collapse nulls in Postgres, so two query-only rows for the same query would both insert. Upsert replaces those measures. A POST does not delete rows it omits.

Latest period for a project is the greatest `YYYY-MM` string that has a row. Lexical order matches calendar order for this format.

### Ingest

`POST /api/schedule/gsc`

Auth is `authorizeSchedule` only. Do not call `resolveDataForSeoConfig`. A misconfigured or live DataForSEO mode still accepts the post. Do not write `api_spend`. Do not check the project budget.

Body:

```json
{
  "projectId": "uuid",
  "period": "2026-10",
  "rows": [
    {
      "query": "apple pie near me",
      "page": "https://riverbend.example/order",
      "clicks": 40,
      "impressions": 1000,
      "ctr": 0.04,
      "position": 6.2
    }
  ]
}
```

`gscProperty` may be sent instead of `projectId`, not both. Property lookup uses the stored string. Zero matches → 404. The Prospects row → 400, `The Prospects project does not accept Search Console rows.` `projectId` and `gscProperty` together → 400.

`period` must match `^\d{4}-(0[1-9]|1[0-2])$`. `rows` is an array of 1 to 2000 objects. A row needs `query`, integer `clicks`, integer `impressions`, numeric `ctr` from 0 to 1, and numeric `position` greater than 0. `page` may be omitted or null. Any invalid row rejects the whole body with 400 and writes nothing.

Response on success: `{ ok: true, projectId, period, upserted }`.

This build does not add an n8n workflow file and does not call Google. Add a short section to `docs/n8n-monthly-refresh.md`: the operator points the existing Search Console workflow at this route, sends the bearer secret, uses positions 4–20 as the product window (the current n8n striking-distance filter is 10–20 and is not what the panel uses), and does not treat the unauthenticated webhook as the system of record.

### Quick wins

On Keywords, under the existing three panels.

When `gsc_property` is non-null:

- Read the latest period.
- Keep rows with `position >= 4` and `position <= 20`. Boundaries 4.0 and 20.0 stay. 3.9 and 20.1 do not.
- When several rows share a query, keep the one with the greatest impressions.
- Sort by impressions descending, then query ascending.
- Render at most 100.
- Status line: `GSC · {period} · {property}`. No cache badge, no cost, no `ResultFrame` vendor chrome. Empty state when the property is set and no row in range exists: the property is connected and the latest snapshot has no queries in positions 4–20. Do not fall through to Labs.
- Columns: query, page (blank when null), clicks, impressions, CTR as `ctr × 100` with one decimal and a `%` sign, position rounded to one decimal.

When `gsc_property` is null:

- Run Labs `ranked_keywords` for the primary domain, window 4–20, limit 50, through the existing ranked action path and `ResultFrame`.
- The panel copy says the list is Labs positions 4–20 because no Search Console property is saved.

## UI

Research subtabs, in order: **Overview**, **Domain**, **Keywords**, **Competitors**.

`project-nav.tsx` treats `/projects/[id]/domain` as a Research path, the same way it treats `/keywords` and `/competitors`. Otherwise the Domain page drops the subtabs.

| Surface | Route | Behavior |
| --- | --- | --- |
| Domain | `/projects/[id]/domain` | Target defaults to the primary domain. The operator may type any domain. KPI strip, 12-month history, top pages, top keywords. |
| Domain overview | `/domain-overview` | Same component, Prospects project. |
| Keywords | existing route | Keep Ranked, Lookup, Ideas. Add Top pages. Add Quick wins. |
| Competitors | existing route | Keep Traffic and Overlap. Gap becomes Keyword gap. |
| Project form | existing | Optional `gsc_property`. |

Domain KPIs, from the overview row: organic keywords (`organicCount`), estimated organic traffic (`organicEtv`), top 3 (`organicPos1 + organicPos2_3`), positions 4–10, positions 11–20. Nulls render as an em dash. History is a table of month, keyword count, and estimated traffic, oldest first, with a CSS bar whose width is that month's etv divided by the largest etv in the kept rows. If that largest value is null or 0, every bar has width 0. No chart library. Top pages and top keywords use the existing table styles inside `ResultFrame`.

Ranked domain control: a select of the primary domain plus saved competitors, and an **Other domain** input. A non-empty Other value wins. It must pass `normalizeDomain`. Position control: **Any** (omit the window) or **4–20**, plus optional custom min and max. The Labs quick-wins path always uses the primary domain and 4–20. It does not offer the selector.

Keyword gap: checkboxes, Missing and Weak tabs, score column, **Save**, **Export CSV**. Overlap stays a single competitor.

Large tables page 50 rows at a time. The gap and quick-wins lists also stop at 100 rendered rows. Gap CSV is the full saved run.

Export `maxDuration = 60` from the Domain page, the Keywords page, the Competitors page, and `/domain-overview`, the same export `src/app/api/schedule/research/route.ts` uses. The Labs client timeout stays 60 seconds. The four or six vendor calls run in parallel, so one timeout is the wall clock. Do not raise the research schedule route above 300. The GSC route needs no custom duration.

Reuse the current shell. Do not add a visual system. `PageHeader` already comes from the project layout. `/domain-overview` supplies its own header: title **Domain overview**, lede that this lookup is cached on the shared Prospects budget and is not a client project.

## Error handling

- Vendor error with a cached row: `ResultFrame` shows the last good result and the error. This is `runCachedQuery` today.
- Vendor error with no row: the panel's empty state is replaced by the error alert. Sibling panels that succeeded still render.
- Budget stop: Labs only. The pre-flight sum means one overview or one gap does not spend a prefix of its calls and then stop.
- GSC validation errors: 400, no write. Auth errors match the other schedule routes.
- Secrets stay server-side. The client bundle never receives DataForSEO credentials or `SCHEDULE_SECRET`.
- Prospects delete and project-form update do not write.

## Spend

New Labs endpoints are normal cache endpoints. A cold mock run records `source = mock` and the fixture cost, which is the guard, consistent with the other Labs fixtures. A cache hit records `$0`. GSC records nothing.

A cold domain overview guard is `$0.02 + $0.02 + $0.012 + $0.012 = $0.064` at limit 20. A cold gap at limit 200 is `$0.03` per call. Six calls are `$0.18`. At the default limit 50, six calls are `$0.09`.

The Prospects row's `$20` budget is the stop for `/domain-overview`. Client projects use their own `monthly_api_budget_usd`.

## Monthly plan

`planProjectRefresh` does not gain endpoints, position filters, or extra intersection pairs. `docs` and a unit test record the locked set:

`labs.ranked_keywords`, `labs.keyword_ideas`, `labs.keyword_overview`, `labs.domain_intersection`, `labs.bulk_traffic_estimation`.

GSC is a different route. It does not page the roster and it does not use `parseScheduleBody`.

## Demo seed

`db:seed` calls `ensureProspectsProject`. No Labs call.

Riverbend (`Riverbend (demo)`, `riverbend.example`): when that project has no `gsc_query_snapshots` rows, set `gsc_property` to `sc-domain:riverbend.example` only if it is null, and upsert the October 2026 fixture below. A later seed does not change a non-null property and does not add rows once any row exists.

| Query | Position | Impressions | Clicks | In the panel |
| --- | --- | --- | --- | --- |
| `apple pie near me` | 6.2 | 900 | 40 | yes |
| `pecan pie` | 14 | 500 | 12 | yes |
| `order pumpkin pie` | 20 | 120 | 4 | yes |
| `pie shop` | 4 | 80 | 3 | yes |
| `bakery` | 2.1 | 2000 | 90 | no |
| `best pie` | 3.9 | 1000 | 20 | no |
| `pie crust recipe` | 22.4 | 300 | 6 | no |

Shown order by impressions: `apple pie near me`, `pecan pie`, `order pumpkin pie`, `pie shop`. CTR on each fixture row is `clicks / impressions`. `page` is null except `apple pie near me`, whose page is `https://riverbend.example/order`.

No network calls.

## Migration

Add `drizzle/0005_research_partials.sql` and the matching `src/db/schema.ts` columns and tables. Follow `0003_aeo.sql` and `0004_audit_continuation.sql`: SQL plus the Drizzle schema, no new snapshot under `drizzle/meta` unless the repo's migrate script requires one.

The migration adds:

- `projects.system_key` and `projects.gsc_property`
- a unique index on `system_key` and a unique index on `gsc_property` (Postgres already allows many nulls)
- `gsc_query_snapshots`, with the coalesce unique index above
- `keyword_gap_runs` and `keyword_gap_items`, with the lowercased keyword unique index above

`Project` on both stores gains `systemKey: string | null` and `gscProperty: string | null`. Existing rows read them as null.

Apply it to Neon after merge, the same way `0002` through `0004` were applied. This design PR does not run that migration and does not change application code.

Memory stores and Postgres stores both implement the new reads and writes. Unit tests use the memory stores.

## Testing

Unit tests, memory stores, no Postgres required:

- Normalizers for the three new fixtures, including the Riverbend overview pair (244 / 1275) and history month 2026-10 matching that pair. Relevant pages keep etv order.
- Unfiltered ranked mock is unchanged (more than zero rows, first rank 1). Window 4–20 on `riverbend.example` returns five rows, ranks 4 through 8. A task without `position` has no `filters` key.
- Weak filter: the four original overlap phrases drop; `riverbend weak spot` stays when target1 is `riverbend.example`. Equal positions drop. A null position drops.
- Score pins and the pecan-pie merge pin. Missing and Weak do not remove a keyword from the other list.
- Gap save does not call the vendor. Missing cache returns the save error and writes no run. A test-built merge of 101 items (do not require the vendor mock to emit 101 keywords) exports the 101st row, and a keyword that starts with `=` is quoted.
- GSC upsert is idempotent. A second post changes clicks. Quick wins for the Riverbend fixture are the four queries in the order above. Position 4 and 20 are in. 3.9 and 22.4 are out. Two pages for one query keep the higher impressions.
- GSC route: empty secret 503, bad bearer 401, unknown project 404, Prospects 400, invalid row 400 with no write. The handler does not consult DataForSEO mode. No `api_spend` row.
- `ensureProspectsProject` is idempotent. Directory, shell, reports, and schedule selection drop that row. A domain-overview cache write uses its id. `planProjectRefresh` endpoint ids are only the five listed above.
- `npm test`, `npm run typecheck`, and `npm run build` pass. Postgres integration tests stay skippable when local Postgres is down. The new migration applies when they run.

## Manual mock smoke

After deploy, with `DATAFORSEO_MODE` still `mock`:

- Riverbend → Domain. Primary domain shows the four panels from mock data, including a 12-month table.
- Riverbend → Keywords. Ranked accepts a saved competitor and a 4–20 window. Top pages returns rows. Quick wins shows the four GSC queries and hides `bakery`.
- Riverbend → Competitors. Keyword gap against `homeschoolhive.example` shows a Missing tab and a Weak tab that includes the weak-spot row. Save, then Export CSV, and confirm the file has more than the on-screen cap only when the merge itself exceeds 100. With one competitor and the mock's handful of rows, the file matches the on-screen keywords.
- `/domain-overview`. Type a domain that is not a project. The lookup succeeds. The project directory does not list Prospects.
- When the BMP project is present in that environment, open its Domain page and run the primary domain once. Confirm a budget stop or a mock result, and confirm the env is still `mock`.

## Acceptance

- Staff can run, without Semrush: domain overview with 12-month history, organic competitors (saved domains, Traffic panel), ranked keywords and pages, and keyword gap.
- A project with `gsc_property` shows GSC quick wins in positions 4–20.
- A project without that property shows Labs quick wins in positions 4–20.
- Prospect lookups work from `/domain-overview` without a client project and without a nullable `project_id`.
- `DATAFORSEO_MODE` is still `mock`. The new Labs paths have fixtures. GSC ingest works while that mode is mock.
- The monthly research plan's endpoint set is unchanged.

## Out of scope reminder

Live flag flip, nullable `project_id`, `competitors_domain`, changes to `planProjectRefresh`, draft scoring, `page_intersection`, GA4, gap item status, quick-wins CSV, a chart library, M10 sections, and calling the existing Search Console webhook from this app.
