# Bake More SEO

Internal keyword research, competitor research, and owned site audits for an agency running about 80 client projects (own brands and client sites). Phase A covers cached DataForSEO research. Phase B adds a crawler that does not call DataForSEO.

The design spec is the source of truth: [docs/superpowers/specs/2026-10-26-semrush-replacement-design.md](docs/superpowers/specs/2026-10-26-semrush-replacement-design.md).

## Phase A (this repo)

- Projects: name, primary domain, market, 1–5 seed keywords, a business summary, optional competitor domains, monthly API budget. Monthly ideas and overview use the seeds and the saved market. They skip when seeds are empty. See [docs/gaps.md](docs/gaps.md).
- Server-side DataForSEO client for keyword overview, keyword ideas, ranked keywords, domain intersection (overlap and gaps), and bulk traffic estimation.
- Postgres cache keyed by project + endpoint + normalized params. A hit does not call the API.
- Dashboard for project list, project detail, keyword research, competitor research, and spend.
- Cost ledger with a per-project monthly hard stop before a paid call.
- Mock mode when credentials are missing, so the dashboard still runs on fixture payloads. The seed script never calls the API.

## Phase B (site audits)

- Operator starts or re-runs an audit from the project **Audit** tab. The crawl is capped per project (default 50 pages, max 1500). Existing projects keep the cap already saved on them.
- The crawler fetches HTTP responses, parses HTML, and respects `robots.txt`. Requests are sequential. A `Crawl-delay` is honored up to 5 seconds, including the gap before a retry. Live crawls wait 250ms between requests unless `AUDIT_DELAY_MS` is set. A 429 or 503 is retried up to three times with exponential backoff (1s, then 2s). A `Retry-After` header, including an HTTP-date, is honored up to 30 seconds. If that wait would run past the save buffer, the crawl does not sleep: it puts the URL back on the queue, stops the pass, and the next pass tries it. The polite delay is charged the same way. If the gap before the next page would cross the save deadline, that URL goes back on the queue and the pass stops. A URL that is still 429 or 503 after the retries is stored as `fetch_rate_limited` (low). It is not counted as `http_status`, `broken_internal_link`, `sitemap_incorrect`, or thin content, so a Shopify rate-limit storm does not look like a broken-link outage. A 404 or 500 still does. When the next pass saves a newer queue, the previous checkpoint is deleted. A crawl that finishes with coverage `complete` deletes every checkpoint for that project. The audit page and `POST /api/schedule/audits` set `maxDuration` to 300 seconds, the Hobby Fluid maximum this project accepts. The preflight estimate uses about 1.1s per page (250ms delay plus 850ms of fetch reserve). That matches the Riverbend crawl on Vercel, which took about 1.0–1.1s per page, slower than a local crawl. One pass stops about 90 seconds before the 300 second kill. Pages are parsed during the fetch, then the checkpoint is saved and the run is marked completed with coverage `partial` before scoring. The last 20 seconds are kept for the HTTP response. If the save lands inside that window, scoring is skipped and the handler still returns `needsAnotherPass`. It does not stay `running`, and it does not lower the project page cap. The next forced or scheduled audit for that project resumes the queue instead of starting over, then rescores the merged pages (orphans, single-inlink, duplicates, and the rest). Coverage becomes `complete` when the queue is empty or the page cap is reached. A partial older than 30 days, a different page cap, or a different audit mode starts over. A run still marked `running` after 300 seconds plus a 60 second grace is closed as failed when the next audit or schedule for that project starts, so operators are not locked out for 15 minutes. A `robots.txt` `Crawl-delay` that cannot fit even one page before the save buffer fails before the page loop. Scheduled audits stay one project per request. Keep n8n at `limit: 1` and batch size 1. The monthly workflow calls the audit route again while `needsAnotherPass` is true (at most 20 passes). If that call times out or returns 5xx, it probes the same project without crawling and calls the audit route again only when the latest run is a saved partial. Two live audits in parallel on one instance both hit the 300 second kill. `DATAFORSEO_MODE` is unrelated and stays mock unless you change it yourself.
- Playwright runs only when a page looks like a JavaScript shell and `AUDIT_PLAYWRIGHT=1`. The package is optional. Without it, the audit records `js_render_required` and continues.
- Issues cover technical (status, redirects, canonicals, robots, sitemap, HTTPS, broken internal links, indexability), on-page (title, meta description, H1, thin content, image alt, internal linking), and AEO (JSON-LD presence and validity, FAQ/HowTo signals, a clear answer heading). Each issue stores severity, priority, rule id, page URL, evidence, and status (`open`, `resolved`, `ignored`).
- Results are rows on the project. Re-running keeps ignored issues ignored when the same URL, rule, and evidence come back. A resolved issue that is still present opens again.
- Audits never call DataForSEO and never write the API spend ledger.
- **Asana:** the operator selects open issues and exports them. With `ASANA_ACCESS_TOKEN` and `ASANA_PROJECT_GID`, the app creates tasks. Otherwise it stores a stub id and does not call Asana. Nothing exports automatically.
- **CMS:** title and meta description fixes can be drafted, approved, then applied. Apply uses a draft/preview and does not publish. Mock connectors are used when WordPress, Shopify, or Webflow credentials are absent. Publishing is a separate action and stays off unless `CMS_ALLOW_PUBLISH=1`.

