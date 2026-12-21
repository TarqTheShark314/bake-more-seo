# JS renderer and bounded agentic crawl — implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Split browser rendering off the Cheerio crawl, record truncation and side-by-side evidence, and add bounded agentic retrieval plus AI user-agent probes, with every new flag defaulting off.

**Architecture:** The audit function keeps `fetch` and Cheerio. A `PageRenderer` port renders shells. The production adapter is a sibling Function at `POST /api/render` that loads `puppeteer-core` and `@sparticuz/chromium` only when those packages are installed and `AUDIT_RENDER=1`. Captures and agent traces are new tables. Readiness and external citations stay on their existing formulas.

**Tech Stack:** Next.js 16 route handlers, Vitest, Drizzle SQL migrations, Cheerio, the existing memory and Postgres stores.

## Global Constraints

- Flags default off. Unset is off. The only on value is `1`. Names: `AUDIT_CAPTURE`, `AUDIT_RENDER`, `AUDIT_AI_UA_PROBE`, `AUDIT_AGENTIC`.
- No paid calls. No live planner model. Evaluator is an exact substring check.
- No env, secret, or billing changes. Do not set `VERCEL_SUPPORT_LARGE_FUNCTIONS`, `AUDIT_PLAYWRIGHT`, or `DATAFORSEO_MODE`.
- Do not apply migrations to production. Do not run `db:migrate` against a live database.
- Do not merge.
- Migration numbers: open PRs 61 and 63 own `0012`. This work uses `0013` then `0014`.
- HTML cap is 1,000,000 bytes. No Blob.
- When rendering is on, capture both `desktop` and `mobile`.
- Agent bounds: 8 steps, 5 pages, 60 seconds, 5 active prompts.
- Public third-party subresources are allowed. Private addresses are blocked. Subresource cap is 40.
- Chromium packages are not added to `package.json` in this work. The route fails closed when they are missing.
- Hermetic tests. No listening socket in the new tests, no public DNS, no Playwright import, no Sandbox.
- Existing caps stay: 25 sitemaps, 400 links, page cap 50–1,500, 300 second function limit with version-1 resume.

---

### Task 1: Truncation records

**Files:**
- Create: `src/lib/audits/truncation.ts`
- Modify: `src/lib/audits/crawl.ts`, `src/lib/audits/fetch.ts`, `src/lib/audits/checkpoint.ts`
- Test: `tests/audit-truncation.test.ts`

**Interfaces:**
- Produces: `TruncationRecord`, `truncation(code, limit, seen, kept, scope)`.
- `CrawlResult.truncations: TruncationRecord[]`.
- `RawResponse` gains `bodyBytes: number` and `truncated: boolean`.
- Checkpoint `version` accepts `1 | 2`. Version 2 may include `truncations`. Version 1 still resumes.

- [ ] **Step 1: Write the failing test** for sitemap 25, links 400, page cap, duration, and the 1,000,000 byte slice.
- [ ] **Step 2: Run** `npx vitest run tests/audit-truncation.test.ts` and confirm the new assertions fail.
- [ ] **Step 3: Implement** the records on the existing crawl. A cap that does not fire is omitted.
- [ ] **Step 4: Re-run** the new file and `npx vitest run tests/audit.test.ts tests/review-followup.test.ts`.
- [ ] **Step 5: Commit** on `cursor/js-crawler-truncation-ssrf-7afa`.

### Task 2: Shared SSRF guard

**Files:**
- Create: `src/lib/net/ssrf.ts`
- Modify: `src/lib/content/fetch-rivals.ts` (call the shared guard), `src/lib/audits/run.ts` (live fetcher only)
- Test: `tests/ssrf.test.ts`

