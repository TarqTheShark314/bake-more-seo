/**
 * Read-only inventory of paid_call_locks.
 * One row is one in-flight or orphaned send lock. Grouped counts are per project.
 * These statements do not insert, update, or delete.
 */
export const PAID_CALL_LOCKS_BY_PROJECT_SQL = `select project_id,
       count(*)::int as lock_count,
       min(acquired_at) as oldest_acquired_at,
       max(acquired_at) as newest_acquired_at
from paid_call_locks
group by project_id
order by project_id`;

export const PAID_CALL_LOCK_ROWS_SQL = `select project_id,
       fingerprint,
       endpoint,
       estimated_cost_usd,
       run_id,
       acquired_at
from paid_call_locks
order by project_id, acquired_at`;
