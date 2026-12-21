# M1 Position / Rank Tracking — Design Spec

**Date:** 2026-10-28
**Status:** Approved (product owner). Implement mock-first.
**Owner:** Bake More Pies SEO platform
**Source:** Semrush cutoff plan v2, M1 MVP row. M2 history import is a later phase.

## Goal

Track a project's keyword set weekly, per device and location, and show visibility, top-3/10/20 counts, rank movement versus the prior week, SERP feature chips, and competitor share of voice.

The demo must be clickable with `DATAFORSEO_MODE=mock`. Do not flip that flag to live. A live SERP call may exist behind the flag. It is not required to demo, seed, or test.

## Non-goals

- M2 Semrush history import (`source = semrush_import`). The rank tables are shaped so that import can land later. This build does not read Semrush.
- M9 AEO prompt panel, LLM mention volume, and AI Mode. Store AI Overview and SERP feature fields on each rank result so M9 can reuse them.
- GSC cannibalization (N9), daily tracking, Map Rank Tracker (N3).
- Reports section for ranks (M10). The Ranks page is the MVP surface.
- Owning a SERP scraper. Live mode rents DataForSEO.

## Users and scale

Agency operators checking one client at a time, plus a weekly n8n job across the roster.

Cutoff volume (not this demo): about 25 clients × 100 keywords × 2 devices × 4 weeks. Stay weekly. A project may track at most 100 keywords and 2 devices (desktop and mobile). Share of voice uses at most 3 competitor domains.

## Architecture

Same four layers as the rest of seo-platform:

1. **Ingest** — DataForSEO SERP `google/organic` advanced, one task per tracked keyword × device. Mock mode never leaves the process.
2. **Store** — Neon tables for tracked keywords, weekly checks, and results. Postgres is the system of record.
3. **App** — Next.js project page at `/projects/[projectId]/ranks`.
4. **Ops** — n8n calls `POST /api/schedule/ranks` the same way it calls research and audits. Bearer `SCHEDULE_SECRET`. Page with `offset` / `limit` (max 5).

```text
[n8n weekly] ──► POST /api/schedule/ranks
                      │
                      ▼
               run rank check
                      │
         ┌────────────┴────────────┐
         ▼                         ▼
   [mock SERP fixture]     [DataForSEO live/advanced]
         │                         │
         └────────────┬────────────┘
                      ▼
            rank_checks + rank_results
                      ▼
              Project → Ranks UI
```

Rank rows are not stored in `api_cache`. The weekly interval is the freshness rule. The API ledger still records the run so spend tracking sees it.

## Project fields

Add columns on `projects`. Existing rows default safely. Omitting the fields on create/update keeps the current values (same pattern as crawl page cap).

| Column | Type | Default | Meaning |
| --- | --- | --- | --- |
| `location_code` | integer | `2840` | DataForSEO / Google Ads geo id. `2840` is United States. City checks (Birmingham, Orlando) are other integer codes, not a country preset. |
| `language_code` | text | `en` | SERP language paired with the location. |
| `devices` | jsonb string array | `["desktop","mobile"]` | Devices expanded onto tracked keywords. Each value is `desktop` or `mobile`. At least one. |
| `rank_competitor_domains` | jsonb string array | `[]` | Up to 3 domains for share of voice. Independent of the research competitor list (that list allows 10). |

Tracked keywords are rows, not a jsonb blob.

## Tables

### `tracked_keywords`

One row per keyword × location × device.

| Column | Notes |
| --- | --- |
| `id` | uuid |
| `project_id` | fk `projects`, cascade delete |
| `keyword` | trimmed, internal whitespace collapsed, unique case-insensitively within the triple |
| `location_code` | copied from the project when the set is saved |
| `device` | `desktop` or `mobile` |
| `created_at` | timestamptz |

Unique `(project_id, keyword, location_code, device)` using the lowercased keyword.

Replacing the set keeps rows whose triple still matches and deletes the rest. `rank_results.tracked_keyword_id` is `ON DELETE SET NULL` so a prior week survives a keyword edit. Display text is denormalized on the result.

### `rank_checks`

One weekly run for one project.

| Column | Notes |
| --- | --- |
| `id` | uuid |
| `project_id` | fk, cascade |
| `status` | `running` \| `completed` \| `failed` |
| `mode` | `mock` \| `live` |
| `keyword_count` | tracked rows considered (keyword × device) |
| `cost_usd` | vendor cost summed for the run; `0` in mock |
| `error` | null on success |
| `started_at` / `finished_at` | timestamptz |

A project with no tracked keywords is skipped. It does not insert a check.

If the latest **completed** check finished less than 7 days before `now`, the job skips unless the caller passes `force`. The schedule route refuses `force` while DataForSEO mode is live, matching research, so a cron cannot double-spend. The on-demand button does not send `force`. The demo seed writes two completed checks (this week and the prior Monday) by calling the runner at those timestamps, which are 7 days apart.

### `rank_results`