**Interfaces:**
- Produces: `assessUrl(url, lookup) => Promise<{ ok: true, addresses: string[] } | { ok: false, reason: string }>`.
- Blocks the existing content-brief ranges plus multicast `224.0.0.0/4`, reserved `240.0.0.0/4`, `metadata.google.internal`, and non-canonical IP literals.
- `createGuardedFetcher(inner, lookup)` checks every URL, including redirects, and connects with a lookup pinned to the vetted addresses.
- Live `runSiteAudit` wraps `createHttpFetcher()` with the guard. Tests that inject a fetcher are unchanged. `createHttpFetcher()` without a lookup stays unguarded so the local `127.0.0.1` rewrite test still runs.

- [ ] **Step 1: Write failing DNS-map tests** for loopback, link-local, the metadata name, a name that maps to `192.168.0.8`, a redirect to loopback, a `file:` URL, and an allowed public host.
- [ ] **Step 2: Run** `npx vitest run tests/ssrf.test.ts` and confirm failure.
- [ ] **Step 3: Implement** the guard and the live-fetcher wrap.
- [ ] **Step 4: Re-run** `tests/ssrf.test.ts` and the content-brief tests.
- [ ] **Step 5: Commit** on the same branch as Task 1. Open the PR.

### Task 3: Page captures

**Files:**
- Create: `drizzle/0013_audit_page_captures.sql`
- Modify: `drizzle/meta/_journal.json`, `src/db/schema.ts`, `src/lib/store/types.ts`, `src/lib/store/audit-memory.ts`, `src/db/audit-store.ts`, `src/lib/audits/run.ts`
- Test: `tests/audit-captures.test.ts`

**Interfaces:**
- `saveCaptures(projectId, runId, rows)` and `listCaptures(projectId, runId)`.
- Unique `(run_id, document_key, source, profile)`. `profile` is `""` for raw.
- `AUDIT_CAPTURE=1` writes rows. Off writes none. Truncation records still persist.

- [ ] **Step 1: Failing test** on the memory store: flag off stores nothing; flag on stores raw and rendered for one document key with different bodies; a body over 1,000,000 bytes stores the prefix and `truncated: true`.
- [ ] **Step 2: Run the test and confirm failure.**
- [ ] **Step 3: Migration `0013` plus both stores.** Do not run it against production.
- [ ] **Step 4: Re-run** the new test and `tests/postgres.test.ts` if `DATABASE_URL` is unset, expect the existing skip.
- [ ] **Step 5: Commit** on `cursor/js-crawler-captures-7afa`, branched from Task 2.

### Task 4: Renderer port and both profiles

**Files:**
- Create: `src/lib/audits/render.ts`
- Modify: `src/lib/audits/playwright.ts`, `src/lib/audits/crawl.ts`, `src/lib/audits/run.ts`, `src/lib/audits/rules.ts`
- Test: `tests/audit-render.test.ts`

**Interfaces:**
- `PageRenderer.render(RenderRequest): Promise<RenderResult>`.
- `disabledRenderer()` returns `skipped` and does not call a launch function.
- `selectRenderer(env, fixture)` returns the disabled renderer unless `AUDIT_RENDER=1`.
- `renderProfiles()` returns `["desktop", "mobile"]` when the flag is on.
- `createPlaywrightRenderer` no longer calls `chromium.launch`. `AUDIT_PLAYWRIGHT=1` does not launch.
- Shell pages still raise `js_render_required` when the renderer skips. Evidence says the renderer flag is off.

- [ ] **Step 1: Failing tests** for the disabled adapter, the launch spy, and both profiles.
- [ ] **Step 2: Confirm failure.**
- [ ] **Step 3: Implement** the port. Crawl calls it only for `pageNeedsJsRender` pages, and defers when the remaining budget is under 20 seconds, leaving `renderQueue` on checkpoint version 2.
- [ ] **Step 4: Re-run** audit tests. The Riverbend `/app` shell still reports `js_render_required`.
- [ ] **Step 5: Commit** on `cursor/js-crawler-renderer-7afa`.

### Task 5: Agentic pass and AI user-agent probes

**Files:**
- Create: `src/lib/audits/agent.ts`, `src/lib/audits/probes.ts`, `drizzle/0014_aeo_agent_runs.sql`
- Modify: schema, journal, aeo or audit store, `src/lib/audits/metrics.ts`
- Test: `tests/audit-agent.test.ts`, `tests/audit-probes.test.ts`

