# M1 Weekly Rank Tracking Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship a mock-first weekly rank tracker (Neon tables, DataForSEO SERP client, n8n schedule hook, project Ranks page) without turning `DATAFORSEO_MODE` to live.

**Architecture:** Mirror site audits for the weekly job and the Labs client for the vendor call. Rank rows live in their own tables, not `api_cache`. Mock SERPs are a pure function of domain, keyword, device, and ISO week. The Ranks page reads the latest completed check and the one before it.

**Tech Stack:** Next.js (App Router, async `params`), Drizzle/Neon, Vitest, existing DataForSEO client, n8n HTTP workflow.

## Global Constraints

- `DATAFORSEO_MODE` stays `mock` in `.env.example` and in the demo seed. Live SERP exists only behind the existing mode flag.
- Do not import Semrush history (M2).
- Do not build the M9 prompt panel, GSC cannibalization, daily checks, or Map Rank Tracker.
- Store `aio`, `snippet`, `local_pack`, `paa`, and `aio_cited_url` on `rank_results`.
- At most 100 tracked keywords, devices `desktop` and/or `mobile`, at most 3 rank-competitor domains.
- Weekly interval is 7 days. Schedule `force` is refused while DataForSEO mode is live.
- Mock ledger cost is `$0`. Live records vendor `cost` and hard-stops on the existing project budget before any call.
- UI uses `KpiStrip`, `Stat`, `EmptyState` (BMP mark), badges, and `data-table` (160ms, reduced-motion already in `globals.css`).
- Spec: `docs/superpowers/specs/2026-10-28-rank-tracking-m1-design.md`.

---

### Task 1: Pure mock ranks, visibility, and SERP normalizer

**Files:**
- Create: `src/lib/ranks/hash.ts`
- Create: `src/lib/ranks/mock-serp.ts`
- Create: `src/lib/ranks/normalize-serp.ts`
- Create: `src/lib/ranks/aggregate.ts`
- Create: `src/lib/ranks/types.ts`
- Test: `tests/ranks.test.ts`

**Interfaces:**
- Consumes: nothing
- Produces:
  - `hash32(input: string): number`
  - `weekStamp(date: Date): string` Monday UTC `YYYY-MM-DD`
  - `mockOrganicRank(input: { domain: string; keyword: string; device: "desktop" | "mobile"; weekStamp: string }): number | null`
  - `mockSerpFeatures(input: { keyword: string; device: "desktop" | "mobile"; weekStamp: string }): { aio: boolean; snippet: boolean; localPack: boolean; paa: boolean }`
  - `buildMockSerp(task: SerpOrganicTask, ctx: { domains: string[]; weekStamp: string }): unknown`
  - `normalizeSerp(raw: unknown, domains: { domain: string; role: "primary" | "competitor" }[]): NormalizedSerp`
  - `positionWeight(rank: number | null): number`
  - `aggregateRanks(input: { current: RankResultLike[]; previous: RankResultLike[] }): RankSnapshot`
  - Types in `src/lib/ranks/types.ts`: `RankDevice`, `SerpFeatures`, `RankResultLike`, `RankSnapshot`, `KeywordRankRow`, `ShareOfVoiceRow`, `RankKpis`

- [ ] **Step 1: Write the failing test**

Cover the pinned vectors from the spec (`apple pie` desktop week `2026-10-26` rank 36 for `riverbend.example`, features AIO+snippet only), `weekStamp(new Date("2026-10-28T12:00:00.000Z")) === "2026-10-26"`, visibility for ranks 1 and 11 across 2 rows (`100 * (0.301 + 0.01) / (2 * 0.301)`), delta `5 → 2` equals `3`, null previous rank treated as 101, and share of voice for weights 0.301 vs 0.146. Also normalize a hand-built envelope that includes `ai_overview.references[0].url`.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/ranks.test.ts`
Expected: FAIL, modules not found.

- [ ] **Step 3: Implement the pure functions**

Hash, week stamp, mock rank, feature flags, envelope builder, normalizer, and aggregation exactly as the spec. No I/O.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/ranks.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/lib/ranks tests/ranks.test.ts
git commit -m "feat: add deterministic rank math and SERP fixture parser"
```