One row per tracked keyword × device × domain (primary, plus each rank competitor) for one check.

| Column | Notes |
| --- | --- |
| `id` | uuid |
| `project_id` | fk, cascade |
| `check_id` | fk `rank_checks`, cascade |
| `tracked_keyword_id` | fk `tracked_keywords`, `ON DELETE SET NULL`, nullable |
| `keyword`, `location_code`, `device` | denormalized |
| `domain` | primary domain or a rank competitor |
| `role` | `primary` \| `competitor` |
| `rank` | integer 1–100, or null when that domain is outside the top 100 |
| `url` | ranking URL, or null |
| `aio` | Google AI Overview present on that SERP |
| `snippet` | featured snippet present |
| `local_pack` | local pack present |
| `paa` | people also ask present |
| `aio_cited_url` | first AI Overview citation URL, or null. Stored for M9. The prompt panel is out of scope. |

SERP features describe the SERP, so every domain row for that keyword × device × check stores the same feature flags.

Depth is 100. No daily rows. No map grid.

## SERP client

`DataForSeoClient.serpOrganic(task)` :

```ts
type SerpOrganicTask = {
  keyword: string;
  location_code: number;
  language_code: string;
  device: "desktop" | "mobile";
  depth: 100;
};
```

- **misconfigured:** throw `VendorError`. No network call.
- **mock:** return `buildMockSerp(task, { domains, weekStamp })`. `domains` and `weekStamp` are mock context, not sent to DataForSEO. Cost field is `0`.
- **live:** one POST to `https://api.dataforseo.com/v3/serp/google/organic/live/advanced` with `os` `windows` (desktop) or `android` (mobile). Same fail-closed credential check, one attempt, no paid retry, as the Labs client. The standard queue (`task_post`) is the cheaper production path later; this build stays synchronous so the weekly job matches the existing client. Do not require live credentials for demo or CI.

### Mock algorithm

FNV-1a 32-bit, offset `2166136261`, prime `16777619`, unsigned result (`Math.imul`, then `>>> 0`).

```ts
function hash32(input: string): number
```

Organic rank for a domain:

```text
key = `${domain}|${keyword}|${device}|${weekStamp}`
slot = hash32(key) % 120
rank = slot >= 100 ? null : slot + 1
url  = rank == null ? null : `https://${domain}/${slug}`
```

`weekStamp` is the Monday (UTC) of the check, `YYYY-MM-DD`. The same inputs always return the same rank. A different week moves the rank.

Pinned vectors:

| Key | Rank |
| --- | --- |
| `riverbend.example\|apple pie\|desktop\|2026-10-19` | 58 |
| `riverbend.example\|apple pie\|desktop\|2026-10-26` | 36 |
| `homeschoolhive.example\|apple pie\|desktop\|2026-10-26` | 50 |

SERP features use `hash32(\`${keyword}|${device}|${weekStamp}\`)`:

| Flag | Rule |
| --- | --- |
| `aio` | `hash % 5 === 0` |
| `snippet` | `hash % 4 === 0` |
| `local_pack` | `hash % 6 === 0` |
| `paa` | `hash % 3 === 0` |

Pinned: `apple pie|desktop|2026-10-26` → AIO yes, snippet yes, local pack no, PAA no.

When AIO is present, `aio_cited_url` is the primary domain URL if the primary domain ranks in the top 10, otherwise `https://example.com/ai-overview/${slug}`.

The mock payload uses the DataForSEO advanced envelope (`status_code` 20000, `cost` 0, `tasks[0].result[0].items`). Item types: `organic` (`rank_group`, `url`, `domain`), `featured_snippet`, `people_also_ask`, `local_pack`, `ai_overview` (with `items[].references` or `references` for the cited URL). The normalizer reads that shape for both mock and live.

## Visibility, counts, share of voice

Position weight approximates organic CTR. Position 1 weighs `0.301`.

| Rank | Weight |
| --- | --- |
| 1 | 0.301 |
| 2 | 0.146 |
| 3 | 0.101 |
| 4 | 0.072 |
| 5 | 0.051 |
| 6 | 0.041 |
| 7 | 0.032 |
| 8 | 0.027 |
| 9 | 0.022 |
| 10 | 0.019 |
| 11–20 | 0.010 |
| 21–50 | 0.004 |
| 51–100 | 0.001 |
| null or outside 1–100 | 0 |

**Visibility %** (primary domain only, latest completed check):

```text
100 * sum(weight(primary rank)) / (trackedCount * 0.301)
```

`trackedCount` is the number of primary rows (keyword × device). Zero tracked rows → null, shown as an em dash. Round the displayed value to one decimal. Tests use exact division.

**Top 3 / top 10 / top 20:** count of primary rows whose rank is between 1 and N inclusive.

**Delta vs prior week:** match the previous completed check on `keyword + location_code + device`. Delta is `previousRank - currentRank` after treating null (not in top 100) as 101. Positive means the primary domain improved. If the previous check has no matching row, delta is null.

**Share of voice:** among the primary domain and the saved rank competitors (max 3), 

```text
100 * sum(weight(domain)) / sum(weight(every tracked domain on those SERPs))
```

If the denominator is 0, every domain is 0%. Order: primary first, then competitors in saved order.

## Spend

Pre-flight estimate: `$0.0006` per SERP (keyword × device), rounded to 1e-6 USD. That is the standard-queue planning number from the cutoff note (~$12–20 per 20k SERPs), used as a guard, not an invoice.

Before any live call, sum the estimate for the whole project check and run the existing budget hard stop. A stop records one ledger row (`budgetBlocked`, cost 0) and fails the check. No partial vendor calls.

- **Live success:** one `api_spend` row, `endpoint = serp.google_organic`, `source = live`, `costUsd` = sum of vendor `cost` fields.
- **Mock success:** one ledger row, `source = mock`, `costUsd = 0`. Month mock spend stays 0.
- **Skip** (fresh check, or no keywords): no ledger row.

`serp.google_organic` is a spend endpoint only. It is not a Labs cache endpoint and is not added to the Labs `post()` path map.

## Jobs

`POST /api/schedule/ranks`

- Auth: `authorizeSchedule`. Empty secret → 503. Bad bearer → 401.
- Body: same parser as research and audits (`offset`, `limit` 1–5, optional `projectId` / `projectIds`).
- `force: true` while mode is live → 400, same refusal copy shape as research.
- Walks projects in id order. Response includes `ran`, `skipped`, `failed`, `keywordCount`, `costUsd`, `durationMs`, and per-project status.
- Interval: 7 days (`RANK_SCHEDULE_INTERVAL_DAYS`).

n8n workflow `n8n/weekly-ranks.workflow.json` mirrors the monthly refresh: Monday 06:00, 80 pages of `limit: 1`, bearer placeholder, timeout 300s, concurrency 1. Import notes live next to the monthly doc. The workflow ships inactive.

On-demand: the Ranks page posts a server action that runs the same function for one project with `force: false`.

## Demo seed

`db:seed` keeps the Riverbend demo project and, when it has no completed rank check:

- `location_code` 2840, `language_code` en, devices desktop and mobile
- rank competitors: `homeschoolhive.example`, `piedough.example`, `crustlab.example` (does not rewrite the research competitor list)
- keywords: `apple pie`, `pie crust recipe`, `best pie shop`, `homemade pie`, `pecan pie`, `pumpkin pie`, `pie delivery`, `bakery near me`
- two mock checks, Monday-stamped a week apart, so the table shows a prior-week delta

No network calls.

## UI

Project nav gains a **Ranks** tab (`/projects/[id]/ranks`), beside Audit, not inside the research subnav. The shell already keeps the path suffix when switching projects.

The page uses the existing dark shell: `KpiStrip` + `Stat`, `EmptyState` (BMP mark), badges, `data-table` (160ms row fade, disabled under `prefers-reduced-motion`). The project layout already supplies `PageHeader`. Do not invent a second visual system.

When there is no completed check, `EmptyState` explains that a weekly check has not run. The target form is still on the page.

When a check exists:

- KPI strip: visibility %, top 3, top 10, top 20
- Keyword table: keyword, device, rank, delta vs prior week, URL, feature chips (AIO, Snippet, Local pack, PAA). Improved deltas use the existing win badge.
- Competitor share of voice: primary plus up to 3 domains, percent and top-10 count
- A line for check time, mode (`mock` or `live`), and location code

The form on the page saves location code, language, devices, up to 3 rank competitors, and up to 100 keywords, then replaces `tracked_keywords`. **Run weekly check** calls the on-demand action. If the latest check is under 7 days old, the action returns a skip message and the table stays.

## Error handling

- Vendor failure: mark the check `failed`, store the error, write a $0 ledger row with `error`, insert no partial results.
- Budget stop: no vendor call, check `failed` with the budget reason, ledger `budgetBlocked`.
- Unknown project on the schedule body: 404, same as audits.
- Secrets stay server-side. The client bundle never receives DataForSEO credentials.

## Testing

Unit tests (memory stores, no Postgres required):

- Pinned mock ranks and feature flags.
- Visibility, top 3/10/20, delta (including null → 101), and share of voice.
- Mock run writes a completed check and results, logs $0, skips inside 7 days, runs again once the interval has passed.
- No keywords → skipped, no check, no spend.
- Live client posts to the organic advanced URL once per keyword × device, records the vendor cost, and does not call when the budget cannot cover the estimate.
- Normalizer reads `ai_overview`, featured snippet, local pack, and people also ask.
- Schedule handler rejects a bad bearer and does not touch stores.

`npm test`, `npm run typecheck`, and `npm run build` pass. Postgres integration tests stay skippable when local Postgres is down; the new migration applies when they run.

## Out of scope reminder

M2 import, M9 prompt panel, GSC cannibalization, daily cadence, map grids, and flipping `DATAFORSEO_MODE` to live.