**Interfaces:**
- `enforceAgentLimits(trace, limits)` caps steps at 8, pages at 5, duration at 60,000 ms.
- `groundSupport(support, bodies)` keeps a quote only when it is an exact substring.
- `agentRetrievalRate(outcomes)` uses the spec denominator.
- `runAiProbes` sends the five tokens. `probeAccessRate` is `allowed / (allowed + blocked)`.
- Questions are the first 5 active prompts from `stores.aeo.listPrompts`. No prompts means unknown.
- Flags off: probes are five unknowns; the planner outcome is `skipped`.

- [ ] **Step 1: Failing tests** for a ninth step, a quote that is not in the body, the probe denominator, and flag-off unknowns.
- [ ] **Step 2: Confirm failure.**
- [ ] **Step 3: Implement.** Migration `0014` is not applied to production.
- [ ] **Step 4: Re-run** the new tests and `tests/aeo.test.ts`.
- [ ] **Step 5: Commit** on `cursor/js-crawler-agent-probes-7afa`.

### Task 6: Sibling Function host adapter

**Files:**
- Create: `src/lib/audits/render-host.ts`, `src/app/api/render/route.ts`
- Modify: `src/lib/audits/render.ts` (`createRemoteRenderer`)
- Test: `tests/audit-render-host.test.ts`

**Interfaces:**
- `POST /api/render` uses `authorizeSchedule`. Missing `SCHEDULE_SECRET` returns 503. A bad bearer returns 401. Neither path launches.
- Body: `{ url, profile, allowedHost, timeoutMs }`.
- `createSparticuzRenderer({ launch })` uses the injected launch in tests. The default launch dynamically imports `puppeteer-core` and `@sparticuz/chromium`. Import failure returns `outcome: "error"` and `error: "Chromium is not installed."`.
- `decideSubresource(url, lookup, count)` allows public http(s), blocks private and non-http(s), and blocks once `count >= 40`.
- `maxDuration = 60` on the route. One render per request.

- [ ] **Step 1: Failing tests** for 401, flag off, missing package, a blocked subresource, and a public subresource under the cap.
- [ ] **Step 2: Confirm failure.**
- [ ] **Step 3: Implement** without adding the npm packages.
- [ ] **Step 4: Run** `npx vitest run` and `npm run typecheck`.
- [ ] **Step 5: Commit** on `cursor/js-crawler-render-host-7afa`.

## Spec coverage check

| Spec item | Task |
| --- | --- |
| Truncation for the four live caps plus the byte slice | 1 |
| SSRF on the live fetcher, probes, and renderer | 2 and 6 |
| Side-by-side captures, 1 MB, no Blob | 3 |
| Renderer port, no in-process Playwright | 4 |
| Both device profiles | 4 and 6 |
| Agent limits, trace, substring check, separate table | 5 |
| AI user-agent probes and separate denominators | 5 |
| Sibling Function adapter | 6 |
| Flags default off, no paid calls, no env writes | every task |

## Go-live, not part of these PRs

The owner sets these only when they want the behavior. This plan does not set them.

- `AUDIT_CAPTURE=1` stores raw and rendered rows.
- `AUDIT_RENDER=1` calls `POST /api/render` for both profiles.
- `AUDIT_AI_UA_PROBE=1` sends the five homepage probes.
- `AUDIT_AGENTIC=1` runs the deterministic planner against active prompts.
- Install `puppeteer-core` and `@sparticuz/chromium` before `AUDIT_RENDER=1` can return HTML. If that function then exceeds 250 MB uncompressed, ask the owner again before setting `VERCEL_SUPPORT_LARGE_FUNCTIONS=1`.
- Apply `drizzle/0013_audit_page_captures.sql` before capture writes, and `drizzle/0014_aeo_agent_runs.sql` before agent writes. `SCHEDULE_SECRET` is the existing bearer the render route reuses. No new secret.