### Task 2: Schema, migration, and rank store

**Files:**
- Modify: `src/db/schema.ts`
- Create: `drizzle/0002_rank_tracking.sql`
- Modify: `drizzle/meta/_journal.json`
- Create: `drizzle/meta/0002_snapshot.json` via `npm run db:generate` if the kit emits it; otherwise keep the SQL + journal entry, which is what `db:migrate` runs
- Modify: `src/lib/store/types.ts`
- Create: `src/lib/store/rank-memory.ts`
- Create: `src/db/rank-store.ts`
- Modify: `src/lib/store/memory.ts`
- Modify: `src/db/store.ts`
- Test: `tests/ranks.test.ts` (store round-trip on memory)

**Interfaces:**
- Consumes: `RankResultLike` fields
- Produces: `Stores.ranks: RankStore`
  - `listKeywords(projectId)`
  - `replaceKeywords(projectId, rows)` keeps matching triples, deletes the rest
  - `createCheck` / `finishCheck` / `latestCompleted` / `previousCompleted(projectId, before)` / `listChecks`
  - `insertResults` / `listResults(projectId, checkId)`
- `Project` gains `locationCode`, `languageCode`, `devices`, `rankCompetitorDomains`
- `ProjectDraft` fields for those are optional. Create applies defaults (`2840`, `en`, both devices, `[]`). Update keeps the current value when the draft field is `undefined`.
- `SpendEntry.endpoint` widens to `EndpointId | "serp.google_organic"`. `endpointLabel` returns `Rank check` for that id.

- [ ] **Step 1: Write a failing memory-store test**

Replace keywords, insert two checks, list results only for the requested check, and confirm `previousCompleted` is the older one. Delete the project and confirm keywords are gone.

- [ ] **Step 2: Run it and confirm FAIL**

- [ ] **Step 3: Add the Drizzle tables and both store implementations**

`rank_results.tracked_keyword_id` is nullable, `ON DELETE SET NULL`. Unique tracked keyword index on `(project_id, lower(keyword), location_code, device)` — in the memory store, compare lowercased keyword. SQL unique index can use `lower(keyword)`.

Project delete in the memory store drops rank rows. Postgres relies on cascade plus set-null.

- [ ] **Step 4: PASS, then commit**

```bash
git commit -m "feat: add rank tracking tables and stores"
```

### Task 3: Client method, rank run, and schedule route

**Files:**
- Modify: `src/lib/dataforseo/client.ts` (`serpOrganic`)
- Modify: `src/lib/cost/estimates.ts` (`estimateSerp(count) = round(count * 0.0006)`)
- Create: `src/lib/ranks/targets.ts` (parse keywords, devices, location, competitors)
- Create: `src/lib/ranks/run.ts`
- Create: `src/lib/schedule/ranks.ts`
- Modify: `src/lib/schedule/http.ts` (`handleRankSchedule`)
- Modify: `src/lib/schedule/profile.ts` (`RANK_SCHEDULE_INTERVAL_DAYS = 7`)
- Create: `src/app/api/schedule/ranks/route.ts`
- Test: `tests/ranks.test.ts`

**Interfaces:**
- Consumes: `DataForSeoClient`, `RankStore`, `evaluateBudget`, `authorizeSchedule`, `parseScheduleBody`
- Produces:
  - `client.serpOrganic(task, mockCtx?)`
  - `runProjectRankCheck({ project, stores, client, env, now, force })` → `ran | skipped | failed`
  - `runScheduledRankBatch`
  - `handleRankSchedule`

- [ ] **Step 1: Failing tests**

