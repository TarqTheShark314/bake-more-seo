# n8n monthly refresh

Phase C does not add a job runner. n8n calls two authenticated routes. A warm cache skips DataForSEO. Each request refreshes at most 5 projects, and the shipped workflow sends one project per request.

## Routes

Both require `Authorization: Bearer $SCHEDULE_SECRET`. If `SCHEDULE_SECRET` is empty the routes return 503 and do nothing. A wrong token returns 401.

| Method | Path | What it does |
| --- | --- | --- |
| `POST` | `/api/schedule/research` | Keyword, competitor, and traffic snapshot for one page of projects |
| `POST` | `/api/schedule/audits` | Owned crawl for the same page. Skips a project whose latest audit is under 30 days old |

```json
{ "offset": 0, "limit": 1 }
```

`limit` defaults to 1 and cannot exceed 5. `offset` walks projects in id order. The response includes `batch.nextOffset` and `batch.done`. An offset past the end returns `processed: 0` and does not call DataForSEO.

Omit `force`. `force: true` on research is rejected while `DATAFORSEO_MODE=live`. On audits, `force: true` recrawls even when the last crawl is fresh. The workflow never sends it.

Research uses the cache TTLs from Phase A (30 days for keyword metrics, 14 days for ranked keywords, competitor snapshots, and traffic). A second run in the same TTL window records a cache hit at $0. Per-project budgets still hard-stop a cold pull that would exceed the month.

Audits do not write the API ledger and do not call DataForSEO. `*.example` domains use the local HTML fixture unless `AUDIT_MODE=live`.

## Import

1. Set `SCHEDULE_SECRET` on the app (long random string). Leave `DATAFORSEO_MODE=mock` until login and password are ready.
2. In n8n: Workflows → Import from File → `n8n/monthly-refresh.workflow.json`.
3. On **Refresh research**, **Run audits**, and **Probe partial audit**, replace `https://seo-platform.example` with the app origin and `REPLACE_WITH_SCHEDULE_SECRET` with the same secret. Prefer an n8n credential or variable if you do not want the secret in the workflow JSON.
4. The schedule trigger is 06:00 on the 1st of each month. The Code node emits 80 items (`offset` 0–79, `limit` 1). That covers the 80-project roster. Increase the count in the Code node if you add projects. Extra offsets are empty and cheap.
5. Keep HTTP concurrency at 1. Leave the research timeout at 300 seconds. Set the audit HTTP timeout to at least 300 seconds (the workflow uses 360 seconds, the function limit plus a short grace). A cold research project issues about 40 Labs tasks one after another. A warm project returns immediately. The audit route allows 300 seconds, which is the Hobby platform limit. Each pass stops about 90 seconds before that. HTML is parsed while the page is fetched. The pass then saves the checkpoint and marks the run completed with coverage `partial` before it scores. The last 20 seconds are reserved for the HTTP response: if the checkpoint save lands inside that window, scoring is skipped and the handler still returns. The project page cap stays put. The next audit for that project, including a scheduled call that does not send `force`, resumes that queue when the partial is under 30 days old, the checkpoint is still there, and the page cap and audit mode are unchanged. Site-wide findings (orphans, single inlinks, duplicates) are recomputed on the merged page set. They are final when coverage is `complete`. Keep `limit` at 1 and the n8n batch size at 1. Parallel live audits on one instance both hit the 300 second kill. A second project in the same request only gets the time left and fails closed when that remainder cannot hold a page.

## Multi-pass audits

A site the size of Riverbend (about 420–500 pages) does not finish in one 300 second call at the observed Vercel rate of about 1.1 seconds per page. One pass holds about 187 pages after the 90 second save buffer. The shipped workflow handles that without a new request flag:

- **Run audits** posts one project (`limit: 1`). Its error output is wired on, so a timeout or 5xx does not abort the item.
- The response includes `needsAnotherPass: true` while that project's coverage is `partial` and the pass index is under 20.
- **Audit needs another pass** sends the same project back to **Run audits** only. It does not call research again. Concurrency stays 1.
- **Probe partial audit** runs only after a timeout or 5xx. It posts the same offset with `probe: true` and does not crawl. **Partial still needs a pass** sends the project back to **Run audits** when that probe reports `needsAnotherPass: true` (latest run is a completed partial, a checkpoint is saved, and the pass index is under 20). A running or failed latest run, or a missing checkpoint, does not loop.
- When coverage is `complete`, or the pass cap is hit, `needsAnotherPass` is false and the workflow moves to the next offset.
- Do not send `force` on the monthly job. `force: true` still resumes a recent partial. It starts a new crawl only when the latest completed audit is already complete. Changing the page cap also starts over.
- A partial left by the 20-pass cap stays resumable for 30 days. Call the same project again to continue. After 30 days the next run starts over.
- `DATAFORSEO_MODE` and `AUDIT_MODE` are unchanged by this loop. Leave both at `mock` until you mean to go live.

6. Activate the workflow. Run it once by hand and confirm the JSON shows `mode: "mock"` (or `live` only after you intend to spend) and that a second immediate run shows `vendorCalls: 0`.

The default fixture budget is $6 for a generated client, which fits one cold snapshot (about $4.30 with one competitor) and stops a second cold pull in that month. Riverbend stays at $40. Two roster projects (`client-78`, `client-79`) are capped at $0.50 so a full cold snapshot records budget stops instead of finishing the pull.

## What a cold project requests

One market, United States · English. No backlinks. Weekly rank checks are a separate workflow, not part of this Labs snapshot.

- 20 pages of ranked keywords (1,000 rows each)
- 2 pages of keyword ideas
- 1 overview of 10 priority terms derived from the domain
- 8 overlap pages and 8 gap pages per saved competitor
- 1 bulk traffic estimate for the primary domain plus competitors

List tasks are guarded at $0.01 + $0.0001 per row ($0.11 per 1,000-row page), which is the Phase A reading of Labs example responses. Overview uses the higher existing guard and is kept to 10 terms so that guard does not dominate the estimate.

## Weekly rank checks

`POST /api/schedule/ranks` uses the same bearer token, paging, and `limit` cap. It skips a project whose latest completed rank check is under 7 days old, and it skips projects with no tracked keywords. `force` is refused while `DATAFORSEO_MODE=live`.

Import `n8n/weekly-ranks.workflow.json`. The trigger is Monday 06:00. Replace the origin and `REPLACE_WITH_SCHEDULE_SECRET` the same way as the monthly workflow. Leave `DATAFORSEO_MODE=mock` until a live SERP pull is intentional. Mock checks record $0 and do not call DataForSEO.

Each tracked keyword × device is one organic SERP (depth 100). The pre-flight guard is $0.0006 per SERP. Live mode stores the vendor `cost`. The Ranks page is `/projects/<id>/ranks`.

## Monthly AEO checks

`POST /api/schedule/aeo` uses the same bearer token, paging, and `limit` cap. It skips a project whose latest completed AEO check is under 30 days old, and it skips projects with no active prompts. `force` is refused while `DATAFORSEO_MODE=live`.

Import `n8n/monthly-aeo.workflow.json`. The trigger is 06:00 on the 1st, the same clock as the research refresh. Replace the origin and `REPLACE_WITH_SCHEDULE_SECRET` the same way as the monthly workflow. Leave `DATAFORSEO_MODE=mock`. Do not send `force`. Mock checks record $0 and do not call DataForSEO.

The AEO page is `/projects/<id>/aeo`. Share of voice uses the rank-competitor list from the Ranks page.

## Search Console quick wins

`POST /api/schedule/gsc` stores query rows for one project. It uses `Authorization: Bearer $SCHEDULE_SECRET` and does not read `DATAFORSEO_MODE`. An empty secret returns 503. A wrong token returns 401. The route does not page the roster and does not accept `parseScheduleBody` fields.

Point the existing Search Console workflow at this route. Send the bearer secret. Send either `projectId` or `gscProperty`, `period` as `YYYY-MM`, and 1 to 2000 rows. The product window is positions 4–20. The current n8n striking-distance filter of 10–20 is not what the Keywords quick-wins panel uses. The unauthenticated "SEO Agent – Search Console" webhook is not the system of record, and this app does not call it.

This route does not write `api_spend` and does not check the project budget. The monthly research snapshot is unchanged. It is still only `labs.ranked_keywords`, `labs.keyword_ideas`, `labs.keyword_overview`, `labs.domain_intersection`, and `labs.bulk_traffic_estimation`.