### Run an audit in mock mode

```bash
cp .env.example .env.local   # AUDIT_MODE=mock, no DataForSEO credentials
docker compose up -d
npm install
npm run db:setup             # migrate, seed Riverbend, crawl the local fixture
npm run dev
```

Open the Riverbend project and choose **Audit**. The seed crawl has already stored issues from the built-in HTML site (`riverbend.example`), so the list is visible before you click anything. **Re-run audit** crawls that same fixture again. It does not call DataForSEO and it does not fetch the public internet. Use **Export selected to Asana** only after ticking open issues. For a title or meta description issue, open **Draft title fix** or **Draft meta description fix**, save a preview, approve it, then apply. Apply stays a draft.

Set `AUDIT_MODE=live` to crawl a real primary domain. Leave Playwright unset unless a page is a JS shell and you have installed the `playwright` package.

## Phase C (schedules, reports, account spend)

- `POST /api/schedule/research` and `POST /api/schedule/audits` are for n8n. Both require `Authorization: Bearer $SCHEDULE_SECRET` and return 503 when that secret is unset.
- `POST /api/mcp` is the action MCP server for Claude, ChatGPT, and Grok. It uses that same bearer secret (or `x-api-key`). See [docs/mcp.md](docs/mcp.md).
- The Platform Helper webhook routine prompt and reply curls are in [docs/helper-bot-routine-prompt.md](docs/helper-bot-routine-prompt.md). The browser never receives the helper secrets.
- A call refreshes at most 5 projects (`limit` defaults to 1). The body is `{ "offset": 0, "limit": 1 }`. Warm caches skip DataForSEO. Per-project budgets still hard-stop a cold pull. There is no retry loop.
- The monthly snapshot is one US-English market: 20 ranked pages, 2 idea pages, a 10-keyword overview, 8 overlap and 8 gap pages per competitor, and one traffic estimate. List tasks use the published Labs price ($0.012 + $0.00012 per row, $0.132 per 1,000-row page). A later page is not requested once its offset passes the returned total. Import `n8n/monthly-refresh.workflow.json` and follow [docs/n8n-monthly-refresh.md](docs/n8n-monthly-refresh.md). The workflow does not send `force`.
- **Reports** (`/reports` and each project's Report tab) show the latest research snapshot, audit issues by severity, this month's spend, and last refresh times.
- **Account spend** (`/spend`) shows month-to-date live vs simulated cost, cache hit rate, budget stops, and budget utilization across projects.
- `npm run db:seed:portfolio` inserts the 80-project roster (Riverbend plus `client-NN.example`) without calling DataForSEO. `npm run backtest:monthly` clears research cache and spend for that roster, runs a cold pass and a warm pass in mock mode, crawls 8 fixture audits, and exits non-zero if the planned full-page quote leaves the $300–$700 band, the executed cold pass is not the mock total for pages that stop at `total_count`, the warm pass spends anything, or audits touch the API ledger. It refuses to run unless `DATAFORSEO_MODE=mock`.

## Sign-in

Workspace pages, server actions, and internal APIs require a verified agency session. Sign-in is email and password at `/sign-in`. Create an account at `/sign-up`. Only `@partneragency.com` and `@bakemorepies.com` are accepted, compared as the whole domain after lowercasing. Subdomains and lookalikes are rejected. There is no email sign-in and no email password reset. `/auth/verify` tells the person to use a password and does not create a session. Forgot password tells the person to contact their team lead.

Anyone who knows an unused address on those domains can create the account first. One IP can create at most 5 accounts in 24 hours. That cap counts passwords that were saved. A mismatched confirmation, a password that fails the rules, a domain that is not allowed, and an address that already has an account do not use one of the five. A password is 12 to 128 characters after NFKC normalization, and common passwords are rejected. An operator can still set or clear a password with the scripts below:

```bash
npm run auth:clear-password -- ada@bakemorepies.com
```

`scripts/set-password.ts` reads the password from the `NEW_PASSWORD` environment variable or from stdin. It is never taken from the command arguments and it is not printed.

```bash
read -rs NEW_PASSWORD
export NEW_PASSWORD
npx tsx scripts/set-password.ts ada@bakemorepies.com
```

```bash
printf '%s' "$NEW_PASSWORD" | npx tsx scripts/set-password.ts ada@bakemorepies.com
```

A live rank week that failed with HTTP 402 and stored no rows can be bought once more by an operator. The argument is the project id, not a rank check id. A second run for that project and week is refused, and the scheduled job does not call this.

```bash
DATABASE_URL='postgres://...' DB_DRIVER=neon-http npm run ranks:retry-402 -- 11111111-1111-4111-8111-111111111111
```

`--complete` finishes a week that already stored some ranks. It buys only keywords that are not already stored or paid this week. `--budget-seconds` defaults to 1800 and applies to both commands. Live rank and content SERP requests set `resolve_goto_urls`, because a `google.com/goto` link cannot be decoded from its query string.

The Monday n8n workflow sends one project at a time and retries an unfinished project at most 12 times. Each pass has a 200 second budget and keeps 9 keywords in flight. A keyword starts only when 80 seconds remain (40 seconds observed plus 40 seconds for goto resolution). One wave per pass is 9 × 12 = 108 keywords, which covers the 100 keyword cap and Bake More Pies' 25 keywords in at most 3 passes. When calls return inside 80 seconds, two waves fit (18 per pass). A call already in flight is not cut off at 80 seconds. If the function is stopped after the call was sent, the spend row is flagged `aborted-after-send` and that keyword is not bought again.

```bash
DATABASE_URL='postgres://...' DB_DRIVER=neon-http npm run ranks:retry-402 -- 11111111-1111-4111-8111-111111111111 --complete --budget-seconds 1800
```

`DB_DRIVER=neon-http` connects over port 443. The purchase still uses a transaction, so this driver is Neon's WebSocket pool, not a single HTTP query. Leave the flag unset only when port 5432 is open. A connection problem stops in about 15 seconds, before any purchase.

The sign-in, create-account, and forgot-password pages do not use the workspace shell. If `AUTH_SECRET` or `AUTH_URL` is missing or invalid, those pages say sign-in is off and the server will not create a session. See `.env.example`. Apply `drizzle/0021_agency_auth.sql` and `drizzle/0027_auth_passwords.sql` before using password sign-in against a database. This repo does not apply those migrations for you. A `bmp_session` cookie issued before passwords stays valid until it expires.

These routes stay on their existing credentials: `/share` and `/api/share` (share token), `/api/mcp` and `/api/schedule/*` and `/api/render` (`SCHEDULE_SECRET`), `/api/helper/reply` (`HELPER_BOT_REPLY_SECRET`), and `/api/content/brief-reply` (`CONTENT_BOT_REPLY_SECRET`). There is no app health-check route.

## Deferred

- **Backlinks.** Out of v1. No backlink module.
- **Rank tracking.** Out of v1. No SERP farm and no continuous rank tracker.
- **DIY search-volume index.** Metrics stay rented from DataForSEO.
- **Live DataForSEO credentials.** Budgets are the spend guardrail for vendor calls. They are not a substitute for the agency session above.
- **CMS publish and live Asana** stay as in Phase B: off unless the matching env vars are set.

## Architecture

```text
[operator] ──► [Next.js dashboard / server actions]
                       │
         ┌─────────────┼─────────────┐
         ▼             ▼             ▼
   [Postgres cache] [DataForSEO]  [audit crawler]
         │             │
         └─────────────┘
                       ▼
              [Dashboard / spend]
```

Every read and write is scoped by project id. Cache identity is `(project_id, endpoint, sha256(normalized params))`. Public SEO responses are not shared across projects.

| Endpoint | TTL | Used for |
| --- | --- | --- |
| `labs.keyword_overview` | 30 days | Keyword lookup (volume, KD, CPC, intent) |
| `labs.keyword_ideas` | 30 days | Keyword ideas |
| `labs.ranked_keywords` | 14 days | Keywords a domain ranks for |
| `labs.domain_intersection` | 14 days | Overlap and keyword gaps (spec window is 7–14 days; v1 uses 14) |
| `labs.bulk_traffic_estimation` | 14 days | Traffic side by side |

On a vendor or network failure the app returns the last stored payload for that key, including an expired one, and does not retry the paid call. If the monthly budget cannot cover the pre-flight estimate, the app does not call DataForSEO. The ledger stores the `cost` field from the vendor response. The estimate is only the guard.

Mock spend is labeled simulated and does not count toward the live budget. Live spend does.

## Setup

Requirements: Node 22+, Postgres 16 (Neon, local Docker, or any `DATABASE_URL`).

```bash
cp .env.example .env.local
docker compose up -d   # optional local Postgres
npm install
npm run db:setup       # migrate, then seed a demo project
npm run dev
```

Open http://localhost:3000. The demo project is **Riverbend (demo)** (`riverbend.example`, competitor `homeschoolhive.example`, $40 monthly budget). Seeding inserts that row only.

With `DATAFORSEO_LOGIN` and `DATAFORSEO_PASSWORD` empty, `DATAFORSEO_MODE` can stay `mock`. Running research writes fixture rows into the cache so the dashboard, TTL, and spend views are real. Set both credentials and `DATAFORSEO_MODE=live` to call DataForSEO. `live` without credentials fails closed.

### Environment

| Variable | Purpose |
| --- | --- |
| `DATABASE_URL` | Postgres connection string. `prepare: false` is set so Neon’s transaction pooler works. |
| `DATAFORSEO_LOGIN` | API login. Server only. Never `NEXT_PUBLIC_`. |
| `DATAFORSEO_PASSWORD` | API password. Server only. |
| `DATAFORSEO_MODE` | `mock` or `live`. Unset means live when both credentials exist, otherwise mock. |
| `AUDIT_MODE` | `mock` or `live`. Unset uses the fixture for `.example`, `.test`, `.invalid`, and `.localhost` domains, and live HTTP for anything else. |
| `AUDIT_PLAYWRIGHT` | Set to `1` to render JavaScript shells with optional Playwright. Off by default. |
| `AUDIT_DELAY_MS` | Pause between live crawl requests. Default 250. Mock crawls do not wait. |
| `ASANA_ACCESS_TOKEN` / `ASANA_PROJECT_GID` | Both required for live Asana tasks. Otherwise export is a stub. |
| `CMS_ALLOW_PUBLISH` | Set to `1` to enable the separate publish action after an approved draft is applied. |
| `SCHEDULE_SECRET` | Bearer token for `/api/schedule/*` and `/api/mcp`. Required for n8n and for chat clients. Empty disables those routes. |
| `HELPER_BOT_WEBHOOK_URL` / `HELPER_BOT_WEBHOOK_KEY` / `HELPER_BOT_REPLY_SECRET` | Platform Helper webhook bridge. Server only. Never `NEXT_PUBLIC_`. The app posts chat and confirmed execute turns to the webhook (`Authorization: Bearer` and `X-Automation-Key`). The bot posts replies to `/api/helper/reply` with `Authorization: Bearer` or `X-Helper-Reply-Secret`. Empty placeholders only in `.env.example`. See `docs/helper-bot-routine-prompt.md`. |
| `CONTENT_LLM_PROVIDER` | Recommended `grokbot`: Generate stores a job and wakes the content bot. `anthropic` still sends live briefs to Claude’s Messages API. Unset uses an OpenAI-compatible chat completions host. |
| `CONTENT_LLM_API_KEY` | Server-side key for the `anthropic` or OpenAI-compatible provider. Never `NEXT_PUBLIC_`. A live brief on those providers fails closed when it is empty. Mock mode does not call the host. `grokbot` does not read this key. |
| `CONTENT_LLM_MODEL` | Optional. Anthropic default is `claude-sonnet-5-5`. OpenAI-compatible default is `gpt-4.1-mini`. Unused by `grokbot`. |
| `CONTENT_LLM_BASE_URL` | Optional. Anthropic default is `https://api.anthropic.com`. OpenAI-compatible default is `https://api.openai.com/v1`. Unused by `grokbot`. |
| `CONTENT_BOT_WEBHOOK_URL` / `CONTENT_BOT_WEBHOOK_KEY` / `CONTENT_BOT_REPLY_SECRET` | Content brief webhook bridge. Server only. Never `NEXT_PUBLIC_`. The app posts `{ action: "content_brief", ... }` with `Authorization: Bearer` and `X-Automation-Key`. The bot posts the brief to `/api/content/brief-reply` with `Authorization: Bearer` or `X-Content-Reply-Secret`. Jobs live in Postgres (`content_brief_jobs`). Draft scoring stays local and does not call a model. See `docs/content-bot-routine-prompt.md`. |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | Search Console sign-in. Both are required before Connect Search Console leaves this app. If either is empty, Quick wins shows setup steps instead of a sign-in button. |
| `GOOGLE_OAUTH_REDIRECT_URI` | Optional. Defaults to `https://<this-host>/api/gsc/callback`. That URL must be allowed in Google Cloud. |
| `WP_*` / `SHOPIFY_*` / `WEBFLOW_*` | Live CMS connectors. Missing values use the mock adapter. |

## Scripts

| Script | What it does |
| --- | --- |
| `npm run dev` | Next.js dev server |
| `npm run build` / `npm run typecheck` | Production build and TypeScript |
| `npm test` | Unit tests for cache keys, TTLs, cost, the client, research, and audits |
| `npm run db:generate` | Create a Drizzle migration from `src/db/schema.ts` |
| `npm run db:migrate` | Apply `drizzle/` migrations |
| `npm run db:seed` | Insert the demo project if it is missing |
| `npm run db:seed:portfolio` | Insert the 80-project roster if domains are missing. No API calls |
| `npm run backtest:monthly` | Mock 80-project cold + warm refresh and a sample of audits. Requires Postgres and `DATAFORSEO_MODE=mock` |

## Layout

```text
src/app/                  dashboard routes and server actions
src/db/                   Drizzle schema, Postgres stores, migrate, seed
src/lib/cache/            key normalization and TTLs
src/lib/cost/             pre-flight estimates and budget math
src/lib/dataforseo/       typed Labs client, normalizers, mock fixtures
src/lib/research/         cache-aside query runner
src/lib/audits/           crawler, rules, fixture site, Asana export, CMS drafts
src/lib/schedule/         n8n refresh, audit batching, monthly backtest
src/lib/reports/          portfolio and account spend rollups
src/lib/store/            store interface and in-memory implementation (tests)
n8n/                      importable monthly refresh workflow
```

Credentials are read only inside `DataForSeoClient` on the server. Normalized rows go to the browser. Raw vendor payloads stay in `api_cache.raw_payload`.

## Tests

```bash
npm test
npm run typecheck
```

Cache behavior covered without a network: one vendor call, cache hit, project isolation, budget stop, and last-good cache after a failed refresh. The schedule suite walks all 80 roster projects through a cold refresh and a warm refresh in mock mode and checks the warm pass adds no API cost.

Audit tests crawl the fixture site: robots.txt, page cap, crawl-delay cap, off-site redirect refusal, rule ids, project isolation, ignored-status carry-forward, Asana stub export, and CMS approval before a non-publishing apply. The audit modules do not reference DataForSEO. Postgres coverage runs when `postgres://seo:seo@localhost:5432/seo_test` is reachable and is skipped otherwise.
