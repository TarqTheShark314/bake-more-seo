/**
 * Monthly scheduled snapshot.
 *
 * List endpoints use the published Labs price in `src/lib/cost/estimates.ts`:
 * $0.012 per task + $0.00012 per row. A 1,000-row page is $0.132.
 * DataForSEO caps these live tasks at 1,000 rows, so a deeper snapshot is several
 * cached pages, not one unbounded call.
 *
 * Keyword overview stays at 10 priority terms ($0.012 + $0.00012 per keyword).
 *
 * One project, one competitor. The fixture roster is United States · English with an explicit seed keyword.
 * Each refresh uses the location and language saved on that project.
 * Ideas and overview run only when seed keywords are saved. The domain name is not a keyword.
 * - 20 ranked pages × $0.132 = $2.64 (top 20,000 keywords)
 * - 2 idea pages × $0.132 = $0.264
 * - overview of 10 keywords = $0.0132
 * - 8 overlap pages + 8 gap pages × $0.132 = $2.112
 * - traffic for 2 targets ≈ $0.0122
 * ≈ $5.04 per project. Eighty such projects ≈ $403 before the two tight-budget
 * fixtures, which still lands inside the spec's lean–typical band ($300–700)
 * and under the $700 hard ceiling (the top of that band; heavy months in the
 * spec can reach $800–1,500 and must not be the default).
 *
 * The default $6 project budget fits one cold snapshot and stops a second cold
 * pull in the same month. A warm cache does not spend. n8n pages one project
 * at a time so a cron cannot fire all 80 cold pulls inside a single request.
 */
export const LABS_PAGE_LIMIT = 1000;
export const RANKED_PAGES = 20;
export const IDEAS_PAGES = 2;
export const OVERVIEW_KEYWORDS = 10;
export const INTERSECTION_PAGES = 8;

export const STANDARD_MONTHLY_BUDGET_USD = 6;
export const TIGHT_MONTHLY_BUDGET_USD = 0.5;
export const RIVERBEND_MONTHLY_BUDGET_USD = 40;

/** Top of the lean–typical band in the design spec. Cold-start 80 must stay under this. */
export const COLD_START_CEILING_USD = 700;
/** Bottom of the same band. The fixture roster is sized to clear it. */
export const COLD_START_FLOOR_USD = 300;

export const ACTIVE_CLIENTS_EQUIVALENT = 25;

export const DEFAULT_SCHEDULE_BATCH = 1;
export const MAX_SCHEDULE_BATCH = 5;

export const AUDIT_SCHEDULE_INTERVAL_DAYS = 30;
export const RANK_SCHEDULE_INTERVAL_DAYS = 7;
export const AEO_SCHEDULE_INTERVAL_DAYS = 30;
export const BACKTEST_PROJECT_COUNT = 80;
export const BACKTEST_AUDIT_COUNT = 8;

export const PRICING_NOTE = [
  "Labs list tasks are priced at $0.012 + $0.00012 per row, 1,000 rows per task ($0.132).",
  "Each standard project pulls 20 ranked pages, 2 idea pages, 1 overview of 10 keywords,",
  "8 overlap pages and 8 gap pages per competitor, and 1 traffic task.",
  "Paging stops once the offset passes the returned total.",
  "One competitor ≈ $5.04. Eighty projects land in the $300–700 lean band.",
  `Hard ceiling is $${COLD_START_CEILING_USD} (top of that band).`,
  "Keyword overview uses the existing high guard and is kept to 10 terms so it does not dominate.",
  "The snapshot also refreshes domain rank overview, historical rank overview, backlink summary, and backlink history.",
  "Weekly rank checks are a separate job (POST /api/schedule/ranks), not part of this Labs snapshot.",
  "Monthly AEO checks are POST /api/schedule/aeo, separate from the Labs snapshot.",
].join(" ");