1. Mock client does not call `fetch`. A project with two keywords and both devices writes 2 primary rows × (1 + competitor count) and a `$0` mock spend row. A second call 1 day later is `skipped` with no extra spend. A call 7 days later is `ran`.
2. Zero keywords → `skipped`, no check.
3. Live client: `fetch` URL ends with `/serp/google/organic/live/advanced`, called once per keyword × device, ledger `source: "live"` and `costUsd` equals the fixture cost sum.
4. Live budget below the estimate → `fetch` not called, `budgetBlocked` spend row, check `failed`.
5. `handleRankSchedule` with a bad bearer does not call `projects.list`.

- [ ] **Step 2: Confirm FAIL**

- [ ] **Step 3: Implement**

Mock context (`domains`, `weekStamp`) is omitted from the live JSON body. One ledger row per actual run, not per keyword. Failed vendor call inserts no results. `force: true` on the schedule handler while `budgetSource === "live"` returns 400.

- [ ] **Step 4: PASS**

Run: `npx vitest run tests/ranks.test.ts tests/schedule.test.ts tests/dataforseo.test.ts`

- [ ] **Step 5: Commit**

```bash
git commit -m "feat: run weekly rank checks through the schedule hook"
```

### Task 4: Ranks UI, nav, demo seed, n8n workflow

**Files:**
- Create: `src/app/projects/[projectId]/ranks/page.tsx`
- Create: `src/components/rank-workspace.tsx`
- Create: `src/app/actions/ranks.ts`
- Modify: `src/components/project-nav.tsx`
- Modify: `src/app/projects/[projectId]/page.tsx` (link to Ranks)
- Modify: `src/db/seed.ts`
- Create: `src/lib/ranks/demo.ts` (`DEMO_RANK_KEYWORDS`, `ensureDemoRankHistory`)
- Create: `n8n/weekly-ranks.workflow.json`
- Modify: `docs/n8n-monthly-refresh.md` (weekly section; remove the “no rank tracking” line)
- Modify: `.env.example` comment so the schedule secret mentions `/api/schedule/ranks`
- Modify: `src/lib/schedule/profile.ts` pricing note so it no longer says rank tracking does not exist. Say weekly SERP checks are a separate job, not part of the monthly Labs snapshot.

**Interfaces:**
- Consumes: `aggregateRanks`, `runProjectRankCheck`, `replaceKeywords`, project rank fields
- Produces: the Ranks page and `ensureDemoRankHistory(stores, project, now)`

- [ ] **Step 1: Wire the page to the store**

Server page loads project, keywords, latest completed check, previous completed check, and both result sets. Pass ISO strings into the client workspace.

Empty completed check → `EmptyState` title `No rank check yet`, description that the weekly job has not run for this project, BMP mark via the existing component.

KPI strip, table, SoV, and chips as the spec. Form saves targets. Run button calls the server action with `force: false`.

- [ ] **Step 2: Seed**

When Riverbend has no completed rank check, set rank fields and call the runner twice (`now - 7 days`, `now`) under `DATAFORSEO_MODE=mock`.

- [ ] **Step 3: Tests still pass**

`npm test`

- [ ] **Step 4: Commit**

```bash
git commit -m "feat: add the project ranks page and weekly n8n hook"
```

### Task 5: Verify

- [ ] `npm test`
- [ ] `npm run typecheck`
- [ ] `npm run build`
- [ ] With Postgres available, migrate, seed, open `/projects/<id>/ranks`, and confirm KPIs, a prior-week delta, feature chips, and share of voice render without a live DataForSEO call.

## Self-review

- Spec coverage: tables, weekly job, mock determinism, visibility, top 3/10/20, chips, SoV, empty state, spend, live-behind-flag, demo seed, and the out-of-scope list each have a task above.
- No M2 importer, no prompt panel, no map grid, no daily cadence.
- `serp.google_organic` stays off the Labs `post()` path.
- Pinned ranks in Task 1 match the spec vectors.
