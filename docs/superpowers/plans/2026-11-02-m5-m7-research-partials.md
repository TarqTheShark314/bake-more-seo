# M5–M7 Research Partials Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship mock-first domain overview, ranked keywords and top pages, keyword gap, and Search Console quick wins inside the existing Research tabs, with prospect lookups stored on a hidden Prospects project.

**Architecture:** Approach A extends the Research tabs. New Labs endpoints go through `runCachedQuery`. A domain overview and a keyword gap quote the whole set, then run the calls with `Promise.all`. Saved gap runs and GSC snapshots are ordinary table writes and do not touch `api_spend`. `/domain-overview` and `/projects/[id]/domain` render one component. The global page resolves the seeded `system_key = prospects` project first, so `project_id` stays `NOT NULL`. The approved spec ships these surfaces together because they share the Research shell, the cache pipeline, and that system project. This plan does not split them.

**Tech Stack:** Next.js App Router (async `params`), Drizzle/Neon, Vitest, the existing DataForSEO mock client, `runCachedQuery`.

**Spec:** `docs/superpowers/specs/2026-11-02-m5-m7-research-partials-design.md`. Before editing a page or route, read the Next.js guide in `node_modules/next/dist/docs/` and copy the async `params` pattern from `src/app/projects/[projectId]/keywords/page.tsx`. Do not add a chart library. Do not add a visual system.

## Global Constraints

- `DATAFORSEO_MODE` stays `mock`. Do not flip it to live. Do not edit `.env` or `.env.example`. Do not change `resolveDataForSeoConfig`. Unset mode with credentials still means live. This build assumes the deployed env stays `mock`.
- `AUDIT_MODE` stays untouched. Do not edit audit crawl, audit schedule, or audit mode.
- Every new Labs endpoint has a mock fixture. A missing `buildMockPayload` case must not fall through. The switch stays exhaustive.
- GSC does not read `DATAFORSEO_MODE`. The ingest route does not call `resolveDataForSeoConfig`. GSC writes no `api_spend` row and does not check the project budget.
- `api_cache.project_id` and `api_spend.project_id` stay `NOT NULL`. Prospect lookups use the Prospects system project.
- Do not add the new Labs calls, the keyword-gap merge, or GSC ingest to `planProjectRefresh`. The monthly research plan stays these five endpoints: `labs.ranked_keywords`, `labs.keyword_ideas`, `labs.keyword_overview`, `labs.domain_intersection`, `labs.bulk_traffic_estimation`.
- Do not add `competitors_domain` auto-discover. Organic competitors stay the domains already saved on the project. The Traffic panel stays as it is.
- Do not add `page_intersection`, GA4, cannibalization (N9), draft scoring (M8), a gap workflow (new / planned / ignored), a gap-to-Asana handoff, quick-wins CSV, M10 report sections, or a call to the existing n8n "SEO Agent – Search Console" webhook.
- History is a table plus CSS bars. No chart library.
- `intersectionTargets` direction stays: overlap is primary ∩ competitor (`intersections: true`); missing is competitor ranks and primary does not (`target1` = competitor, `target2` = primary, `intersections: false`).
- Do not change `selectPanelEntry`. Keywords → Ranked drops `rank_group` filter rows before calling it. Domain overview and a Ranked query for any other host load by explicit target. Do not send those rows through `loadLatest`.
- Callers that omit a position window, including `planProjectRefresh`, send the same ranked task they send today. Do not add an empty `filters` array.
- Quick wins: `gsc_property` set → GSC rows in positions 4–20, even when that snapshot is empty. Property null → Labs `ranked_keywords` filtered to 4–20 on the primary domain. Never both.
- Keyword gap is the only new export. The UI cap is not the stored set.
- The Labs client timeout stays 60 seconds. Export `maxDuration = 60` from the Domain page, the Keywords page, the Competitors page, and `/domain-overview`. Do not raise `src/app/api/schedule/research/route.ts` above 300. The GSC route gets no custom `maxDuration`.
- Secrets stay server-side. The client bundle never receives DataForSEO credentials or `SCHEDULE_SECRET`.
- Apply `drizzle/0005_research_partials.sql` to Neon after merge, the same way `0002` through `0004` were applied. Do not run that migration as part of writing this plan.

## File map

| File | Responsibility |
| --- | --- |
| `src/lib/research/gap.ts` | Score, weak filter, within-list merge |
| `src/lib/research/position.ts` | Position-window parse, Labs `filters`, rank-group detection |
| `src/lib/research/parallel.ts` | Budget-then-`Promise.all` over one set of cached calls |
| `src/lib/research/domain.ts` | Four-call domain overview and explicit-target cache reopen |
| `src/lib/research/domain-display.ts` | Top-3 sum and history bar width |
| `src/lib/research/keyword-gap.ts` | Run, save, CSV body |
| `src/lib/gsc/property.ts` | Search Console property parser |
| `src/lib/gsc/ingest.ts` | Body parser for `POST /api/schedule/gsc` |
| `src/lib/gsc/quick-wins.ts` | Positions 4–20, one row per query, sort |
| `src/lib/gsc/demo.ts` | Riverbend October 2026 fixture |
| `src/lib/projects/system.ts` | Prospects seed, client-project filter, edit/delete guard |
| `drizzle/0005_research_partials.sql` | Columns, tables, unique indexes |
| `drizzle/meta/_journal.json` | Journal entry only. No new snapshot |
| `src/db/schema.ts` | Drizzle twins of that SQL |
| `src/lib/store/types.ts` | `Project` fields plus GSC and keyword-gap stores |
| `src/lib/store/memory.ts` | Project field twins and wiring |
| `src/lib/store/research-memory.ts` | Memory GSC and keyword-gap stores |
| `src/db/store.ts` | Postgres project field twins and wiring |
| `src/db/research-store.ts` | Postgres GSC and keyword-gap stores |
| `src/lib/cache/ttl.ts` | Three endpoint ids, 14-day TTL, labels |
| `src/lib/cost/estimates.ts` | Three guards |
| `src/lib/dataforseo/types.ts` | Overview, history, and page rows |
| `src/lib/dataforseo/tasks.ts` | Three task builders, `LIMITS.pages`, optional ranked window |
| `src/lib/dataforseo/mock.ts` | Fixtures, including the ranked window slice and the weak-spot overlap row |
| `src/lib/dataforseo/normalize.ts` | Three normalizer arms |
| `src/lib/dataforseo/client.ts` | `PATHS` entries only |
| `src/lib/research/service.ts` | `runDomainRankOverview`, `runHistoricalRankOverview`, `runRelevantPages`, ranked `position` |
| `src/lib/research/describe.ts` | `positions {min}–{max}` |
| `src/lib/schedule/plan.ts` | Unchanged endpoint set. Ranked tasks still omit `filters` |
| `src/lib/schedule/ensure.ts` | Do not rewrite a system project |
| `src/lib/schedule/http.ts` | Four handlers skip `systemKey !== null` before selection |
| `src/app/actions/research.ts` | Ranked target and window. Quick wins and top pages ignore a posted target |
| `src/app/actions/domain.ts` | Domain overview action |
| `src/app/actions/keyword-gap.ts` | Run and save |
| `src/app/actions/projects.ts` | `gscProperty`, refuse Prospects edit and delete |
| `src/app/api/schedule/gsc/route.ts` | Ingest route. No DataForSEO import |
| `src/app/api/projects/[projectId]/keyword-gap/[runId]/route.ts` | CSV download |
| `src/components/domain-overview.tsx` | Shared domain workspace |
| `src/components/paged-rows.tsx` | 50-row pager |
| `src/components/keyword-research.tsx` | Ranked selector, Top pages, Quick wins |
| `src/components/competitor-research.tsx` | Keyword gap replaces the single-competitor gap panel |
| `src/components/project-nav.tsx` | Domain subtab |
| `src/components/project-form.tsx` | Search Console property |
| `src/components/shell.tsx` | Domain overview link |
| `src/components/tables.tsx` | Page, gap, and history tables |
| `src/app/domain-overview/page.tsx` | Prospects page |
| `src/app/projects/[projectId]/domain/page.tsx` | Project domain page |
| `src/app/layout.tsx` | Switcher skips Prospects |
| `src/app/page.tsx` | Directory skips Prospects |
| `src/lib/reports/load.ts` | Reports index skips Prospects |
| `src/db/seed.ts` | Prospects row and Riverbend GSC fixture |
| `docs/n8n-monthly-refresh.md` | Locked monthly endpoint set, and the operator note for the existing Search Console workflow |
| `tests/research-partials.test.ts` | Helpers, fixtures, gap, GSC, prospects, monthly plan |
| `tests/dataforseo.test.ts` | New normalizer pins |
| `tests/ttl-cost.test.ts` | New TTL and guard pins |
| `tests/postgres.test.ts` | Coalesce upsert when local Postgres is up |

---

### Task 1: Gap score, weak filter, merge, and position window

**Files:**
- Create: `src/lib/research/gap.ts`
- Create: `src/lib/research/position.ts`
- Test: `tests/research-partials.test.ts`

**Interfaces:**
- Consumes: `IntersectionRow` from `src/lib/dataforseo/types.ts` (`target1Position`, `target2Position`, `target1Url`, `target2Url`, `searchVolume`, `keywordDifficulty`, `intent`, `keyword`).
- Produces:
  - `gapScore(searchVolume: number | null, keywordDifficulty: number | null): number | null`
  - `isWeakOverlap(row: { target1Position: number | null; target2Position: number | null }): boolean`
  - `mergeGapList(list: "missing" | "weak", groups: Array<{ domain: string; rows: IntersectionRow[] }>): GapItem[]`
  - `GapItem` with `list`, `keyword`, `searchVolume`, `keywordDifficulty`, `intent`, `ourPosition`, `bestCompetitor`, `bestCompetitorPosition`, `competitors: { domain: string; position: number | null; url: string | null }[]`, `score`
  - `parsePositionWindow(mode: string, minRaw: string, maxRaw: string): { ok: true; position?: PositionWindow } | { ok: false; message: string }`
  - `rankGroupFilters(window: PositionWindow): unknown[]`
  - `positionWindowFromFilters(filters: unknown): PositionWindow | null`
  - `hasRankGroupFilter(params: unknown): boolean`
  - `positionWindowLabel(params: unknown): string | null`
  - `PositionWindow = { min: number; max: number }`

- [ ] **Step 1: Write the failing test**

Create `tests/research-partials.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import type { IntersectionRow } from "@/lib/dataforseo/types";
import { gapScore, isWeakOverlap, mergeGapList } from "@/lib/research/gap";
import {
  hasRankGroupFilter,
  parsePositionWindow,
  positionWindowLabel,
  rankGroupFilters,
} from "@/lib/research/position";

function row(partial: Partial<IntersectionRow> & Pick<IntersectionRow, "keyword">): IntersectionRow {
  return {
    searchVolume: null,
    keywordDifficulty: null,
    cpc: null,
    competitionLevel: null,
    intent: null,
    target1Position: null,
    target1Url: null,
    target1Etv: null,
    target2Position: null,
    target2Url: null,
    target2Etv: null,
    ...partial,
  };
}

describe("gap score and weak filter", () => {
  it("divides volume by keyword difficulty and uses 1 when difficulty is missing or below 1", () => {
    expect(gapScore(1000, 20)).toBe(50);
    expect(gapScore(1000, 0)).toBe(1000);
    expect(gapScore(1000, null)).toBe(1000);
    expect(gapScore(null, 20)).toBeNull();
    expect(gapScore(1, 3)).toBe(0.3333);
  });

  it("keeps a row only when our position is a number greater than their position", () => {
    expect(isWeakOverlap({ target1Position: 14, target2Position: 4 })).toBe(true);
    expect(isWeakOverlap({ target1Position: 4, target2Position: 14 })).toBe(false);
    expect(isWeakOverlap({ target1Position: 8, target2Position: 8 })).toBe(false);
    expect(isWeakOverlap({ target1Position: null, target2Position: 4 })).toBe(false);
    expect(isWeakOverlap({ target1Position: 14, target2Position: null })).toBe(false);
  });

  it("merges pecan pie from the earlier competitor and keeps a keyword on both lists", () => {
    const groups = [
      {
        domain: "a.example",
        rows: [row({ keyword: "Pecan Pie", searchVolume: 1000, keywordDifficulty: 20, intent: "commercial", target1Position: 3, target1Url: "https://a.example/pecan" })],
      },
      {
        domain: "b.example",
        rows: [row({ keyword: "pecan pie", searchVolume: 1000, keywordDifficulty: 25, intent: "informational", target1Position: 8, target1Url: "https://b.example/pecan" })],
      },
    ];
    const missing = mergeGapList("missing", groups);
    expect(missing).toHaveLength(1);
    expect(missing[0]).toMatchObject({
      list: "missing",
      keyword: "Pecan Pie",
      searchVolume: 1000,
      keywordDifficulty: 20,
      intent: "commercial",
      ourPosition: null,
      bestCompetitor: "a.example",
      bestCompetitorPosition: 3,
      score: 50,
      competitors: [
        { domain: "a.example", position: 3, url: "https://a.example/pecan" },
        { domain: "b.example", position: 8, url: "https://b.example/pecan" },
      ],
    });

    const weak = mergeGapList("weak", [
      {
        domain: "a.example",
        rows: [row({ keyword: "pecan pie", searchVolume: 1000, keywordDifficulty: 20, target1Position: 9, target2Position: 3, target2Url: "https://a.example/pecan" })],
      },
    ]);
    expect(weak[0]).toMatchObject({ list: "weak", ourPosition: 9, bestCompetitor: "a.example", bestCompetitorPosition: 3 });
    expect(missing.map((item) => item.keyword.toLowerCase())).toEqual(["pecan pie"]);
    expect(weak.map((item) => item.keyword)).toEqual(["pecan pie"]);
  });

  it("sorts null scores last and breaks a volume tie with saved competitor order", () => {
    const merged = mergeGapList("missing", [
      { domain: "a.example", rows: [row({ keyword: "zeta", searchVolume: null, keywordDifficulty: 10, target1Position: 4 })] },
      { domain: "b.example", rows: [row({ keyword: "alpha", searchVolume: 10, keywordDifficulty: 10, target1Position: 2 })] },
    ]);
    expect(merged.map((item) => item.keyword)).toEqual(["alpha", "zeta"]);
    expect(merged[1]?.score).toBeNull();
  });
});

describe("position window", () => {
  it("omits Any, pins 4–20, and rejects an inverted custom window", () => {
    expect(parsePositionWindow("any", "", "")).toEqual({ ok: true });
    expect(parsePositionWindow("4-20", "", "")).toEqual({ ok: true, position: { min: 4, max: 20 } });
    expect(parsePositionWindow("custom", "8", "12")).toEqual({ ok: true, position: { min: 8, max: 12 } });
    expect(parsePositionWindow("custom", "12", "8").ok).toBe(false);
    expect(parsePositionWindow("custom", "0", "10").ok).toBe(false);
    expect(parsePositionWindow("custom", "1.5", "10").ok).toBe(false);
    expect(parsePositionWindow("custom", "1", "101").ok).toBe(false);
  });

  it("builds the rank_group filter pair and reads it back", () => {
    const filters = rankGroupFilters({ min: 4, max: 20 });
    expect(filters).toEqual([
      "ranked_serp_element.serp_item.rank_group",
      ">=",
      4,
      "and",
      "ranked_serp_element.serp_item.rank_group",
      "<=",
      20,
    ]);
    expect(hasRankGroupFilter({ filters })).toBe(true);
    expect(hasRankGroupFilter({ target: "riverbend.example" })).toBe(false);
    expect(positionWindowLabel({ filters })).toBe("positions 4–20");
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run tests/research-partials.test.ts`

Expected: FAIL. The module `@/lib/research/gap` cannot be resolved.

- [ ] **Step 3: Write the helpers**

Create `src/lib/research/gap.ts`:

```ts
import type { IntersectionRow } from "@/lib/dataforseo/types";

export type GapList = "missing" | "weak";

export type GapCompetitor = {
  domain: string;
  position: number | null;
  url: string | null;
};

export type GapItem = {
  list: GapList;
  keyword: string;
  searchVolume: number | null;
  keywordDifficulty: number | null;
  intent: string | null;
  ourPosition: number | null;
  bestCompetitor: string;
  bestCompetitorPosition: number | null;
  competitors: GapCompetitor[];
  score: number | null;
};

export function roundHalfUp(value: number, places: number): number {
  const factor = 10 ** places;
  return Math.round((value + Number.EPSILON) * factor) / factor;
}

export function gapScore(searchVolume: number | null, keywordDifficulty: number | null): number | null {
  if (typeof searchVolume !== "number" || !Number.isFinite(searchVolume)) return null;
  const difficulty = typeof keywordDifficulty === "number" && Number.isFinite(keywordDifficulty) ? keywordDifficulty : null;
  const divisor = difficulty === null || difficulty < 1 ? 1 : difficulty;
  return roundHalfUp(searchVolume / divisor, 4);
}

export function isWeakOverlap(row: { target1Position: number | null; target2Position: number | null }): boolean {
  const ours = row.target1Position;
  const theirs = row.target2Position;
  if (typeof ours !== "number" || !Number.isFinite(ours)) return false;
  if (typeof theirs !== "number" || !Number.isFinite(theirs)) return false;
  return ours > theirs;
}

type Contributor = {
  domain: string;
  row: IntersectionRow;
  theirPosition: number | null;
  theirUrl: string | null;
  ourPosition: number | null;
};

function preferVolume(current: Contributor, next: Contributor): Contributor {
  if (current.row.searchVolume === null && next.row.searchVolume !== null) return next;
  if (current.row.searchVolume !== null && next.row.searchVolume !== null && next.row.searchVolume > current.row.searchVolume) return next;
  return current;
}

export function mergeGapList(list: GapList, groups: Array<{ domain: string; rows: IntersectionRow[] }>): GapItem[] {
  const byKeyword = new Map<string, Map<string, Contributor>>();
  const displayKeyword = new Map<string, string>();

  for (const group of groups) {
    for (const row of group.rows) {
      const key = row.keyword.toLowerCase();
      const contributor: Contributor = {
        domain: group.domain,
        row,
        theirPosition: list === "missing" ? row.target1Position : row.target2Position,
        theirUrl: list === "missing" ? row.target1Url : row.target2Url,
        ourPosition: list === "missing" ? null : row.target1Position,
      };
      const domains = byKeyword.get(key) ?? new Map<string, Contributor>();
      const current = domains.get(group.domain);
      domains.set(group.domain, current ? preferVolume(current, contributor) : contributor);
      byKeyword.set(key, domains);
      if (!displayKeyword.has(key)) displayKeyword.set(key, row.keyword);
    }
  }

  const items: GapItem[] = [];
  for (const [key, domains] of byKeyword) {
    const ordered = groups.flatMap((group) => {
      const contributor = domains.get(group.domain);
      return contributor ? [contributor] : [];
    });
    if (ordered.length === 0) continue;
    const metrics = ordered.reduce((best, candidate) => preferVolume(best, candidate)).row;
    const ourValues = ordered.flatMap((item) => (typeof item.ourPosition === "number" ? [item.ourPosition] : []));
    let best = ordered[0]!;
    for (const candidate of ordered.slice(1)) {
      if (best.theirPosition === null && candidate.theirPosition !== null) best = candidate;
      else if (best.theirPosition !== null && candidate.theirPosition !== null && candidate.theirPosition < best.theirPosition) best = candidate;
    }
    items.push({
      list,
      keyword: displayKeyword.get(key) ?? key,
      searchVolume: metrics.searchVolume,
      keywordDifficulty: metrics.keywordDifficulty,
      intent: metrics.intent,
      ourPosition: list === "missing" ? null : ourValues.length > 0 ? Math.min(...ourValues) : null,
      bestCompetitor: best.domain,
      bestCompetitorPosition: best.theirPosition,
      competitors: ordered.map((item) => ({ domain: item.domain, position: item.theirPosition, url: item.theirUrl })),
      score: gapScore(metrics.searchVolume, metrics.keywordDifficulty),
    });
  }

  items.sort((a, b) => {
    if (a.score === null && b.score === null) return a.keyword.localeCompare(b.keyword);
    if (a.score === null) return 1;
    if (b.score === null) return -1;
    if (a.score !== b.score) return b.score - a.score;
    return a.keyword.localeCompare(b.keyword);
  });
  return items;
}
```

Create `src/lib/research/position.ts`:

```ts
export type PositionWindow = { min: number; max: number };

const WINDOW_ERROR = "Position window must be whole numbers from 1 to 100, with the minimum at or below the maximum.";

export function parsePositionWindow(
  mode: string,
  minRaw: string,
  maxRaw: string,
): { ok: true; position?: PositionWindow } | { ok: false; message: string } {
  if (mode === "" || mode === "any") return { ok: true };
  if (mode === "4-20") return { ok: true, position: { min: 4, max: 20 } };
  if (mode !== "custom") return { ok: false, message: "Choose a position window." };
  if (!/^-?\d+$/.test(minRaw.trim()) || !/^-?\d+$/.test(maxRaw.trim())) return { ok: false, message: WINDOW_ERROR };
  const min = Number(minRaw.trim());
  const max = Number(maxRaw.trim());
  if (min < 1 || max > 100 || min > max) return { ok: false, message: WINDOW_ERROR };
  return { ok: true, position: { min, max } };
}

export function rankGroupFilters(window: PositionWindow): unknown[] {
  return [
    "ranked_serp_element.serp_item.rank_group",
    ">=",
    window.min,
    "and",
    "ranked_serp_element.serp_item.rank_group",
    "<=",
    window.max,
  ];
}

export function positionWindowFromFilters(filters: unknown): PositionWindow | null {
  if (!Array.isArray(filters)) return null;
  let min: number | null = null;
  let max: number | null = null;
  for (let index = 0; index < filters.length; index += 1) {
    if (filters[index] !== "ranked_serp_element.serp_item.rank_group") continue;
    const op = filters[index + 1];
    const value = filters[index + 2];
    if (typeof value !== "number" || !Number.isInteger(value)) continue;
    if (op === ">=") min = value;
    if (op === "<=") max = value;
  }
  if (min === null || max === null) return null;
  return { min, max };
}

export function hasRankGroupFilter(params: unknown): boolean {
  if (!params || typeof params !== "object" || Array.isArray(params)) return false;
  const filters = (params as { filters?: unknown }).filters;
  return Array.isArray(filters) && filters.includes("ranked_serp_element.serp_item.rank_group");
}

export function positionWindowLabel(params: unknown): string | null {
  if (!params || typeof params !== "object" || Array.isArray(params)) return null;
  const window = positionWindowFromFilters((params as { filters?: unknown }).filters);
  if (!window) return null;
  return `positions ${window.min}–${window.max}`;
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `npx vitest run tests/research-partials.test.ts`

Expected: PASS. 4 tests.

- [ ] **Step 5: Commit**

```bash
git add tests/research-partials.test.ts src/lib/research/gap.ts src/lib/research/position.ts
git commit -m "test: pin keyword gap score, weak filter, and position windows"
```

---

### Task 2: Schema, migration, and both stores

**Files:**
- Create: `drizzle/0005_research_partials.sql`
- Modify: `drizzle/meta/_journal.json`
- Modify: `src/db/schema.ts`
- Modify: `src/lib/store/types.ts`
- Modify: `src/lib/store/memory.ts`
- Modify: `src/db/store.ts`
- Modify: `tests/postgres.test.ts` (truncate list and one skippable test)
- Test: `tests/research-partials.test.ts`

**Interfaces:**
- Consumes: `GapItem` fields from Task 1, except the store persists rows and does not import the merge.
- Produces:
  - `Project.systemKey: string | null` and `Project.gscProperty: string | null`. Existing `create` leaves both null. `ProjectDraft.gscProperty` is optional. `update` preserves `systemKey` and preserves `gscProperty` when the draft omits it.
  - `projects.getBySystemKey(systemKey: string): Promise<Project | null>`
  - `projects.getByGscProperty(gscProperty: string): Promise<Project | null>`
  - `projects.insertSystemProject(draft: SystemProjectDraft): Promise<Project>` throws `SystemProjectConflict` when `systemKey` already exists.
  - `projects.update` returns `null` and writes nothing when `systemKey !== null`. `projects.delete` returns `false` and deletes nothing when `systemKey !== null`.
  - `stores.gsc.upsertRows(projectId, period, rows): Promise<number>` conflict key `(projectId, period, query, page ?? "")`.
  - `stores.gsc.listPeriod(projectId, period): Promise<GscSnapshotRow[]>`
  - `stores.gsc.latestPeriod(projectId): Promise<string | null>` greatest `YYYY-MM` string.
  - `stores.gsc.countRows(projectId): Promise<number>`
  - `stores.keywordGaps.insertRun(input): Promise<KeywordGapRun & { items: KeywordGapItemRow[] }>`
  - `stores.keywordGaps.latestRun(projectId)` and `getRun(projectId, runId)` return the run plus items, or null.
  - `SystemProjectConflict` from `src/lib/projects/system.ts`.

`SystemProjectDraft` is `{ systemKey: "prospects"; name: string; primaryDomain: string; competitorDomains: string[]; monthlyApiBudgetUsd: number; crawlPageCap: number; gscProperty: null }`.

`GscSnapshotDraft` is `{ query: string; page: string | null; clicks: number; impressions: number; ctr: number; position: number }`.

`KeywordGapItemDraft` is `{ list: "missing" | "weak"; keyword: string; searchVolume: number | null; keywordDifficulty: number | null; intent: string | null; ourPosition: number | null; bestCompetitor: string; bestCompetitorPosition: number | null; competitors: GapCompetitor[]; score: number | null }`.

- [ ] **Step 1: Write the failing memory test**

Append this describe to `tests/research-partials.test.ts`:

Add these imports at the top of `tests/research-partials.test.ts`, next to the existing imports:

```ts
import { SystemProjectConflict } from "@/lib/projects/system";
import { createMemoryStores } from "@/lib/store/memory";
```

Append this describe:

```ts
describe("research partials stores", () => {
  it("stores a system project, collapses null GSC pages, and keeps two gap keywords that differ only by case", async () => {
    const stores = createMemoryStores();
    const client = await stores.projects.create({
      name: "Riverbend",
      primaryDomain: "riverbend.example",
      competitorDomains: ["homeschoolhive.example"],
      monthlyApiBudgetUsd: 40,
    });
    expect(client.systemKey).toBeNull();
    expect(client.gscProperty).toBeNull();

    const prospects = await stores.projects.insertSystemProject({
      systemKey: "prospects",
      name: "Prospects",
      primaryDomain: "prospects.example",
      competitorDomains: [],
      monthlyApiBudgetUsd: 20,
      crawlPageCap: 1,
      gscProperty: null,
    });
    await expect(stores.projects.insertSystemProject({
      systemKey: "prospects",
      name: "Other",
      primaryDomain: "other.example",
      competitorDomains: [],
      monthlyApiBudgetUsd: 20,
      crawlPageCap: 1,
      gscProperty: null,
    })).rejects.toBeInstanceOf(SystemProjectConflict);
    expect(await stores.projects.getBySystemKey("prospects")).toMatchObject({ id: prospects.id, name: "Prospects" });
    const refused = await stores.projects.update(prospects.id, {
      name: "Renamed",
      primaryDomain: prospects.primaryDomain,
      competitorDomains: [],
      monthlyApiBudgetUsd: 20,
      crawlPageCap: 1,
    });
    expect(refused).toBeNull();
    expect((await stores.projects.get(prospects.id))?.name).toBe("Prospects");
    expect(await stores.projects.delete(prospects.id)).toBe(false);

    await stores.projects.update(client.id, {
      name: client.name,
      primaryDomain: client.primaryDomain,
      competitorDomains: client.competitorDomains,
      monthlyApiBudgetUsd: 40,
      gscProperty: "sc-domain:riverbend.example",
    });
    expect(await stores.projects.getByGscProperty("sc-domain:riverbend.example")).toMatchObject({ id: client.id });

    expect(await stores.gsc.upsertRows(client.id, "2026-10", [
      { query: "apple pie near me", page: null, clicks: 40, impressions: 900, ctr: 40 / 900, position: 6.2 },
    ])).toBe(1);
    expect(await stores.gsc.upsertRows(client.id, "2026-10", [
      { query: "apple pie near me", page: null, clicks: 41, impressions: 900, ctr: 41 / 900, position: 6.2 },
    ])).toBe(1);
    const rows = await stores.gsc.listPeriod(client.id, "2026-10");
    expect(rows).toHaveLength(1);
    expect(rows[0]?.clicks).toBe(41);
    expect(await stores.gsc.latestPeriod(client.id)).toBe("2026-10");

    const run = await stores.keywordGaps.insertRun({
      projectId: client.id,
      competitors: ["homeschoolhive.example"],
      locationCode: 2840,
      languageCode: "en",
      limit: 50,
      createdAt: new Date("2026-10-02T00:00:00.000Z"),
      items: [
        {
          list: "missing",
          keyword: "Pie",
          searchVolume: 10,
          keywordDifficulty: 2,
          intent: null,
          ourPosition: null,
          bestCompetitor: "homeschoolhive.example",
          bestCompetitorPosition: 3,
          competitors: [{ domain: "homeschoolhive.example", position: 3, url: null }],
          score: 5,
        },
      ],
    });
    await expect(stores.keywordGaps.insertRun({
      projectId: client.id,
      competitors: ["homeschoolhive.example"],
      locationCode: 2840,
      languageCode: "en",
      limit: 50,
      createdAt: new Date("2026-10-03T00:00:00.000Z"),
      items: [
        {
          list: "missing",
          keyword: "Pie",
          searchVolume: 10,
          keywordDifficulty: 2,
          intent: null,
          ourPosition: null,
          bestCompetitor: "homeschoolhive.example",
          bestCompetitorPosition: 3,
          competitors: [{ domain: "homeschoolhive.example", position: 3, url: null }],
          score: 5,
        },
        {
          list: "missing",
          keyword: "pie",
          searchVolume: 11,
          keywordDifficulty: 2,
          intent: null,
          ourPosition: null,
          bestCompetitor: "homeschoolhive.example",
          bestCompetitorPosition: 4,
          competitors: [{ domain: "homeschoolhive.example", position: 4, url: null }],
          score: 5.5,
        },
      ],
    })).rejects.toThrow(/keyword/i);
    expect((await stores.keywordGaps.latestRun(client.id))?.id).toBe(run.id);
    expect(await stores.projects.delete(client.id)).toBe(true);
    expect(await stores.keywordGaps.getRun(client.id, run.id)).toBeNull();
    expect(await stores.gsc.countRows(client.id)).toBe(0);
  });
});
```

The second `insertRun` is expected to throw because one run cannot store both `Pie` and `pie` on the missing list. The memory store enforces `(runId, list, keyword.toLowerCase())` and throws `Error("Duplicate keyword in this gap run.")`.

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run tests/research-partials.test.ts`

Expected: FAIL. `stores.projects.insertSystemProject` is not a function, or `SystemProjectConflict` cannot be imported.

- [ ] **Step 3: Add the migration and the Drizzle schema**

Create `drizzle/0005_research_partials.sql`:

```sql
ALTER TABLE "projects" ADD COLUMN "system_key" text;--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "gsc_property" text;--> statement-breakpoint
CREATE UNIQUE INDEX "projects_system_key" ON "projects" USING btree ("system_key");--> statement-breakpoint
CREATE UNIQUE INDEX "projects_gsc_property" ON "projects" USING btree ("gsc_property");--> statement-breakpoint
CREATE TABLE "gsc_query_snapshots" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"period" text NOT NULL,
	"query" text NOT NULL,
	"page" text,
	"clicks" integer NOT NULL,
	"impressions" integer NOT NULL,
	"ctr" numeric(8, 6) NOT NULL,
	"position" numeric(8, 2) NOT NULL
);--> statement-breakpoint
ALTER TABLE "gsc_query_snapshots" ADD CONSTRAINT "gsc_query_snapshots_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "gsc_query_snapshots_identity" ON "gsc_query_snapshots" USING btree ("project_id", "period", "query", coalesce("page", ''));--> statement-breakpoint
CREATE TABLE "keyword_gap_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"competitors" jsonb NOT NULL,
	"location_code" integer NOT NULL,
	"language_code" text NOT NULL,
	"limit" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
ALTER TABLE "keyword_gap_runs" ADD CONSTRAINT "keyword_gap_runs_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE TABLE "keyword_gap_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"run_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"list" text NOT NULL,
	"keyword" text NOT NULL,
	"search_volume" integer,
	"keyword_difficulty" numeric(8, 2),
	"intent" text,
	"our_position" integer,
	"best_competitor" text NOT NULL,
	"best_competitor_position" integer,
	"competitors" jsonb NOT NULL,
	"score" numeric(14, 4)
);--> statement-breakpoint
ALTER TABLE "keyword_gap_items" ADD CONSTRAINT "keyword_gap_items_run_id_keyword_gap_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."keyword_gap_runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "keyword_gap_items" ADD CONSTRAINT "keyword_gap_items_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "keyword_gap_items_identity" ON "keyword_gap_items" USING btree ("run_id", "list", lower("keyword"));
```

Do not add a file under `drizzle/meta/` except the journal. Append this entry to `drizzle/meta/_journal.json` after `0004_audit_continuation` and keep `idx` 5:

```json
{
  "idx": 5,
  "version": "7",
  "when": 1793400000000,
  "tag": "0005_research_partials",
  "breakpoints": true
}
```

In `src/db/schema.ts`, add columns on `projects` after `rankCompetitorDomains`:

```ts
systemKey: text("system_key"),
gscProperty: text("gsc_property"),
```

Add table extras on `projects`. The table currently has no index callback. Change it to `pgTable("projects", { ... }, (table) => [uniqueIndex("projects_system_key").on(table.systemKey), uniqueIndex("projects_gsc_property").on(table.gscProperty)])`.

Add these tables after `projects`:

```ts
export const gscQuerySnapshots = pgTable(
  "gsc_query_snapshots",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    period: text("period").notNull(),
    query: text("query").notNull(),
    page: text("page"),
    clicks: integer("clicks").notNull(),
    impressions: integer("impressions").notNull(),
    ctr: numeric("ctr", { precision: 8, scale: 6 }).notNull(),
    position: numeric("position", { precision: 8, scale: 2 }).notNull(),
  },
  (table) => [uniqueIndex("gsc_query_snapshots_identity").on(table.projectId, table.period, table.query, sql`coalesce(${table.page}, '')`)],
);

export const keywordGapRuns = pgTable("keyword_gap_runs", {
  id: uuid("id").primaryKey().defaultRandom(),
  projectId: uuid("project_id")
    .notNull()
    .references(() => projects.id, { onDelete: "cascade" }),
  competitors: jsonb("competitors").$type<string[]>().notNull(),
  locationCode: integer("location_code").notNull(),
  languageCode: text("language_code").notNull(),
  limit: integer("limit").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const keywordGapItems = pgTable(
  "keyword_gap_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    runId: uuid("run_id")
      .notNull()
      .references(() => keywordGapRuns.id, { onDelete: "cascade" }),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    list: text("list").notNull(),
    keyword: text("keyword").notNull(),
    searchVolume: integer("search_volume"),
    keywordDifficulty: numeric("keyword_difficulty", { precision: 8, scale: 2 }),
    intent: text("intent"),
    ourPosition: integer("our_position"),
    bestCompetitor: text("best_competitor").notNull(),
    bestCompetitorPosition: integer("best_competitor_position"),
    competitors: jsonb("competitors").$type<Array<{ domain: string; position: number | null; url: string | null }>>().notNull(),
    score: numeric("score", { precision: 14, scale: 4 }),
  },
  (table) => [uniqueIndex("keyword_gap_items_identity").on(table.runId, table.list, sql`lower(${table.keyword})`)],
);
```

- [ ] **Step 4: Extend the store types and both implementations**

Create `src/lib/projects/system.ts` with the conflict class used by both stores. Task 6 fills in `ensureProspectsProject` and `clientProjects`. This task exports only the error:

```ts
export class SystemProjectConflict extends Error {
  constructor() {
    super("A project with this system key already exists.");
    this.name = "SystemProjectConflict";
  }
}
```

In `src/lib/store/types.ts`, add the two fields to `Project` and the optional field to `ProjectDraft`:

```ts
systemKey: string | null;
gscProperty: string | null;
```

```ts
gscProperty?: string | null;
```

Add the store types and put `gsc: GscStore` and `keywordGaps: KeywordGapStore` on `Stores`:

```ts
export type SystemProjectDraft = {
  systemKey: "prospects";
  name: string;
  primaryDomain: string;
  competitorDomains: string[];
  monthlyApiBudgetUsd: number;
  crawlPageCap: number;
  gscProperty: null;
};

export type GscSnapshotRow = {
  id: string;
  projectId: string;
  period: string;
  query: string;
  page: string | null;
  clicks: number;
  impressions: number;
  ctr: number;
  position: number;
};

export type GscSnapshotDraft = Omit<GscSnapshotRow, "id" | "projectId">;

export interface GscStore {
  upsertRows(projectId: string, period: string, rows: GscSnapshotDraft[]): Promise<number>;
  listPeriod(projectId: string, period: string): Promise<GscSnapshotRow[]>;
  latestPeriod(projectId: string): Promise<string | null>;
  countRows(projectId: string): Promise<number>;
}

export type KeywordGapRun = {
  id: string;
  projectId: string;
  competitors: string[];
  locationCode: number;
  languageCode: string;
  limit: number;
  createdAt: Date;
};

export type KeywordGapItemRow = {
  id: string;
  runId: string;
  projectId: string;
  list: "missing" | "weak";
  keyword: string;
  searchVolume: number | null;
  keywordDifficulty: number | null;
  intent: string | null;
  ourPosition: number | null;
  bestCompetitor: string;
  bestCompetitorPosition: number | null;
  competitors: Array<{ domain: string; position: number | null; url: string | null }>;
  score: number | null;
};

export type KeywordGapItemDraft = Omit<KeywordGapItemRow, "id" | "runId" | "projectId">;

export interface KeywordGapStore {
  insertRun(input: {
    projectId: string;
    competitors: string[];
    locationCode: number;
    languageCode: string;
    limit: number;
    createdAt: Date;
    items: KeywordGapItemDraft[];
  }): Promise<KeywordGapRun & { items: KeywordGapItemRow[] }>;
  latestRun(projectId: string): Promise<(KeywordGapRun & { items: KeywordGapItemRow[] }) | null>;
  getRun(projectId: string, runId: string): Promise<(KeywordGapRun & { items: KeywordGapItemRow[] }) | null>;
}
```

Add these three methods to `ProjectStore`:

```ts
getBySystemKey(systemKey: string): Promise<Project | null>;
getByGscProperty(gscProperty: string): Promise<Project | null>;
insertSystemProject(draft: SystemProjectDraft): Promise<Project>;
```

Create `src/lib/store/research-memory.ts`:

```ts
import { randomUUID } from "node:crypto";
import type {
  GscSnapshotDraft,
  GscSnapshotRow,
  GscStore,
  KeywordGapItemDraft,
  KeywordGapItemRow,
  KeywordGapRun,
  KeywordGapStore,
} from "@/lib/store/types";

export function createMemoryResearchStores() {
  const gscRows = new Map<string, GscSnapshotRow>();
  const runs = new Map<string, KeywordGapRun>();
  const items = new Map<string, KeywordGapItemRow[]>();

  function gscKey(projectId: string, period: string, query: string, page: string | null) {
    return `${projectId}:${period}:${query}:${page ?? ""}`;
  }

  const gsc: GscStore = {
    async upsertRows(projectId, period, rows: GscSnapshotDraft[]) {
      for (const row of rows) {
        const key = gscKey(projectId, period, row.query, row.page);
        const current = gscRows.get(key);
        gscRows.set(key, {
          id: current?.id ?? randomUUID(),
          projectId,
          period,
          query: row.query,
          page: row.page,
          clicks: row.clicks,
          impressions: row.impressions,
          ctr: row.ctr,
          position: row.position,
        });
      }
      return rows.length;
    },
    async listPeriod(projectId, period) {
      return [...gscRows.values()].filter((row) => row.projectId === projectId && row.period === period);
    },
    async latestPeriod(projectId) {
      const periods = [...gscRows.values()].filter((row) => row.projectId === projectId).map((row) => row.period);
      periods.sort((a, b) => b.localeCompare(a));
      return periods[0] ?? null;
    },
    async countRows(projectId) {
      return [...gscRows.values()].filter((row) => row.projectId === projectId).length;
    },
  };

  function pack(run: KeywordGapRun | undefined, projectId: string) {
    if (!run || run.projectId !== projectId) return null;
    return { ...run, items: items.get(run.id) ?? [] };
  }

  const keywordGaps: KeywordGapStore = {
    async insertRun(input) {
      const seen = new Set<string>();
      for (const item of input.items) {
        const key = `${item.list}:${item.keyword.toLowerCase()}`;
        if (seen.has(key)) throw new Error("Duplicate keyword in this gap run.");
        seen.add(key);
      }
      const run: KeywordGapRun = {
        id: randomUUID(),
        projectId: input.projectId,
        competitors: [...input.competitors],
        locationCode: input.locationCode,
        languageCode: input.languageCode,
        limit: input.limit,
        createdAt: input.createdAt,
      };
      const saved: KeywordGapItemRow[] = input.items.map((item: KeywordGapItemDraft) => ({
        ...item,
        id: randomUUID(),
        runId: run.id,
        projectId: input.projectId,
        competitors: item.competitors.map((competitor) => ({ ...competitor })),
      }));
      runs.set(run.id, run);
      items.set(run.id, saved);
      return { ...run, items: saved };
    },
    async latestRun(projectId) {
      const owned = [...runs.values()].filter((run) => run.projectId === projectId);
      owned.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
      return pack(owned[0], projectId);
    },
    async getRun(projectId, runId) {
      return pack(runs.get(runId), projectId);
    },
  };

  return {
    gsc,
    keywordGaps,
    drop(projectId: string) {
      for (const [key, row] of gscRows) {
        if (row.projectId === projectId) gscRows.delete(key);
      }
      for (const [runId, run] of runs) {
        if (run.projectId === projectId) {
          runs.delete(runId);
          items.delete(runId);
        }
      }
    },
  };
}
```

In `src/lib/store/memory.ts`, construct `const research = createMemoryResearchStores()` beside the other stores. Replace the `create` project literal with the same fields it has today plus `systemKey: null` and `gscProperty: draft.gscProperty ?? null`. Replace `update` with:

```ts
async update(id, draft) {
  const current = projects.get(id);
  if (!current) return null;
  if (current.systemKey !== null) return null;
  const next: Project = {
    ...current,
    name: draft.name,
    primaryDomain: draft.primaryDomain,
    competitorDomains: draft.competitorDomains,
    monthlyApiBudgetUsd: draft.monthlyApiBudgetUsd,
    ...withCrawlDefaults(draft, current),
    ...withRankDefaults(draft, current),
    systemKey: current.systemKey,
    gscProperty: draft.gscProperty === undefined ? current.gscProperty : draft.gscProperty,
    updatedAt: new Date(),
  };
  projects.set(id, next);
  return next;
},
```

At the start of `delete`, add `const current = projects.get(id); if (current?.systemKey) return false;`. After the existing cache and spend cleanup, call `research.drop(id)`. Add these methods on `projects`:

```ts
async getBySystemKey(systemKey: string) {
  return [...projects.values()].find((project) => project.systemKey === systemKey) ?? null;
},
async getByGscProperty(gscProperty: string) {
  return [...projects.values()].find((project) => project.gscProperty === gscProperty) ?? null;
},
async insertSystemProject(draft) {
  if ([...projects.values()].some((project) => project.systemKey === draft.systemKey)) {
    throw new SystemProjectConflict();
  }
  const now = new Date();
  const defaults: ProjectDraft = {
    name: draft.name,
    primaryDomain: draft.primaryDomain,
    competitorDomains: draft.competitorDomains,
    monthlyApiBudgetUsd: draft.monthlyApiBudgetUsd,
    crawlPageCap: draft.crawlPageCap,
  };
  const project: Project = {
    id: randomUUID(),
    name: draft.name,
    primaryDomain: draft.primaryDomain,
    competitorDomains: draft.competitorDomains,
    monthlyApiBudgetUsd: draft.monthlyApiBudgetUsd,
    ...withCrawlDefaults(defaults),
    ...withRankDefaults(defaults),
    systemKey: draft.systemKey,
    gscProperty: null,
    createdAt: now,
    updatedAt: now,
  };
  projects.set(project.id, project);
  return project;
},
```

Return `gsc: research.gsc` and `keywordGaps: research.keywordGaps` from `createMemoryStores`.

Create `src/db/research-store.ts`:

```ts
import { count, desc, eq } from "drizzle-orm";
import { sql } from "drizzle-orm";
import { getDb } from "@/db/client";
import { gscQuerySnapshots, keywordGapItems, keywordGapRuns } from "@/db/schema";
import type {
  GscSnapshotDraft,
  GscSnapshotRow,
  GscStore,
  KeywordGapItemRow,
  KeywordGapRun,
  KeywordGapStore,
} from "@/lib/store/types";

function num(value: string | number | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function textNum(value: number | null): string | null {
  return value === null ? null : String(value);
}

export function createPostgresResearchStores(): { gsc: GscStore; keywordGaps: KeywordGapStore } {
  const db = getDb();

  function mapGsc(row: typeof gscQuerySnapshots.$inferSelect): GscSnapshotRow {
    return {
      id: row.id,
      projectId: row.projectId,
      period: row.period,
      query: row.query,
      page: row.page,
      clicks: row.clicks,
      impressions: row.impressions,
      ctr: num(row.ctr) ?? 0,
      position: num(row.position) ?? 0,
    };
  }

  function mapItem(row: typeof keywordGapItems.$inferSelect): KeywordGapItemRow {
    return {
      id: row.id,
      runId: row.runId,
      projectId: row.projectId,
      list: row.list === "weak" ? "weak" : "missing",
      keyword: row.keyword,
      searchVolume: row.searchVolume,
      keywordDifficulty: num(row.keywordDifficulty),
      intent: row.intent,
      ourPosition: row.ourPosition,
      bestCompetitor: row.bestCompetitor,
      bestCompetitorPosition: row.bestCompetitorPosition,
      competitors: row.competitors ?? [],
      score: num(row.score),
    };
  }

  function mapRun(row: typeof keywordGapRuns.$inferSelect): KeywordGapRun {
    return {
      id: row.id,
      projectId: row.projectId,
      competitors: row.competitors ?? [],
      locationCode: row.locationCode,
      languageCode: row.languageCode,
      limit: row.limit,
      createdAt: row.createdAt,
    };
  }

  const gsc: GscStore = {
    async upsertRows(projectId, period, rows: GscSnapshotDraft[]) {
      for (const row of rows) {
        await db.execute(sql`
          insert into gsc_query_snapshots (project_id, period, query, page, clicks, impressions, ctr, position)
          values (${projectId}, ${period}, ${row.query}, ${row.page}, ${row.clicks}, ${row.impressions}, ${row.ctr}, ${row.position})
          on conflict (project_id, period, query, (coalesce(page, '')))
          do update set clicks = excluded.clicks, impressions = excluded.impressions, ctr = excluded.ctr, position = excluded.position
        `);
      }
      return rows.length;
    },
    async listPeriod(projectId, period) {
      const rows = await db.select().from(gscQuerySnapshots).where(eq(gscQuerySnapshots.projectId, projectId));
      return rows.filter((row) => row.period === period).map(mapGsc);
    },
    async latestPeriod(projectId) {
      const rows = await db.select({ period: gscQuerySnapshots.period }).from(gscQuerySnapshots).where(eq(gscQuerySnapshots.projectId, projectId));
      const periods = [...new Set(rows.map((row) => row.period))];
      periods.sort((a, b) => b.localeCompare(a));
      return periods[0] ?? null;
    },
    async countRows(projectId) {
      const rows = await db.select({ value: count() }).from(gscQuerySnapshots).where(eq(gscQuerySnapshots.projectId, projectId));
      return Number(rows[0]?.value ?? 0);
    },
  };

  const keywordGaps: KeywordGapStore = {
    async insertRun(input) {
      return db.transaction(async (tx) => {
        const inserted = await tx
          .insert(keywordGapRuns)
          .values({
            projectId: input.projectId,
            competitors: input.competitors,
            locationCode: input.locationCode,
            languageCode: input.languageCode,
            limit: input.limit,
            createdAt: input.createdAt,
          })
          .returning();
        const run = inserted[0];
        if (!run) throw new Error("Could not save the keyword gap.");
        if (input.items.length > 0) {
          await tx.insert(keywordGapItems).values(
            input.items.map((item) => ({
              runId: run.id,
              projectId: input.projectId,
              list: item.list,
              keyword: item.keyword,
              searchVolume: item.searchVolume,
              keywordDifficulty: textNum(item.keywordDifficulty),
              intent: item.intent,
              ourPosition: item.ourPosition,
              bestCompetitor: item.bestCompetitor,
              bestCompetitorPosition: item.bestCompetitorPosition,
              competitors: item.competitors,
              score: textNum(item.score),
            })),
          );
        }
        const saved = await tx.select().from(keywordGapItems).where(eq(keywordGapItems.runId, run.id));
        return { ...mapRun(run), items: saved.map(mapItem) };
      });
    },
    async latestRun(projectId) {
      const rows = await db
        .select()
        .from(keywordGapRuns)
        .where(eq(keywordGapRuns.projectId, projectId))
        .orderBy(desc(keywordGapRuns.createdAt))
        .limit(1);
      const run = rows[0];
      if (!run) return null;
      const saved = await db.select().from(keywordGapItems).where(eq(keywordGapItems.runId, run.id));
      return { ...mapRun(run), items: saved.map(mapItem) };
    },
    async getRun(projectId, runId) {
      const rows = await db.select().from(keywordGapRuns).where(eq(keywordGapRuns.id, runId)).limit(1);
      const run = rows[0];
      if (!run || run.projectId !== projectId) return null;
      const saved = await db.select().from(keywordGapItems).where(eq(keywordGapItems.runId, run.id));
      return { ...mapRun(run), items: saved.map(mapItem) };
    },
  };

  return { gsc, keywordGaps };
}
```

In `src/db/store.ts`, import `createPostgresResearchStores` and `SystemProjectConflict`. Add `systemKey: row.systemKey ?? null` and `gscProperty: row.gscProperty ?? null` inside `mapProject`. In `create`, set `gscProperty: draft.gscProperty ?? null` and do not set `systemKey`. Replace `update` and `delete` with:

```ts
async update(id, draft) {
  const current = await db.select().from(projects).where(eq(projects.id, id)).limit(1);
  const row = current[0];
  if (!row) return null;
  if (row.systemKey !== null) return null;
  const rank = withRankDefaults(draft, mapProject(row));
  const rows = await db
    .update(projects)
    .set({
      name: draft.name,
      primaryDomain: draft.primaryDomain,
      competitorDomains: draft.competitorDomains,
      monthlyApiBudgetUsd: draft.monthlyApiBudgetUsd === null ? null : draft.monthlyApiBudgetUsd.toFixed(2),
      ...(draft.crawlPageCap === undefined ? {} : { crawlPageCap: draft.crawlPageCap }),
      ...(draft.cmsProvider === undefined ? {} : { cmsProvider: draft.cmsProvider }),
      ...(draft.gscProperty === undefined ? {} : { gscProperty: draft.gscProperty }),
      locationCode: rank.locationCode,
      languageCode: rank.languageCode,
      devices: rank.devices,
      rankCompetitorDomains: rank.rankCompetitorDomains,
      updatedAt: new Date(),
    })
    .where(eq(projects.id, id))
    .returning();
  return rows[0] ? mapProject(rows[0]) : null;
},
async delete(id) {
  const current = await db.select().from(projects).where(eq(projects.id, id)).limit(1);
  if (current[0]?.systemKey) return false;
  const rows = await db.delete(projects).where(eq(projects.id, id)).returning({ id: projects.id });
  return rows.length > 0;
},
```

Add:

```ts
async getBySystemKey(systemKey: string) {
  const rows = await db.select().from(projects).where(eq(projects.systemKey, systemKey)).limit(1);
  return rows[0] ? mapProject(rows[0]) : null;
},
async getByGscProperty(gscProperty: string) {
  const rows = await db.select().from(projects).where(eq(projects.gscProperty, gscProperty)).limit(1);
  return rows[0] ? mapProject(rows[0]) : null;
},
async insertSystemProject(draft) {
  try {
    const rows = await db
      .insert(projects)
      .values({
        name: draft.name,
        primaryDomain: draft.primaryDomain,
        competitorDomains: draft.competitorDomains,
        monthlyApiBudgetUsd: draft.monthlyApiBudgetUsd.toFixed(2),
        crawlPageCap: draft.crawlPageCap,
        systemKey: draft.systemKey,
        gscProperty: null,
      })
      .returning();
    const row = rows[0];
    if (!row) throw new Error("Could not create the Prospects project.");
    return mapProject(row);
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && (error as { code?: string }).code === "23505") {
      throw new SystemProjectConflict();
    }
    throw error;
  }
},
```

Call `createPostgresResearchStores()` once inside `createPostgresStores` and return `gsc` and `keywordGaps` on that object. The upsert SQL uses `on conflict (project_id, period, query, (coalesce(page, '')))`, which matches the expression unique index `gsc_query_snapshots_identity`.

Replace the truncate in `tests/postgres.test.ts` with:

```ts
await sql`truncate table keyword_gap_items, keyword_gap_runs, gsc_query_snapshots, api_spend, api_cache, projects cascade`;
```

Add this `it` inside the existing `describe.skipIf(!ready)` block:

```ts
it("upserts a query-only GSC row onto the coalesce key", async () => {
  const project = await stores.projects.create({
    name: "GSC river",
    primaryDomain: "gsc.example",
    competitorDomains: [],
    monthlyApiBudgetUsd: null,
  });
  await stores.gsc.upsertRows(project.id, "2026-10", [
    { query: "apple pie near me", page: null, clicks: 40, impressions: 900, ctr: 40 / 900, position: 6.2 },
  ]);
  await stores.gsc.upsertRows(project.id, "2026-10", [
    { query: "apple pie near me", page: null, clicks: 44, impressions: 900, ctr: 44 / 900, position: 6.2 },
  ]);
  const rows = await stores.gsc.listPeriod(project.id, "2026-10");
  expect(rows).toHaveLength(1);
  expect(rows[0]?.clicks).toBe(44);
  await stores.projects.delete(project.id);
});
```

- [ ] **Step 5: Run the tests**

Run: `npx vitest run tests/research-partials.test.ts tests/postgres.test.ts`

Expected: `research-partials` PASS. `postgres` PASS when `postgres://seo:seo@localhost:5432/seo_test` accepts connections, and the suite is skipped when it does not. A skip is a pass for this task. A connection that then fails the new assertion is a failure.

- [ ] **Step 6: Commit**

```bash
git add drizzle/0005_research_partials.sql drizzle/meta/_journal.json src/db/schema.ts src/db/store.ts src/db/research-store.ts src/lib/store/types.ts src/lib/store/memory.ts src/lib/store/research-memory.ts src/lib/projects/system.ts tests/research-partials.test.ts tests/postgres.test.ts
git commit -m "feat: add research partials tables and store twins"
```

---

### Task 3: Domain overview, history, and relevant pages

**Files:**
- Modify: `src/lib/cache/ttl.ts`
- Modify: `src/lib/cost/estimates.ts`
- Modify: `src/lib/dataforseo/types.ts`
- Modify: `src/lib/dataforseo/tasks.ts`
- Modify: `src/lib/dataforseo/mock.ts`
- Modify: `src/lib/dataforseo/normalize.ts`
- Modify: `src/lib/dataforseo/client.ts`
- Modify: `src/lib/research/service.ts`
- Test: `tests/dataforseo.test.ts`
- Test: `tests/ttl-cost.test.ts`

**Interfaces:**
- Consumes: `envelope`, `stem`, `keywordItem`, `volume`, `readEnvelope`, `num`, `str`, `isRecord`, and `runCachedQuery` as they exist today.
- Produces:
  - Endpoint ids `labs.domain_rank_overview`, `labs.historical_rank_overview`, `labs.relevant_pages`.
  - `estimateDomainRankOverview(): number` → `0.02`
  - `estimateHistoricalRankOverview(): number` → `0.02`
  - `estimateRelevantPages(limit: number): number` → `0.01 + 0.0001 × limit`, rounded like the other guards.
  - `domainRankOverviewTask({ target, market })` and `historicalRankOverviewTask({ target, market })` return `{ target, location_code, language_code }` and no `limit`.
  - `relevantPagesTask({ target, market, limit })` returns those fields plus `limit` clamped by `LIMITS.pages = { default: 20, max: 100 }` and `order_by: ["metrics.organic.etv,desc"]`.
  - `DomainOverviewRow`, `DomainHistoryRow`, `RelevantPageRow`.
  - `normalizeDomainOverview`, `normalizeDomainHistory`, `normalizeRelevantPages`.
  - `runDomainRankOverview`, `runHistoricalRankOverview`, `runRelevantPages`, each `Promise<QueryOutcome<...>>` with the same `ResearchContext` shape as `runRankedKeywords`.
  - The overlap mock, when `intersections` is not false, appends `` `${stem(target1)} weak spot` `` after the current four phrases and before the limit slice. First-domain rank is 14 and second-domain rank is 4. The original four phrases keep first rank `index + 2` and second rank `index + 5`.

- [ ] **Step 1: Write the failing test**

Append to `tests/ttl-cost.test.ts` inside the TTL test:

```ts
expect(CACHE_TTL_MS["labs.domain_rank_overview"]).toBe(14 * DAY_MS);
expect(CACHE_TTL_MS["labs.historical_rank_overview"]).toBe(14 * DAY_MS);
expect(CACHE_TTL_MS["labs.relevant_pages"]).toBe(14 * DAY_MS);
```

Append inside the cost test, and import the three new estimate functions:

```ts
expect(estimateDomainRankOverview()).toBe(0.02);
expect(estimateHistoricalRankOverview()).toBe(0.02);
expect(estimateRelevantPages(20)).toBe(0.012);
expect(estimateDomainRankOverview() + estimateHistoricalRankOverview() + estimateRelevantPages(20) + estimateRankedKeywords(20)).toBeCloseTo(0.064, 6);
```

Append to `tests/dataforseo.test.ts`:

```ts
import { isWeakOverlap } from "@/lib/research/gap";
import { domainRankOverviewTask, historicalRankOverviewTask, relevantPagesTask } from "@/lib/dataforseo/tasks";
import { normalizeDomainHistory, normalizeDomainOverview, normalizeRelevantPages } from "@/lib/dataforseo/normalize";

describe("domain overview fixtures", () => {
  it("pins Riverbend overview, the October 2026 history pair, and etv page order", () => {
    const market = DEFAULT_MARKET;
    const overview = normalizeDomainOverview(buildMockPayload("labs.domain_rank_overview", domainRankOverviewTask({ target: "riverbend.example", market })));
    expect(overview.rows[0]).toMatchObject({
      target: "riverbend.example",
      organicCount: 244,
      organicEtv: 1275,
      organicPos1: 8,
      organicPos2_3: 16,
      organicPos4_10: 40,
      organicPos11_20: 30,
      paidEtv: 36,
      paidCount: 9,
    });
    expect(overview.meta).toMatchObject({ totalCount: 1, organicEtv: 1275, organicCount: 244 });
    expect(overview.costUsd).toBe(0.02);

    const history = normalizeDomainHistory(buildMockPayload("labs.historical_rank_overview", historicalRankOverviewTask({ target: "riverbend.example", market })));
    expect(history.rows).toHaveLength(12);
    expect(history.rows[0]).toMatchObject({ year: 2025, month: 11, organicCount: 200, organicEtv: 1000 });
    expect(history.rows[11]).toMatchObject({ year: 2026, month: 10, organicCount: 244, organicEtv: 1275 });

    const pages = normalizeRelevantPages(buildMockPayload("labs.relevant_pages", relevantPagesTask({ target: "riverbend.example", market, limit: 20 })));
    expect(pages.rows.map((row) => row.url)).toEqual([
      "https://riverbend.example/",
      "https://riverbend.example/menu",
      "https://riverbend.example/order",
      "https://riverbend.example/about",
    ]);
    expect(pages.rows.map((row) => row.organicEtv)).toEqual([500, 220, 140, 60]);
  });

  it("keeps the weak-spot overlap row and drops the original four from the weak filter", () => {
    const raw = buildMockPayload("labs.domain_intersection", {
      target1: "riverbend.example",
      target2: "homeschoolhive.example",
      intersections: true,
      limit: 10,
      location_code: 2840,
      language_code: "en",
    });
    const rows = normalizeIntersection(raw).rows;
    expect(rows.filter((row) => isWeakOverlap(row)).map((row) => row.keyword)).toEqual(["riverbend weak spot"]);
    expect(rows.filter((row) => !isWeakOverlap(row))).toHaveLength(4);
  });
});
```

`normalizeIntersection` is already imported in that test file. Add it to the import if the existing import list does not include it. The file already imports `normalizeEndpoint`. Import `normalizeIntersection` from the same module.

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run tests/dataforseo.test.ts tests/ttl-cost.test.ts`

Expected: FAIL. `CACHE_TTL_MS["labs.domain_rank_overview"]` is missing, or `buildMockPayload` has no matching case.

- [ ] **Step 3: Add the endpoint plumbing and fixtures**

Add the three ids to `ENDPOINTS` in `src/lib/cache/ttl.ts` after `labs.bulk_traffic_estimation`. Add the three `CACHE_TTL_MS` entries at `14 * DAY_MS`. Add these arms to `endpointLabel` before the closing brace:

```ts
case "labs.domain_rank_overview":
  return "Domain overview";
case "labs.historical_rank_overview":
  return "Domain history";
case "labs.relevant_pages":
  return "Top pages";
```

Add to `src/lib/cost/estimates.ts`:

```ts
export function estimateDomainRankOverview(): number {
  return 0.02;
}

export function estimateHistoricalRankOverview(): number {
  return 0.02;
}

export function estimateRelevantPages(limit: number): number {
  return round(TASK_USD + limit * ROW_USD);
}
```

Add the row types to `src/lib/dataforseo/types.ts`:

```ts
export type DomainOverviewRow = {
  target: string;
  organicEtv: number | null;
  organicCount: number | null;
  organicPos1: number | null;
  organicPos2_3: number | null;
  organicPos4_10: number | null;
  organicPos11_20: number | null;
  paidEtv: number | null;
  paidCount: number | null;
};

export type DomainHistoryRow = {
  year: number;
  month: number;
  organicEtv: number | null;
  organicCount: number | null;
};

export type RelevantPageRow = {
  url: string;
  organicEtv: number | null;
  organicCount: number | null;
  organicPos1: number | null;
};
```

Add `pages: { default: 20, max: 100 }` to `LIMITS`. Add:

```ts
export function domainRankOverviewTask(input: { target: string; market: Market }) {
  return {
    target: input.target,
    location_code: input.market.locationCode,
    language_code: input.market.languageCode,
  };
}

export function historicalRankOverviewTask(input: { target: string; market: Market }) {
  return {
    target: input.target,
    location_code: input.market.locationCode,
    language_code: input.market.languageCode,
  };
}

export function relevantPagesTask(input: { target: string; market: Market; limit: number }) {
  return {
    target: input.target,
    location_code: input.market.locationCode,
    language_code: input.market.languageCode,
    limit: clampLimit(input.limit, LIMITS.pages.max, LIMITS.pages.default),
    order_by: ["metrics.organic.etv,desc"],
  };
}
```

Add the three paths to `PATHS` in `src/lib/dataforseo/client.ts`:

```ts
"labs.domain_rank_overview": "domain_rank_overview",
"labs.historical_rank_overview": "historical_rank_overview",
"labs.relevant_pages": "relevant_pages",
```

In `src/lib/dataforseo/mock.ts`, import the three estimate functions. Add these cases before the closing of `buildMockPayload`. A target other than `riverbend.example` still returns a row so a typed prospect domain renders. History uses the same twelve months for every target.

```ts
case "labs.domain_rank_overview": {
  const target = typeof task.target === "string" ? task.target : "example.com";
  const nameLength = stem(target).length;
  const metrics = target === "riverbend.example"
    ? { organic: { etv: 1275, count: 244, pos_1: 8, pos_2_3: 16, pos_4_10: 40, pos_11_20: 30 }, paid: { etv: 36, count: 9 } }
    : { organic: { etv: 400 + nameLength * 10, count: 100 + nameLength, pos_1: 1, pos_2_3: 2, pos_4_10: 3, pos_11_20: 4 }, paid: { etv: nameLength, count: 1 } };
  return envelope(["v3", "dataforseo_labs", "google", "domain_rank_overview", "live"], task, estimateDomainRankOverview(), {
    target,
    items_count: 1,
    total_count: 1,
    items: [{ target, metrics }],
  });
}
case "labs.historical_rank_overview": {
  const target = typeof task.target === "string" ? task.target : "example.com";
  const items = Array.from({ length: 12 }, (_, index) => {
    const absolute = 2025 * 12 + 10 + index;
    return {
      year: Math.floor(absolute / 12),
      month: (absolute % 12) + 1,
      metrics: { organic: { count: 200 + index * 4, etv: 1000 + index * 25 } },
    };
  });
  return envelope(["v3", "dataforseo_labs", "google", "historical_rank_overview", "live"], task, estimateHistoricalRankOverview(), {
    target,
    items_count: items.length,
    total_count: items.length,
    items,
  });
}
case "labs.relevant_pages": {
  const target = typeof task.target === "string" ? task.target : "example.com";
  const limit = typeof task.limit === "number" ? task.limit : 20;
  const pages = [
    { path: "/", etv: 500, count: 40, pos_1: 4 },
    { path: "/menu", etv: 220, count: 18, pos_1: 2 },
    { path: "/order", etv: 140, count: 11, pos_1: 1 },
    { path: "/about", etv: 60, count: 4, pos_1: 0 },
  ].slice(0, Math.min(limit, 4));
  return envelope(["v3", "dataforseo_labs", "google", "relevant_pages", "live"], task, estimateRelevantPages(limit), {
    target,
    total_count: 4,
    items_count: pages.length,
    items: pages.map((page) => ({
      page_address: `https://${target}${page.path}`,
      metrics: { organic: { etv: page.etv, count: page.count, pos_1: page.pos_1 } },
    })),
  });
}
```

Replace the `labs.domain_intersection` phrase construction with:

```ts
const shared = intersections
  ? [`${left} ${right}`, `compare ${left} and ${right}`, `${left} alternative`, `${right} alternative`]
  : [`${left} exclusive guide`, `${left} case study`, `switch from ${right}`, `${left} features`];
if (intersections) shared.push(`${left} weak spot`);
const phrases = shared.slice(0, Math.min(limit, shared.length));
```

Replace the `first_domain_serp_element` / `second_domain_serp_element` object inside that case's `items.map` with:

```ts
const weakSpot = intersections && keyword.endsWith(" weak spot");
first_domain_serp_element: {
  type: "organic",
  rank_group: weakSpot ? 14 : index + 2,
  url: `https://${target1}/${keyword.replace(/\s+/g, "-")}`,
  etv: weakSpot ? 30 : 80 - index * 10,
},
second_domain_serp_element: intersections
  ? {
      type: "organic",
      rank_group: weakSpot ? 4 : index + 5,
      url: `https://${target2}/${keyword.replace(/\s+/g, "-")}`,
      etv: weakSpot ? 70 : 40 - index * 5,
    }
  : null,
```

Add the normalizers to `src/lib/dataforseo/normalize.ts` and these arms to `normalizeEndpoint`:

```ts
case "labs.domain_rank_overview":
  return normalizeDomainOverview(raw);
case "labs.historical_rank_overview":
  return normalizeDomainHistory(raw);
case "labs.relevant_pages":
  return normalizeRelevantPages(raw);
```

```ts
export function normalizeDomainOverview(raw: unknown): Normalized<DomainOverviewRow> & { costUsd: number } {
  const { costUsd, result } = readEnvelope(raw);
  const items = Array.isArray(result.items) ? result.items : [];
  const item = items.find(isRecord);
  const metrics = item && isRecord(item.metrics) ? item.metrics : null;
  const organic = metrics && isRecord(metrics.organic) ? metrics.organic : null;
  const paid = metrics && isRecord(metrics.paid) ? metrics.paid : null;
  const target = str(result.target) ?? (item ? str(item.target) : null);
  if (!metrics || !target) return { costUsd, rows: [], meta: { totalCount: 0, itemsCount: 0, organicEtv: null, organicCount: null } };
  const row: DomainOverviewRow = {
    target,
    organicEtv: organic ? num(organic.etv) : null,
    organicCount: organic ? num(organic.count) : null,
    organicPos1: organic ? num(organic.pos_1) : null,
    organicPos2_3: organic ? num(organic.pos_2_3) : null,
    organicPos4_10: organic ? num(organic.pos_4_10) : null,
    organicPos11_20: organic ? num(organic.pos_11_20) : null,
    paidEtv: paid ? num(paid.etv) : null,
    paidCount: paid ? num(paid.count) : null,
  };
  return { costUsd, rows: [row], meta: { totalCount: 1, itemsCount: 1, organicEtv: row.organicEtv, organicCount: row.organicCount } };
}

export function normalizeDomainHistory(raw: unknown): Normalized<DomainHistoryRow> & { costUsd: number } {
  const { costUsd, result } = readEnvelope(raw);
  const items = Array.isArray(result.items) ? result.items : [];
  const rows = items.flatMap((item) => {
    if (!isRecord(item)) return [];
    const year = num(item.year);
    const month = num(item.month);
    if (year === null || month === null) return [];
    const organic = isRecord(item.metrics) && isRecord(item.metrics.organic) ? item.metrics.organic : {};
    return [{ year, month, organicEtv: num(organic.etv), organicCount: num(organic.count) }];
  });
  rows.sort((a, b) => a.year - b.year || a.month - b.month);
  const kept = rows.slice(-12);
  return { costUsd, rows: kept, meta: { totalCount: kept.length, itemsCount: kept.length } };
}

export function normalizeRelevantPages(raw: unknown): Normalized<RelevantPageRow> & { costUsd: number } {
  const { costUsd, result } = readEnvelope(raw);
  const items = Array.isArray(result.items) ? result.items : [];
  const rows = items.flatMap((item) => {
    if (!isRecord(item)) return [];
    const url = str(item.page_address);
    if (!url) return [];
    const organic = isRecord(item.metrics) && isRecord(item.metrics.organic) ? item.metrics.organic : {};
    return [{ url, organicEtv: num(organic.etv), organicCount: num(organic.count), organicPos1: num(organic.pos_1) }];
  });
  return { costUsd, rows, meta: metaOf(result) };
}
```

Add the three runners to `src/lib/research/service.ts`. Each one builds its task, then calls `runCachedQuery` with that endpoint's TTL and estimate. `fetchVendor` calls `vendorCall` with the same task. `runRelevantPages` estimates `estimateRelevantPages(task.limit)`.

```ts
export async function runDomainRankOverview(
  ctx: ResearchContext,
  input: { projectId: string; target: string; market: Market; refresh: boolean },
): Promise<QueryOutcome<DomainOverviewRow>> {
  const task = domainRankOverviewTask(input);
  return runCachedQuery({
    stores: ctx.stores,
    projectId: input.projectId,
    endpoint: "labs.domain_rank_overview",
    params: task,
    ttlMs: CACHE_TTL_MS["labs.domain_rank_overview"],
    estimateUsd: estimateDomainRankOverview(),
    budgetSource: ctx.budgetSource,
    refresh: input.refresh,
    now: nowOf(ctx),
    fetchVendor: () => vendorCall(ctx.client, "labs.domain_rank_overview", task, ctx.budgetSource),
  });
}

export async function runHistoricalRankOverview(
  ctx: ResearchContext,
  input: { projectId: string; target: string; market: Market; refresh: boolean },
): Promise<QueryOutcome<DomainHistoryRow>> {
  const task = historicalRankOverviewTask(input);
  return runCachedQuery({
    stores: ctx.stores,
    projectId: input.projectId,
    endpoint: "labs.historical_rank_overview",
    params: task,
    ttlMs: CACHE_TTL_MS["labs.historical_rank_overview"],
    estimateUsd: estimateHistoricalRankOverview(),
    budgetSource: ctx.budgetSource,
    refresh: input.refresh,
    now: nowOf(ctx),
    fetchVendor: () => vendorCall(ctx.client, "labs.historical_rank_overview", task, ctx.budgetSource),
  });
}

export async function runRelevantPages(
  ctx: ResearchContext,
  input: { projectId: string; target: string; market: Market; limit: number; refresh: boolean },
): Promise<QueryOutcome<RelevantPageRow>> {
  const task = relevantPagesTask(input);
  return runCachedQuery({
    stores: ctx.stores,
    projectId: input.projectId,
    endpoint: "labs.relevant_pages",
    params: task,
    ttlMs: CACHE_TTL_MS["labs.relevant_pages"],
    estimateUsd: estimateRelevantPages(task.limit),
    budgetSource: ctx.budgetSource,
    refresh: input.refresh,
    now: nowOf(ctx),
    fetchVendor: () => vendorCall(ctx.client, "labs.relevant_pages", task, ctx.budgetSource),
  });
}
```

- [ ] **Step 4: Run the tests**

Run: `npx vitest run tests/dataforseo.test.ts tests/ttl-cost.test.ts && npx tsc --noEmit`

Expected: PASS. `tsc` reports no errors. Every `EndpointId` switch still has an arm.

- [ ] **Step 5: Commit**

```bash
git add src/lib/cache/ttl.ts src/lib/cost/estimates.ts src/lib/dataforseo/types.ts src/lib/dataforseo/tasks.ts src/lib/dataforseo/mock.ts src/lib/dataforseo/normalize.ts src/lib/dataforseo/client.ts src/lib/research/service.ts tests/dataforseo.test.ts tests/ttl-cost.test.ts
git commit -m "feat: add domain overview, history, and relevant page Labs fixtures"
```

---

### Task 4: Ranked keywords for any domain and an optional position window

**Files:**
- Modify: `src/lib/dataforseo/tasks.ts`
- Modify: `src/lib/dataforseo/mock.ts`
- Modify: `src/lib/research/describe.ts`
- Modify: `src/lib/research/service.ts`
- Modify: `src/app/actions/research.ts`
- Create: `src/lib/research/ranked-panel.ts`
- Modify: `src/app/projects/[projectId]/keywords/page.tsx`
- Test: `tests/research-partials.test.ts`

**Interfaces:**
- Consumes: `parsePositionWindow`, `rankGroupFilters`, `hasRankGroupFilter`, and `positionWindowLabel` from Task 1. `selectPanelEntry` and `PANEL_CACHE_SCAN` stay unchanged.
- Produces:
  - `rankedKeywordsTask({ target, market, limit, position?: PositionWindow })`. When `position` is omitted the returned object has no `filters` key. When it is set, `filters` is `rankGroupFilters(position)`.
  - `runRankedKeywords` accepts `position?: PositionWindow` and passes it to the task builder.
  - `loadUnfilteredRanked(stores, projectId, now): Promise<QueryOutcome<RankedKeywordRow> | null>` filters out rank-group rows, then calls `selectPanelEntry`.
  - `describeParams` appends `positions {min}–{max}` when `positionWindowLabel` returns a string.

- [ ] **Step 1: Write the failing test**

Append to `tests/research-partials.test.ts`:

```ts
import { buildMockPayload } from "@/lib/dataforseo/mock";
import { normalizeRankedKeywords } from "@/lib/dataforseo/normalize";
import { rankedKeywordsTask } from "@/lib/dataforseo/tasks";
import { describeParams } from "@/lib/research/describe";
import { DEFAULT_MARKET } from "@/lib/markets";

describe("ranked keywords window", () => {
  it("leaves the unfiltered Riverbend list on rank 1 and returns ranks 4 through 8 for window 4–20", () => {
    const open = rankedKeywordsTask({ target: "riverbend.example", market: DEFAULT_MARKET, limit: 50 });
    expect(open).not.toHaveProperty("filters");
    const openRows = normalizeRankedKeywords(buildMockPayload("labs.ranked_keywords", open)).rows;
    expect(openRows.length).toBeGreaterThan(0);
    expect(openRows[0]?.position).toBe(1);

    const windowed = rankedKeywordsTask({ target: "riverbend.example", market: DEFAULT_MARKET, limit: 50, position: { min: 4, max: 20 } });
    const rows = normalizeRankedKeywords(buildMockPayload("labs.ranked_keywords", windowed)).rows;
    expect(rows.map((row) => row.position)).toEqual([4, 5, 6, 7, 8]);
    expect(describeParams(windowed)).toContain("positions 4–20");
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run tests/research-partials.test.ts -t "ranked keywords window"`

Expected: FAIL. `rankedKeywordsTask` does not accept `position`, or the windowed mock still returns rank 1.

- [ ] **Step 3: Implement the window without changing the unfiltered task**

Replace `rankedKeywordsTask` with:

```ts
export function rankedKeywordsTask(input: { target: string; market: Market; limit: number; position?: PositionWindow }) {
  const task = {
    target: input.target,
    location_code: input.market.locationCode,
    language_code: input.market.languageCode,
    limit: clampLimit(input.limit, LIMITS.ranked.max, LIMITS.ranked.default),
    historical_serp_mode: "live" as const,
    ignore_synonyms: false as const,
    include_clickstream_data: false as const,
    item_types: ["organic"] as const,
    order_by: ["keyword_data.keyword_info.search_volume,desc"],
    ...(input.position ? { filters: rankGroupFilters(input.position) } : {}),
  };
  return task;
}
```

Import `PositionWindow` and `rankGroupFilters` from `@/lib/research/position`. `planProjectRefresh` keeps calling the function without `position`, so its tasks still have no `filters` key.

In the `labs.ranked_keywords` mock, build the eight phrases exactly as today, map them to items with `rank_group: index + 1`, then drop items whose rank is outside the window when `filters` is present:

```ts
const window = positionWindowFromFilters(task.filters);
const items = phrases
  .map((keyword, index) => ({
    keyword_data: keywordItem(keyword, 10 + index * 8),
    ranked_serp_element: {
      keyword_difficulty: 10 + index * 8,
      serp_item: {
        type: "organic",
        rank_group: index + 1,
        url: `https://${target}/${keyword.replace(/\s+/g, "-")}`,
        etv: Math.round(400 / (index + 1)),
      },
    },
  }))
  .filter((item) => {
    if (!window) return true;
    const rank = item.ranked_serp_element.serp_item.rank_group;
    return rank >= window.min && rank <= window.max;
  });
```

Set `items_count: items.length`. Leave `total_count` as `240 + name.length * 3`. Import `positionWindowFromFilters`. When `filters` is present but both bounds cannot be read, `positionWindowFromFilters` returns null and the mock keeps the unfiltered list. Callers in this plan only set `filters` through `rankGroupFilters`, which always writes both bounds.

In `describeParams`, after the limit bit:

```ts
const positions = positionWindowLabel(record);
if (positions) bits.push(positions);
```

Change `runRankedKeywords` input to `{ projectId: string; target: string; market: Market; limit: number; position?: PositionWindow; refresh: boolean }` and pass `position: input.position` into `rankedKeywordsTask`.

Replace the target assignment in `runRankedAction` with:

```ts
const otherDomain = String(formData.get("otherDomain") ?? "").trim();
const rankedDomain = String(formData.get("rankedDomain") ?? "").trim();
let target = project.primaryDomain;
try {
  if (otherDomain) target = normalizeDomain(otherDomain);
  else if (rankedDomain) target = normalizeDomain(rankedDomain);
} catch (error) {
  return fail(endpoint, prev, error instanceof DomainError ? error.message : "Enter a domain like example.com.");
}
const window = parsePositionWindow(
  String(formData.get("positionMode") ?? "any"),
  String(formData.get("positionMin") ?? ""),
  String(formData.get("positionMax") ?? ""),
);
if (!window.ok) return fail(endpoint, prev, window.message);
```

Pass `target` and `position: window.position` to `runRankedKeywords`. Import `normalizeDomain` from `@/lib/domains` and `parsePositionWindow` from `@/lib/research/position`. A form that posts neither field still queries the primary domain with no window.

Create `src/lib/research/ranked-panel.ts`:

```ts
import { isFresh } from "@/lib/cache/ttl";
import type { RankedKeywordRow } from "@/lib/dataforseo/types";
import { outcomeFromCache, type QueryOutcome } from "@/lib/research/outcome";
import { PANEL_CACHE_SCAN, selectPanelEntry } from "@/lib/research/panel-cache";
import { hasRankGroupFilter } from "@/lib/research/position";
import type { Stores } from "@/lib/store/types";

export async function loadUnfilteredRanked(stores: Stores, projectId: string, now = new Date()): Promise<QueryOutcome<RankedKeywordRow> | null> {
  const [project, entries] = await Promise.all([
    stores.projects.get(projectId),
    stores.cache.list(projectId, "labs.ranked_keywords", PANEL_CACHE_SCAN),
  ]);
  if (!project) return null;
  const entry = selectPanelEntry(
    entries.filter((candidate) => !hasRankGroupFilter(candidate.params)),
    { primaryDomain: project.primaryDomain, competitorDomains: project.competitorDomains },
  );
  if (!entry) return null;
  return outcomeFromCache(entry, {
    cacheHit: false,
    stale: !isFresh(entry, now),
    budgetBlocked: false,
    recorded: false,
    error: null,
    estimatedCostUsd: 0,
    costUsd: 0,
  });
}
```

In `src/app/projects/[projectId]/keywords/page.tsx`, load ranked keywords with `loadUnfilteredRanked(runtime.stores, projectId)` instead of `loadLatest`. Leave overview and ideas on `loadLatest`.

- [ ] **Step 4: Run the tests**

Run: `npx vitest run tests/research-partials.test.ts tests/research.test.ts tests/schedule.test.ts`

Expected: PASS. The existing cache tests still see a riverbend keyword. `planProjectRefresh` tasks still have no `filters` key, which the current schedule tests already require by matching `target`, `offset`, and `intersections` only.

- [ ] **Step 5: Commit**

```bash
git add src/lib/dataforseo/tasks.ts src/lib/dataforseo/mock.ts src/lib/research/describe.ts src/lib/research/service.ts src/lib/research/ranked-panel.ts src/app/actions/research.ts src/app/projects/[projectId]/keywords/page.tsx tests/research-partials.test.ts
git commit -m "feat: filter ranked keywords by position without changing the open list"
```

---

### Task 5: Keyword gap run, save, and CSV

**Files:**
- Create: `src/lib/research/parallel.ts`
- Create: `src/lib/research/keyword-gap.ts`
- Create: `src/app/actions/keyword-gap.ts`
- Create: `src/app/api/projects/[projectId]/keyword-gap/[runId]/route.ts`
- Test: `tests/research-partials.test.ts`

**Interfaces:**
- Consumes: `mergeGapList`, `isWeakOverlap`, `intersectionTargets`, `domainIntersectionTask`, `runCachedQuery`, `KeywordGapStore`, `cacheKey`, `evaluateBudget`.
- Produces:
  - `runParallelCached(input, calls): Promise<QueryOutcome<unknown>[]>`
  - `selectGapCompetitors(saved: string[], posted: string[]): { ok: true; competitors: string[] } | { ok: false; message: string }`
  - `runKeywordGap(ctx, input): Promise<{ error: string | null; missing: QueryOutcome<GapItem>; weak: QueryOutcome<GapItem> }>`
  - `saveKeywordGap(stores, input): Promise<{ ok: true; runId: string } | { ok: false; error: string }>`
  - `keywordGapCsv(items: KeywordGapItemRow[]): string`
  - `keywordGapFilename(primaryDomain: string, createdAt: Date): string`
  - `readKeywordGapCsv(stores, projectId, runId): Promise<{ status: 404; body: { ok: false; error: string } } | { status: 200; filename: string; csv: string }>`
  - `runKeywordGapAction` and `saveKeywordGapAction`.

`GapRunInput` is `{ projectId: string; primaryDomain: string; competitors: string[]; market: Market; limit: number; refresh: boolean }`. Save uses the same fields except `refresh`, plus `now: Date`.

- [ ] **Step 1: Write the failing test**

Append to `tests/research-partials.test.ts`:

```ts
import { DataForSeoClient } from "@/lib/dataforseo/client";
import { keywordGapCsv, readKeywordGapCsv, runKeywordGap, saveKeywordGap } from "@/lib/research/keyword-gap";
import type { KeywordGapItemRow } from "@/lib/store/types";

function mockClient() {
  return new DataForSeoClient({ config: { mode: "mock", reason: "explicit" }, fetchImpl: async () => { throw new Error("mock mode must not fetch"); } });
}

describe("keyword gap run and csv", () => {
  it("saves from cache without a vendor call and quotes a formula keyword on the 101st row", async () => {
    const stores = createMemoryStores();
    const project = await stores.projects.create({
      name: "Riverbend",
      primaryDomain: "riverbend.example",
      competitorDomains: ["homeschoolhive.example"],
      monthlyApiBudgetUsd: 40,
    });
    const client = mockClient();
    const spy = vi.spyOn(client, "post");
    const ctx = { stores, client, budgetSource: "mock" as const, now: new Date("2026-10-02T00:00:00.000Z") };
    const input = {
      projectId: project.id,
      primaryDomain: project.primaryDomain,
      competitors: ["homeschoolhive.example"],
      market: DEFAULT_MARKET,
      limit: 50,
      refresh: false,
    };
    const first = await runKeywordGap(ctx, input);
    expect(spy).toHaveBeenCalledTimes(2);
    expect(first.error).toBeNull();
    expect(first.weak.rows.some((row) => row.keyword === "riverbend weak spot")).toBe(true);
    const spendAfterRun = (await stores.spend.list(project.id, 20)).length;
    spy.mockClear();
    const saved = await saveKeywordGap(stores, { ...input, now: ctx.now });
    expect(saved.ok).toBe(true);
    expect(spy).not.toHaveBeenCalled();
    expect((await stores.spend.list(project.id, 20)).length).toBe(spendAfterRun);
    if (!saved.ok) return;
    const csv = await readKeywordGapCsv(stores, project.id, saved.runId);
    expect(csv.status).toBe(200);
    if (csv.status !== 200) return;
    expect(csv.filename).toBe("keyword-gap-riverbend.example-20261002.csv");

    const missing = await saveKeywordGap(stores, {
      ...input,
      competitors: ["not-saved.example"],
      now: ctx.now,
    });
    expect(missing).toEqual({ ok: false, error: "Run the gap again before saving." });
    expect(await stores.keywordGaps.latestRun(project.id)).toMatchObject({ id: saved.runId });

    const items: KeywordGapItemRow[] = Array.from({ length: 101 }, (_, index) => ({
      id: `item-${index}`,
      runId: "run",
      projectId: project.id,
      list: "missing" as const,
      keyword: index === 100 ? "=cmd" : `keyword ${String(index).padStart(3, "0")}`,
      searchVolume: 101 - index,
      keywordDifficulty: 1,
      intent: null,
      ourPosition: null,
      bestCompetitor: "homeschoolhive.example",
      bestCompetitorPosition: 3,
      competitors: [{ domain: "homeschoolhive.example", position: 3, url: null }],
      score: 101 - index,
    }));
    const body = keywordGapCsv(items);
    const lines = body.trim().split("\n");
    expect(lines).toHaveLength(102);
    expect(lines[101]).toContain("'=cmd");
    expect(lines[0]).toBe("list,keyword,search_volume,keyword_difficulty,intent,our_position,best_competitor,best_competitor_position,score,competitor_positions");
  });

  it("does not merge when one call has an error and no rows", async () => {
    const stores = createMemoryStores();
    const project = await stores.projects.create({
      name: "Broke",
      primaryDomain: "riverbend.example",
      competitorDomains: ["homeschoolhive.example"],
      monthlyApiBudgetUsd: 0,
    });
    const client = mockClient();
    const spy = vi.spyOn(client, "post");
    const result = await runKeywordGap(
      { stores, client, budgetSource: "mock", now: new Date("2026-10-02T00:00:00.000Z") },
      {
        projectId: project.id,
        primaryDomain: project.primaryDomain,
        competitors: ["homeschoolhive.example"],
        market: DEFAULT_MARKET,
        limit: 50,
        refresh: false,
      },
    );
    expect(spy).not.toHaveBeenCalled();
    expect(result.error).toMatch(/Monthly API budget/);
    expect(result.missing.rows).toEqual([]);
    expect(result.weak.rows).toEqual([]);
  });
});
```

Import `vi` from `vitest` in that file.

The save call with `not-saved.example` misses the cache because the run used `homeschoolhive.example`. That is the missing-cache assertion. It also leaves the previous run in place.

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run tests/research-partials.test.ts -t "keyword gap"`

Expected: FAIL. `@/lib/research/keyword-gap` cannot be resolved.

- [ ] **Step 3: Implement the parallel runner, the gap service, and the CSV route**

Create `src/lib/research/parallel.ts`:

```ts
import { cacheKey } from "@/lib/cache/key";
import type { EndpointId } from "@/lib/cache/ttl";
import { isFresh, utcMonthStart } from "@/lib/cache/ttl";
import { evaluateBudget, roundUsd } from "@/lib/cost/money";
import { emptyOutcome, type QueryOutcome } from "@/lib/research/outcome";
import { runCachedQuery, type VendorPayload } from "@/lib/research/run-query";
import type { Stores } from "@/lib/store/types";

export type ParallelCall = {
  endpoint: EndpointId;
  params: object;
  ttlMs: number;
  estimateUsd: number;
  refresh: boolean;
  fetchVendor: () => Promise<VendorPayload<unknown>>;
};

export async function runParallelCached(
  input: { stores: Stores; projectId: string; budgetSource: "live" | "mock"; now: Date },
  calls: ParallelCall[],
): Promise<QueryOutcome<unknown>[]> {
  const project = await input.stores.projects.get(input.projectId);
  if (!project) return calls.map((call) => emptyOutcome(call.endpoint, "Project not found.", { recorded: false }));

  const freshFlags = await Promise.all(
    calls.map(async (call) => {
      if (call.refresh) return false;
      const { hash } = cacheKey(call.endpoint, call.params);
      const existing = await input.stores.cache.get(input.projectId, call.endpoint, hash);
      return Boolean(existing && isFresh(existing, input.now));
    }),
  );
  const estimateUsd = roundUsd(calls.reduce((sum, call, index) => sum + (freshFlags[index] ? 0 : call.estimateUsd), 0));
  const spent = await input.stores.spend.monthSpend(input.projectId, utcMonthStart(input.now), input.budgetSource);
  const decision = evaluateBudget({ monthlyBudgetUsd: project.monthlyApiBudgetUsd, monthSpendUsd: spent, estimateUsd });

  if (!decision.ok) {
    return Promise.all(
      calls.map(async (call, index) => {
        if (freshFlags[index]) {
          return runCachedQuery({
            stores: input.stores,
            projectId: input.projectId,
            endpoint: call.endpoint,
            params: call.params,
            ttlMs: call.ttlMs,
            estimateUsd: call.estimateUsd,
            budgetSource: input.budgetSource,
            refresh: false,
            now: input.now,
            fetchVendor: call.fetchVendor,
          });
        }
        await input.stores.spend.record({
          projectId: input.projectId,
          endpoint: call.endpoint,
          cacheHit: false,
          stale: false,
          budgetBlocked: true,
          costUsd: 0,
          estimatedCostUsd: call.estimateUsd,
          source: input.budgetSource,
          error: decision.reason,
          createdAt: input.now,
        });
        return emptyOutcome(call.endpoint, decision.reason, {
          budgetBlocked: true,
          estimatedCostUsd: call.estimateUsd,
          dataSource: input.budgetSource,
          recorded: true,
        });
      }),
    );
  }

  return Promise.all(
    calls.map((call) =>
      runCachedQuery({
        stores: input.stores,
        projectId: input.projectId,
        endpoint: call.endpoint,
        params: call.params,
        ttlMs: call.ttlMs,
        estimateUsd: call.estimateUsd,
        budgetSource: input.budgetSource,
        refresh: call.refresh,
        now: input.now,
        fetchVendor: call.fetchVendor,
      }),
    ),
  );
}
```

Create `src/lib/research/keyword-gap.ts`:

```ts
import { cacheKey } from "@/lib/cache/key";
import { CACHE_TTL_MS } from "@/lib/cache/ttl";
import { estimateDomainIntersection } from "@/lib/cost/estimates";
import { normalizeEndpoint } from "@/lib/dataforseo/normalize";
import { domainIntersectionTask } from "@/lib/dataforseo/tasks";
import type { IntersectionRow } from "@/lib/dataforseo/types";
import type { Market } from "@/lib/markets";
import { isWeakOverlap, mergeGapList, type GapItem } from "@/lib/research/gap";
import { intersectionTargets } from "@/lib/research/intersection";
import { emptyOutcome, type QueryOutcome } from "@/lib/research/outcome";
import { runParallelCached, type ParallelCall } from "@/lib/research/parallel";
import type { ResearchContext } from "@/lib/research/service";
import type { KeywordGapItemRow, Stores } from "@/lib/store/types";

export type GapRunInput = {
  projectId: string;
  primaryDomain: string;
  competitors: string[];
  market: Market;
  limit: number;
  refresh: boolean;
};

const CSV_HEADER = "list,keyword,search_volume,keyword_difficulty,intent,our_position,best_competitor,best_competitor_position,score,competitor_positions";

export function selectGapCompetitors(saved: string[], posted: string[]): { ok: true; competitors: string[] } | { ok: false; message: string } {
  const unique = [...new Set(posted.map((domain) => domain.trim()).filter(Boolean))];
  if (unique.length < 1 || unique.length > 3) return { ok: false, message: "Choose one to three saved competitors." };
  if (unique.some((domain) => !saved.includes(domain))) return { ok: false, message: "Choose a competitor saved on this project." };
  return { ok: true, competitors: saved.filter((domain) => unique.includes(domain)) };
}

function gapTasks(input: GapRunInput) {
  return input.competitors.flatMap((competitor) => {
    const missing = intersectionTargets(input.primaryDomain, competitor, false);
    const weak = intersectionTargets(input.primaryDomain, competitor, true);
    return [
      { competitor, list: "missing" as const, task: domainIntersectionTask({ ...missing, intersections: false, market: input.market, limit: input.limit }) },
      { competitor, list: "weak" as const, task: domainIntersectionTask({ ...weak, intersections: true, market: input.market, limit: input.limit }) },
    ];
  });
}

function panel(items: GapItem[], calls: QueryOutcome<IntersectionRow>[]): QueryOutcome<GapItem> {
  const rows = items.slice(0, 100);
  const stale = calls.some((call) => call.stale);
  const fetched = calls.map((call) => call.fetchedAt).filter((value): value is string => Boolean(value)).sort().at(-1) ?? null;
  return {
    endpoint: "labs.domain_intersection",
    rows,
    meta: { totalCount: items.length, itemsCount: rows.length },
    params: calls[0]?.params ?? null,
    cacheHit: calls.length > 0 && calls.every((call) => call.cacheHit),
    stale,
    budgetBlocked: calls.some((call) => call.budgetBlocked),
    recorded: calls.some((call) => call.recorded),
    dataSource: calls.some((call) => call.dataSource === "mock") ? "mock" : calls.some((call) => call.dataSource === "live") ? "live" : null,
    servedFrom: calls.some((call) => call.servedFrom === "vendor") ? "vendor" : calls.some((call) => call.servedFrom === "cache") ? "cache" : "none",
    fetchedAt: fetched,
    expiresAt: calls.find((call) => call.expiresAt)?.expiresAt ?? null,
    costUsd: calls.reduce((sum, call) => sum + call.costUsd, 0),
    fetchedCostUsd: calls.reduce((sum, call) => sum + call.fetchedCostUsd, 0),
    estimatedCostUsd: calls.reduce((sum, call) => sum + call.estimatedCostUsd, 0),
    error: null,
  };
}

export async function runKeywordGap(ctx: ResearchContext, input: GapRunInput): Promise<{ error: string | null; missing: QueryOutcome<GapItem>; weak: QueryOutcome<GapItem> }> {
  const tasks = gapTasks(input);
  const calls: ParallelCall[] = tasks.map((entry) => ({
    endpoint: "labs.domain_intersection",
    params: entry.task,
    ttlMs: CACHE_TTL_MS["labs.domain_intersection"],
    estimateUsd: estimateDomainIntersection(entry.task.limit),
    refresh: input.refresh,
    fetchVendor: async () => {
      const raw = await ctx.client.post("labs.domain_intersection", entry.task);
      const normalized = normalizeEndpoint("labs.domain_intersection", raw);
      return { raw, rows: normalized.rows, meta: normalized.meta, costUsd: normalized.costUsd, dataSource: ctx.budgetSource };
    },
  }));
  const outcomes = (await runParallelCached(
    { stores: ctx.stores, projectId: input.projectId, budgetSource: ctx.budgetSource, now: ctx.now ?? new Date() },
    calls,
  )) as QueryOutcome<IntersectionRow>[];
  const failed = outcomes.find((outcome) => outcome.error && outcome.rows.length === 0);
  if (failed) {
    const empty = emptyOutcome<GapItem>("labs.domain_intersection", failed.error, {
      budgetBlocked: failed.budgetBlocked,
      estimatedCostUsd: failed.estimatedCostUsd,
      dataSource: failed.dataSource,
      recorded: true,
    });
    return { error: failed.error, missing: empty, weak: { ...empty } };
  }
  const missingGroups = input.competitors.map((domain, index) => ({ domain, rows: outcomes[index * 2]?.rows ?? [] }));
  const weakGroups = input.competitors.map((domain, index) => ({
    domain,
    rows: (outcomes[index * 2 + 1]?.rows ?? []).filter((row) => isWeakOverlap(row)),
  }));
  return {
    error: null,
    missing: panel(mergeGapList("missing", missingGroups), outcomes),
    weak: panel(mergeGapList("weak", weakGroups), outcomes),
  };
}

export async function saveKeywordGap(
  stores: Stores,
  input: Omit<GapRunInput, "refresh"> & { now: Date },
): Promise<{ ok: true; runId: string } | { ok: false; error: string }> {
  const tasks = gapTasks({ ...input, refresh: false });
  const groups = new Map<string, { missing: IntersectionRow[]; weak: IntersectionRow[] }>();
  for (const competitor of input.competitors) groups.set(competitor, { missing: [], weak: [] });
  for (const entry of tasks) {
    const { hash } = cacheKey("labs.domain_intersection", entry.task);
    const cached = await stores.cache.get(input.projectId, "labs.domain_intersection", hash);
    if (!cached) return { ok: false, error: "Run the gap again before saving." };
    const bucket = groups.get(entry.competitor);
    if (!bucket) return { ok: false, error: "Run the gap again before saving." };
    const rows = (cached.rows as IntersectionRow[]).filter((row) => (entry.list === "weak" ? isWeakOverlap(row) : true));
    bucket[entry.list] = rows;
  }
  const missing = mergeGapList("missing", input.competitors.map((domain) => ({ domain, rows: groups.get(domain)?.missing ?? [] })));
  const weak = mergeGapList("weak", input.competitors.map((domain) => ({ domain, rows: groups.get(domain)?.weak ?? [] })));
  const run = await stores.keywordGaps.insertRun({
    projectId: input.projectId,
    competitors: input.competitors,
    locationCode: input.market.locationCode,
    languageCode: input.market.languageCode,
    limit: input.limit,
    createdAt: input.now,
    items: [...missing, ...weak],
  });
  return { ok: true, runId: run.id };
}

export function csvCell(value: string): string {
  let cell = value;
  if (/^[=+\-@]/.test(cell)) cell = `'${cell}`;
  if (/[",\n\r]/.test(cell)) return `"${cell.replaceAll('"', '""')}"`;
  return cell;
}

export function keywordGapCsv(items: KeywordGapItemRow[]): string {
  const ordered = [...items.filter((item) => item.list === "missing"), ...items.filter((item) => item.list === "weak")];
  const lines = [CSV_HEADER];
  for (const item of ordered) {
    const positions = item.competitors.map((competitor) => `${competitor.domain}:${competitor.position ?? ""}`).join("; ");
    lines.push(
      [
        item.list,
        item.keyword,
        item.searchVolume === null ? "" : String(item.searchVolume),
        item.keywordDifficulty === null ? "" : String(item.keywordDifficulty),
        item.intent ?? "",
        item.ourPosition === null ? "" : String(item.ourPosition),
        item.bestCompetitor,
        item.bestCompetitorPosition === null ? "" : String(item.bestCompetitorPosition),
        item.score === null ? "" : String(item.score),
        positions,
      ].map(csvCell).join(","),
    );
  }
  return `${lines.join("\n")}\n`;
}

export function keywordGapFilename(primaryDomain: string, createdAt: Date): string {
  return `keyword-gap-${primaryDomain}-${createdAt.toISOString().slice(0, 10).replaceAll("-", "")}.csv`;
}

export async function readKeywordGapCsv(
  stores: Stores,
  projectId: string,
  runId: string,
): Promise<{ status: 404; body: { ok: false; error: string } } | { status: 200; filename: string; csv: string }> {
  const project = await stores.projects.get(projectId);
  const run = await stores.keywordGaps.getRun(projectId, runId);
  if (!project || !run) return { status: 404, body: { ok: false, error: "Keyword gap not found." } };
  return { status: 200, filename: keywordGapFilename(project.primaryDomain, run.createdAt), csv: keywordGapCsv(run.items) };
}

```

`normalizeEndpoint` is a static import. `keyword-gap.ts` imports `ResearchContext` with `import type`, so it does not cycle through `service.ts`. Do not import the private `vendorCall`.

`ResultFrame` already prefers the cache-hit badge, then the budget-stop badge, then the mock badge. `panel` sets `cacheHit` only when every call was a cache hit and `budgetBlocked` when any call was budget-stopped, so a mixed run shows Budget stop. Do not change `ResultFrame`.

`saveKeywordGap` for `not-saved.example` builds a different task, misses the cache, and returns the save error without inserting. The test passes that domain even though it is not a saved competitor. The action in the next block rejects that domain before `saveKeywordGap`. The unit test calls `saveKeywordGap` directly, which is the cache-miss path the spec requires.

Create `src/app/actions/keyword-gap.ts`:

```ts
"use server";

import { revalidatePath } from "next/cache";
import { selectGapCompetitors, runKeywordGap, saveKeywordGap } from "@/lib/research/keyword-gap";
import { emptyOutcome, type QueryOutcome } from "@/lib/research/outcome";
import type { GapItem } from "@/lib/research/gap";
import { LIMITS, clampLimit } from "@/lib/dataforseo/tasks";
import { parseMarket } from "@/lib/markets";
import { getRuntime, isUuid } from "@/server/runtime";

export type GapActionState = { error: string | null; missing: QueryOutcome<GapItem> | null; weak: QueryOutcome<GapItem> | null; runId: string | null };

function limitOf(formData: FormData) {
  const parsed = Number(String(formData.get("limit") ?? ""));
  if (!Number.isInteger(parsed)) return LIMITS.intersection.default;
  return clampLimit(parsed, LIMITS.intersection.max, LIMITS.intersection.default);
}

async function readForm(formData: FormData) {
  const projectId = String(formData.get("projectId") ?? "");
  if (!isUuid(projectId)) return { error: "Project not found." as const };
  const project = await getRuntime().stores.projects.get(projectId);
  if (!project) return { error: "Project not found." as const };
  const market = parseMarket(String(formData.get("market") ?? ""));
  if (!market) return { error: "Choose a market." as const };
  const selected = selectGapCompetitors(project.competitorDomains, formData.getAll("competitors").map((value) => String(value)));
  if (!selected.ok) return { error: selected.message };
  const runtime = getRuntime();
  if (runtime.config.mode === "misconfigured") return { error: runtime.config.message };
  return { project, market, competitors: selected.competitors, runtime, limit: limitOf(formData) };
}

export async function runKeywordGapAction(prev: GapActionState, formData: FormData): Promise<GapActionState> {
  const read = await readForm(formData);
  if ("error" in read && !("project" in read)) return { ...prev, error: read.error };
  if (!("project" in read)) return { ...prev, error: "Project not found." };
  const result = await runKeywordGap(
    { stores: read.runtime.stores, client: read.runtime.client, budgetSource: read.runtime.budgetSource },
    {
      projectId: read.project.id,
      primaryDomain: read.project.primaryDomain,
      competitors: read.competitors,
      market: read.market,
      limit: read.limit,
      refresh: formData.get("refresh") === "on",
    },
  );
  revalidatePath(`/projects/${read.project.id}/competitors`);
  return { error: result.error, missing: result.missing, weak: result.weak, runId: prev.runId };
}

export async function saveKeywordGapAction(prev: GapActionState, formData: FormData): Promise<GapActionState> {
  const read = await readForm(formData);
  if (!("project" in read)) return { ...prev, error: "error" in read ? read.error : "Project not found." };
  const saved = await saveKeywordGap(read.runtime.stores, {
    projectId: read.project.id,
    primaryDomain: read.project.primaryDomain,
    competitors: read.competitors,
    market: read.market,
    limit: read.limit,
    now: new Date(),
  });
  if (!saved.ok) return { ...prev, error: saved.error };
  revalidatePath(`/projects/${read.project.id}/competitors`);
  return { ...prev, error: null, runId: saved.runId };
}

export function emptyGapState(): GapActionState {
  return { error: null, missing: emptyOutcome<GapItem>("labs.domain_intersection", null, { recorded: false }), weak: emptyOutcome<GapItem>("labs.domain_intersection", null, { recorded: false }), runId: null };
}
```

Create `src/app/api/projects/[projectId]/keyword-gap/[runId]/route.ts`. Read `node_modules/next/dist/docs/` first and keep `params` as a Promise, matching the keywords page.

```ts
import { readKeywordGapCsv } from "@/lib/research/keyword-gap";
import { getRuntime, isUuid } from "@/server/runtime";

export async function GET(_request: Request, context: { params: Promise<{ projectId: string; runId: string }> }) {
  const { projectId, runId } = await context.params;
  if (!isUuid(projectId) || !isUuid(runId)) {
    return Response.json({ ok: false, error: "Keyword gap not found." }, { status: 404 });
  }
  const result = await readKeywordGapCsv(getRuntime().stores, projectId, runId);
  if (result.status === 404) return Response.json(result.body, { status: 404 });
  return new Response(result.csv, {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${result.filename}"`,
    },
  });
}
```

Do not export `maxDuration` from this route.

- [ ] **Step 4: Run the test**

Run: `npx vitest run tests/research-partials.test.ts -t "keyword gap"`

Expected: PASS. The budget case makes zero `client.post` calls. The save case makes two posts on the run and zero posts on the save.

- [ ] **Step 5: Commit**

```bash
git add src/lib/research/parallel.ts src/lib/research/keyword-gap.ts src/app/actions/keyword-gap.ts src/app/api/projects/[projectId]/keyword-gap/[runId]/route.ts tests/research-partials.test.ts
git commit -m "feat: merge keyword gap lists and export the saved run"
```

---

### Task 6: Prospects system project

**Files:**
- Modify: `src/lib/projects/system.ts`
- Modify: `src/lib/schedule/ensure.ts`
- Modify: `src/lib/schedule/http.ts`
- Modify: `src/app/layout.tsx`
- Modify: `src/app/page.tsx`
- Modify: `src/lib/reports/load.ts`
- Modify: `src/db/seed.ts`
- Modify: `src/app/actions/projects.ts`
- Modify: `src/app/projects/[projectId]/edit/page.tsx`
- Test: `tests/research-partials.test.ts`

**Interfaces:**
- Consumes: `insertSystemProject`, `getBySystemKey`, and `SystemProjectConflict` from Task 2.
- Produces:
  - `PROSPECTS_SYSTEM_KEY = "prospects"`
  - `ensureProspectsProject(stores: Stores): Promise<Project>`
  - `clientProjects<T extends { systemKey: string | null }>(projects: T[]): T[]`
  - `clientProjectError(project: { systemKey: string | null }, action: "edit" | "delete"): string | null`

The seeded row is `name: "Prospects"`, `primaryDomain: "prospects.example"`, `competitorDomains: []`, `monthlyApiBudgetUsd: 20`, `crawlPageCap: 1`, `gscProperty: null`, `systemKey: "prospects"`.

- [ ] **Step 1: Write the failing test**

Append:

```ts
import { handleResearchSchedule } from "@/lib/schedule/http";
import { clientProjects, ensureProspectsProject } from "@/lib/projects/system";
import { loadPortfolio } from "@/lib/reports/load";

describe("prospects project", () => {
  it("is idempotent and drops out of the directory, reports, and schedule selection", async () => {
    const stores = createMemoryStores();
    const first = await ensureProspectsProject(stores);
    const second = await ensureProspectsProject(stores);
    expect(second.id).toBe(first.id);
    expect(first).toMatchObject({
      systemKey: "prospects",
      name: "Prospects",
      primaryDomain: "prospects.example",
      competitorDomains: [],
      monthlyApiBudgetUsd: 20,
      crawlPageCap: 1,
      gscProperty: null,
    });
    const client = await stores.projects.create({
      name: "Riverbend",
      primaryDomain: "riverbend.example",
      competitorDomains: [],
      monthlyApiBudgetUsd: 40,
    });
    expect(clientProjects(await stores.projects.list()).map((project) => project.id)).toEqual([client.id]);
    const portfolio = await loadPortfolio(stores);
    expect(portfolio.rows.map((row) => row.project.id)).toEqual([client.id]);

    const denied = await handleResearchSchedule({
      env: { SCHEDULE_SECRET: "secret", DATAFORSEO_MODE: "mock" },
      authorization: "Bearer secret",
      body: { projectId: first.id },
      stores,
      client: mockClient(),
      budgetSource: "mock",
      now: new Date("2026-10-02T00:00:00.000Z"),
    });
    expect(denied).toMatchObject({ status: 404, body: { error: "Project not found." } });
  });
});
```

`mockClient` is the helper from Task 5. Move it above both describes if the prospects describe is appended after the gap describe. `loadPortfolio` must filter before `rollupAccount`.

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run tests/research-partials.test.ts -t "prospects project"`

Expected: FAIL. `ensureProspectsProject` is not exported.

- [ ] **Step 3: Seed the row and skip it at the four call sites**

Replace `src/lib/projects/system.ts` with:

```ts
import type { Project, Stores } from "@/lib/store/types";

export const PROSPECTS_SYSTEM_KEY = "prospects";

export class SystemProjectConflict extends Error {
  constructor() {
    super("A project with this system key already exists.");
    this.name = "SystemProjectConflict";
  }
}

export function clientProjects<T extends { systemKey: string | null }>(projects: T[]): T[] {
  return projects.filter((project) => project.systemKey === null);
}

export function clientProjectError(project: { systemKey: string | null }, action: "edit" | "delete"): string | null {
  if (project.systemKey === null) return null;
  return action === "delete" ? "The Prospects project cannot be deleted." : "The Prospects project cannot be edited.";
}

export async function ensureProspectsProject(stores: Stores): Promise<Project> {
  const existing = await stores.projects.getBySystemKey(PROSPECTS_SYSTEM_KEY);
  if (existing) return existing;
  try {
    return await stores.projects.insertSystemProject({
      systemKey: PROSPECTS_SYSTEM_KEY,
      name: "Prospects",
      primaryDomain: "prospects.example",
      competitorDomains: [],
      monthlyApiBudgetUsd: 20,
      crawlPageCap: 1,
      gscProperty: null,
    });
  } catch (error) {
    if (error instanceof SystemProjectConflict) {
      const again = await stores.projects.getBySystemKey(PROSPECTS_SYSTEM_KEY);
      if (again) return again;
    }
    throw error;
  }
}
```

In `ensureBacktestProjects`, before updating a found row, add:

```ts
if (found.systemKey !== null) continue;
```

Do not include that row in `saved`. The roster has no `prospects.example` entry, and this guard also refuses a domain collision.

In each of `handleResearchSchedule`, `handleAuditSchedule`, `handleRankSchedule`, and `handleAeoSchedule`, replace `const projects = await input.stores.projects.list()` with:

```ts
const projects = clientProjects(await input.stores.projects.list());
```

Import `clientProjects`. An explicit Prospects id is then absent from the list, and `selectScheduleProjects` returns `{ ok: false, status: 404, message: "Project not found." }`.

In `src/app/layout.tsx`, filter the switcher list:

```ts
projects = clientProjects(list).map((project) => ({ id: project.id, name: project.name, primaryDomain: project.primaryDomain }));
```

In `src/app/page.tsx`, after `runtime.stores.projects.list()`, use `const projects = clientProjects(listed)`. Pass that array to `rollupAccount` and to `ProjectDirectory`.

The spend page calls `loadPortfolio`, so Prospects is absent there as well.

In `loadPortfolio`, filter before the row mapping and before `rollupAccount`:

```ts
const visible = clientProjects(projects);
```

Map `visible`, and call `rollupAccount(visible, summaries, activeSource)`.

In `src/db/seed.ts`, after `createPostgresStores()`, call `await ensureProspectsProject(stores)` before the Riverbend audit. It makes no vendor call. Log `Seeded Prospects project.` only when the helper inserts. Compare ids: if `getBySystemKey` was null before the call, log the insert. The helper itself does not log.

In `updateProjectAction` and `deleteProjectAction`, load the project first. If `clientProjectError(project, "edit")` or `"delete"` returns a string, return `{ error: that string }` and do not call `update` or `delete`.

In `src/app/projects/[projectId]/edit/page.tsx`, when `project.systemKey !== null`, return only:

```tsx
<p className="lede">This is the shared Prospects project. It is not a client, and it cannot be edited or deleted.</p>
```

Do not render `ProjectForm` or `DeleteProject`. The layout still shows the project name. The directory never links here.

- [ ] **Step 4: Run the test**

Run: `npx vitest run tests/research-partials.test.ts tests/schedule.test.ts`

Expected: PASS. Schedule tests that create only client projects still select those projects.

- [ ] **Step 5: Commit**

```bash
git add src/lib/projects/system.ts src/lib/schedule/ensure.ts src/lib/schedule/http.ts src/app/layout.tsx src/app/page.tsx src/lib/reports/load.ts src/db/seed.ts src/app/actions/projects.ts src/app/projects/[projectId]/edit/page.tsx tests/research-partials.test.ts
git commit -m "feat: seed the hidden Prospects project for cached lookups"
```

---

### Task 7: Search Console ingest and quick wins

**Files:**
- Create: `src/lib/gsc/property.ts`
- Create: `src/lib/gsc/ingest.ts`
- Create: `src/lib/gsc/quick-wins.ts`
- Create: `src/lib/gsc/demo.ts`
- Create: `src/app/api/schedule/gsc/route.ts`
- Modify: `src/lib/schedule/http.ts`
- Modify: `src/db/seed.ts`
- Modify: `docs/n8n-monthly-refresh.md`
- Test: `tests/research-partials.test.ts`

**Interfaces:**
- Consumes: `authorizeSchedule`, `GscStore`, `ensureProspectsProject`, `parseGscProperty` is produced here and consumed by Task 11.
- Produces:
  - `parseGscProperty(raw: string): string | null` throws `DomainError` for a non-empty invalid value. Blank returns null.
  - `parseGscBody(body: unknown)` as specified below.
  - `gscQuickWins(rows: GscSnapshotRow[]): GscSnapshotRow[]`
  - `handleGscSchedule({ env, authorization, body, stores })`.
  - `RIVERBEND_GSC_PROPERTY = "sc-domain:riverbend.example"`
  - `ensureDemoGsc(stores, project): Promise<boolean>`

- [ ] **Step 1: Write the failing test**

Append:

```ts
import { readFileSync } from "node:fs";
import { handleGscSchedule } from "@/lib/schedule/http";
import { gscQuickWins } from "@/lib/gsc/quick-wins";
import { RIVERBEND_GSC_ROWS, ensureDemoGsc } from "@/lib/gsc/demo";

describe("gsc ingest and quick wins", () => {
  it("keeps positions 4 through 20, collapses pages by impressions, and ignores DataForSEO mode", async () => {
    const stores = createMemoryStores();
    const project = await stores.projects.create({
      name: "Riverbend",
      primaryDomain: "riverbend.example",
      competitorDomains: [],
      monthlyApiBudgetUsd: 40,
      gscProperty: "sc-domain:riverbend.example",
    });
    const seeded = await ensureDemoGsc(stores, project);
    expect(seeded).toBe(true);
    const again = await ensureDemoGsc(stores, (await stores.projects.get(project.id))!);
    expect(again).toBe(false);
    expect(await stores.gsc.countRows(project.id)).toBe(RIVERBEND_GSC_ROWS.length);
    const wins = gscQuickWins(await stores.gsc.listPeriod(project.id, "2026-10"));
    expect(wins.map((row) => row.query)).toEqual(["apple pie near me", "pecan pie", "order pumpkin pie", "pie shop"]);
    expect(wins.some((row) => row.query === "bakery")).toBe(false);

    const secret = { SCHEDULE_SECRET: "secret", DATAFORSEO_MODE: "live" };
    const row = { query: "apple pie near me", page: "https://riverbend.example/order", clicks: 40, impressions: 900, ctr: 40 / 900, position: 6.2 };
    expect((await handleGscSchedule({ env: {}, authorization: "Bearer secret", body: { projectId: project.id, period: "2026-10", rows: [row] }, stores })).status).toBe(503);
    expect((await handleGscSchedule({ env: secret, authorization: "Bearer wrong", body: { projectId: project.id, period: "2026-10", rows: [row] }, stores })).status).toBe(401);
    const updated = await handleGscSchedule({
      env: secret,
      authorization: "Bearer secret",
      body: { projectId: project.id, period: "2026-10", rows: [{ ...row, clicks: 55 }] },
      stores,
    });
    expect(updated).toMatchObject({ status: 200, body: { ok: true, projectId: project.id, period: "2026-10", upserted: 1 } });
    expect((await stores.gsc.listPeriod(project.id, "2026-10")).find((item) => item.query === "apple pie near me" && item.page === row.page)?.clicks).toBe(55);
    expect(await stores.spend.list(project.id, 10)).toEqual([]);

    const before = await stores.gsc.countRows(project.id);
    const invalid = await handleGscSchedule({
      env: secret,
      authorization: "Bearer secret",
      body: { projectId: project.id, period: "2026-10", rows: [{ ...row, clicks: -1 }] },
      stores,
    });
    expect(invalid.status).toBe(400);
    expect(await stores.gsc.countRows(project.id)).toBe(before);

    expect((await handleGscSchedule({ env: secret, authorization: "Bearer secret", body: { projectId: crypto.randomUUID(), period: "2026-10", rows: [row] }, stores })).status).toBe(404);
    const prospects = await ensureProspectsProject(stores);
    const refused = await handleGscSchedule({
      env: secret,
      authorization: "Bearer secret",
      body: { projectId: prospects.id, period: "2026-10", rows: [row] },
      stores,
    });
    expect(refused).toMatchObject({ status: 400, body: { error: "The Prospects project does not accept Search Console rows." } });
    expect(await stores.gsc.countRows(prospects.id)).toBe(0);
    const both = await handleGscSchedule({
      env: secret,
      authorization: "Bearer secret",
      body: { projectId: project.id, gscProperty: "sc-domain:riverbend.example", period: "2026-10", rows: [row] },
      stores,
    });
    expect(both).toMatchObject({ status: 400, body: { error: "Send projectId or gscProperty, not both." } });

    const bothPages = gscQuickWins([
      { id: "a", projectId: project.id, period: "2026-10", query: "pecan pie", page: "https://riverbend.example/a", clicks: 1, impressions: 10, ctr: 0.1, position: 8 },
      { id: "b", projectId: project.id, period: "2026-10", query: "pecan pie", page: "https://riverbend.example/b", clicks: 2, impressions: 50, ctr: 0.04, position: 9 },
    ]);
    expect(bothPages).toHaveLength(1);
    expect(bothPages[0]?.page).toBe("https://riverbend.example/b");
  });
});
```

The handler file is `src/lib/schedule/http.ts` so the test imports it from there. Add `handleGscSchedule` to that module. The route file only forwards the request.

`ensureDemoGsc` on a project that already has rows returns false and does not change a non-null property. The test's second call sees the rows from the first call.

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run tests/research-partials.test.ts -t "gsc ingest"`

Expected: FAIL. `@/lib/gsc/quick-wins` cannot be resolved.

- [ ] **Step 3: Implement ingest, the fixture, and the route**

Create `src/lib/gsc/property.ts`:

```ts
import { DomainError, normalizeDomain } from "@/lib/domains";

export function parseGscProperty(raw: string): string | null {
  const value = raw.trim();
  if (!value) return null;
  if (value.length > 200) throw new DomainError("Search Console property must be 200 characters or fewer.");
  if (/\s/.test(value)) throw new DomainError("Search Console property cannot contain spaces.");
  if (value.toLowerCase().startsWith("sc-domain:")) {
    return `sc-domain:${normalizeDomain(value.slice("sc-domain:".length))}`;
  }
  if (!/^https?:\/\//i.test(value)) {
    throw new DomainError("Search Console property must be sc-domain:host or an http(s) URL prefix.");
  }
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new DomainError("Search Console property must be sc-domain:host or an http(s) URL prefix.");
  }
  if ((url.protocol !== "http:" && url.protocol !== "https:") || !url.hostname) {
    throw new DomainError("Search Console property must be sc-domain:host or an http(s) URL prefix.");
  }
  return value;
}
```

Create `src/lib/gsc/ingest.ts`:

```ts
import { isUuid } from "@/server/runtime";
import type { GscSnapshotDraft } from "@/lib/store/types";

const PERIOD = /^\d{4}-(0[1-9]|1[0-2])$/;

export type GscIngest = {
  projectId?: string;
  gscProperty?: string;
  period: string;
  rows: GscSnapshotDraft[];
};

function integerAtLeast(value: unknown, minimum: number): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= minimum;
}

function parseRow(row: unknown): { ok: true; value: GscSnapshotDraft } | { ok: false; message: string } {
  if (!row || typeof row !== "object" || Array.isArray(row)) return { ok: false, message: "Each row must be an object." };
  const record = row as Record<string, unknown>;
  if (typeof record.query !== "string" || record.query.trim().length < 1 || record.query.trim().length > 500) {
    return { ok: false, message: "Each row needs a query of 1 to 500 characters." };
  }
  if (!integerAtLeast(record.clicks, 0) || !integerAtLeast(record.impressions, 0)) {
    return { ok: false, message: "Clicks and impressions must be whole numbers of 0 or more." };
  }
  if (typeof record.ctr !== "number" || !Number.isFinite(record.ctr) || record.ctr < 0 || record.ctr > 1) {
    return { ok: false, message: "CTR must be a number from 0 to 1." };
  }
  if (typeof record.position !== "number" || !Number.isFinite(record.position) || record.position <= 0) {
    return { ok: false, message: "Position must be a number greater than 0." };
  }
  let page: string | null = null;
  if (record.page !== undefined && record.page !== null) {
    if (typeof record.page !== "string" || record.page.trim() === "") return { ok: false, message: "page must be a URL or null." };
    page = record.page.trim();
  }
  return {
    ok: true,
    value: { query: record.query.trim(), page, clicks: record.clicks, impressions: record.impressions, ctr: record.ctr, position: record.position },
  };
}

export function parseGscBody(body: unknown): { ok: true; value: GscIngest } | { ok: false; message: string } {
  if (!body || typeof body !== "object" || Array.isArray(body)) return { ok: false, message: "Body must be a JSON object." };
  const record = body as Record<string, unknown>;
  const hasId = record.projectId !== undefined;
  const hasProperty = record.gscProperty !== undefined;
  if (hasId && hasProperty) return { ok: false, message: "Send projectId or gscProperty, not both." };
  if (!hasId && !hasProperty) return { ok: false, message: "Send projectId or gscProperty." };
  if (hasId && (typeof record.projectId !== "string" || !isUuid(record.projectId))) return { ok: false, message: "projectId must be a project UUID." };
  if (hasProperty && (typeof record.gscProperty !== "string" || record.gscProperty.trim() === "")) {
    return { ok: false, message: "gscProperty must be a saved Search Console property." };
  }
  if (typeof record.period !== "string" || !PERIOD.test(record.period)) return { ok: false, message: "period must be YYYY-MM." };
  if (!Array.isArray(record.rows) || record.rows.length < 1 || record.rows.length > 2000) return { ok: false, message: "rows must contain 1 to 2000 objects." };
  const rows: GscSnapshotDraft[] = [];
  for (const row of record.rows) {
    const parsed = parseRow(row);
    if (!parsed.ok) return parsed;
    rows.push(parsed.value);
  }
  return {
    ok: true,
    value: {
      projectId: hasId ? String(record.projectId) : undefined,
      gscProperty: hasProperty ? String(record.gscProperty) : undefined,
      period: record.period,
      rows,
    },
  };
}
```

Create `src/lib/gsc/quick-wins.ts`:

```ts
import type { GscSnapshotRow } from "@/lib/store/types";

export function gscQuickWins(rows: GscSnapshotRow[]): GscSnapshotRow[] {
  const best = new Map<string, GscSnapshotRow>();
  for (const row of rows) {
    if (row.position < 4 || row.position > 20) continue;
    const current = best.get(row.query);
    if (!current || row.impressions > current.impressions) best.set(row.query, row);
  }
  return [...best.values()].sort((a, b) => b.impressions - a.impressions || a.query.localeCompare(b.query)).slice(0, 100);
}
```

Create `src/lib/gsc/demo.ts`:

```ts
import type { Project, Stores } from "@/lib/store/types";

export const RIVERBEND_GSC_PROPERTY = "sc-domain:riverbend.example";
export const RIVERBEND_GSC_PERIOD = "2026-10";

export const RIVERBEND_GSC_ROWS = [
  { query: "apple pie near me", page: "https://riverbend.example/order", clicks: 40, impressions: 900, ctr: 40 / 900, position: 6.2 },
  { query: "pecan pie", page: null, clicks: 12, impressions: 500, ctr: 12 / 500, position: 14 },
  { query: "order pumpkin pie", page: null, clicks: 4, impressions: 120, ctr: 4 / 120, position: 20 },
  { query: "pie shop", page: null, clicks: 3, impressions: 80, ctr: 3 / 80, position: 4 },
  { query: "bakery", page: null, clicks: 90, impressions: 2000, ctr: 90 / 2000, position: 2.1 },
  { query: "best pie", page: null, clicks: 20, impressions: 1000, ctr: 20 / 1000, position: 3.9 },
  { query: "pie crust recipe", page: null, clicks: 6, impressions: 300, ctr: 6 / 300, position: 22.4 },
] as const;

export async function ensureDemoGsc(stores: Stores, project: Project): Promise<boolean> {
  if ((await stores.gsc.countRows(project.id)) > 0) return false;
  if (project.gscProperty === null) {
    await stores.projects.update(project.id, {
      name: project.name,
      primaryDomain: project.primaryDomain,
      competitorDomains: project.competitorDomains,
      monthlyApiBudgetUsd: project.monthlyApiBudgetUsd,
      crawlPageCap: project.crawlPageCap,
      cmsProvider: project.cmsProvider,
      gscProperty: RIVERBEND_GSC_PROPERTY,
    });
  }
  await stores.gsc.upsertRows(project.id, RIVERBEND_GSC_PERIOD, RIVERBEND_GSC_ROWS.map((row) => ({ ...row })));
  return true;
}
```

Add `handleGscSchedule` to `src/lib/schedule/http.ts`. Do not import `resolveDataForSeoConfig` or `parseScheduleBody` into this function.

```ts
export async function handleGscSchedule(input: {
  env: NodeJS.ProcessEnv;
  authorization: string | null;
  body: unknown;
  stores: Stores;
}): Promise<{ status: number; body: Record<string, unknown> }> {
  const denied = unauthorized(input.env, input.authorization);
  if (denied) return denied;
  const parsed = parseGscBody(input.body);
  if (!parsed.ok) return { status: 400, body: { ok: false, error: parsed.message } };
  const project = parsed.value.projectId
    ? await input.stores.projects.get(parsed.value.projectId)
    : await input.stores.projects.getByGscProperty(parsed.value.gscProperty ?? "");
  if (!project) return { status: 404, body: { ok: false, error: "Project not found." } };
  if (project.systemKey !== null) {
    return { status: 400, body: { ok: false, error: "The Prospects project does not accept Search Console rows." } };
  }
  const upserted = await input.stores.gsc.upsertRows(project.id, parsed.value.period, parsed.value.rows);
  return { status: 200, body: { ok: true, projectId: project.id, period: parsed.value.period, upserted } };
}
```

Create `src/app/api/schedule/gsc/route.ts`. Do not import `resolveDataForSeoConfig`. Do not export `maxDuration`.

```ts
import { handleGscSchedule } from "@/lib/schedule/http";
import { getRuntime } from "@/server/runtime";

export async function POST(request: Request) {
  let body: unknown = null;
  const text = await request.text();
  if (text.trim()) {
    try {
      body = JSON.parse(text);
    } catch {
      return Response.json({ ok: false, error: "Body must be JSON." }, { status: 400 });
    }
  }
  const result = await handleGscSchedule({
    env: process.env,
    authorization: request.headers.get("authorization"),
    body,
    stores: getRuntime().stores,
  });
  return Response.json(result.body, { status: result.status });
}
```

In `src/db/seed.ts`, after the Riverbend project is loaded, call `ensureDemoGsc(stores, project)`. Log `Seeded Riverbend Search Console rows.` when it returns true. Do not call DataForSEO. `ensureProspectsProject` from Task 6 stays in this file and still makes no Labs call.

Append this section to `docs/n8n-monthly-refresh.md`:

```md
## Search Console quick wins

`POST /api/schedule/gsc` stores query rows for one project. It uses `Authorization: Bearer $SCHEDULE_SECRET` and does not read `DATAFORSEO_MODE`. An empty secret returns 503. A wrong token returns 401. The route does not page the roster and does not accept `parseScheduleBody` fields.

Point the existing Search Console workflow at this route. Send the bearer secret. Send either `projectId` or `gscProperty`, `period` as `YYYY-MM`, and 1 to 2000 rows. The product window is positions 4–20. The current n8n striking-distance filter of 10–20 is not what the Keywords quick-wins panel uses. The unauthenticated "SEO Agent – Search Console" webhook is not the system of record, and this app does not call it.

This route does not write `api_spend` and does not check the project budget. The monthly research snapshot is unchanged. It is still only `labs.ranked_keywords`, `labs.keyword_ideas`, `labs.keyword_overview`, `labs.domain_intersection`, and `labs.bulk_traffic_estimation`.
```

- [ ] **Step 4: Run the test**

Run: `npx vitest run tests/research-partials.test.ts -t "gsc ingest"`

Expected: PASS. A live `DATAFORSEO_MODE` on the handler env still returns 200 and writes no spend row.

- [ ] **Step 5: Commit**

```bash
git add src/lib/gsc/property.ts src/lib/gsc/ingest.ts src/lib/gsc/quick-wins.ts src/lib/gsc/demo.ts src/lib/schedule/http.ts src/app/api/schedule/gsc/route.ts src/db/seed.ts docs/n8n-monthly-refresh.md tests/research-partials.test.ts
git commit -m "feat: ingest Search Console rows and derive quick wins"
```

---

### Task 8: Domain overview UI

**Files:**
- Create: `src/lib/research/domain.ts`
- Create: `src/lib/research/domain-display.ts`
- Create: `src/app/actions/domain.ts`
- Create: `src/components/domain-overview.tsx`
- Create: `src/components/paged-rows.tsx`
- Create: `src/app/domain-overview/page.tsx`
- Create: `src/app/projects/[projectId]/domain/page.tsx`
- Modify: `src/components/project-nav.tsx`
- Modify: `src/components/shell.tsx`
- Modify: `src/components/market-fields.tsx`
- Modify: `src/components/tables.tsx`
- Test: `tests/research-partials.test.ts`

**Interfaces:**
- Consumes: `runParallelCached`, `runDomainRankOverview`'s task builders and estimates, `normalizeDomain`, `MARKETS`, `DEFAULT_MARKET`, `PageHeader`, `KpiStrip`, `Stat`, `ResultFrame`, `RankedTable`.
- Produces:
  - `runDomainOverview(ctx, input: { projectId: string; target: string; market: Market; refresh: boolean })` returning `{ overview, history, pages, keywords }` as four `QueryOutcome`s.
  - `loadDomainTarget(stores, projectId, target, now)` loading the four cache rows for that exact target. Ranked rows with `hasRankGroupFilter` are ignored.
  - `reopenProspectTarget(stores, projectId, now): Promise<string | null>` from the newest interactive `labs.domain_rank_overview` row. Interactive means `offset` is missing or 0, and `limit` is missing or below `LABS_PAGE_LIMIT` (1000).
  - `top3Count(row: DomainOverviewRow | undefined): number | null`
  - `historyBarPct(etv: number | null, maxEtv: number | null): number`
  - `runDomainOverviewAction`.

- [ ] **Step 1: Write the failing test**

Append:

```ts
import { runDomainOverview } from "@/lib/research/domain";
import { historyBarPct, top3Count } from "@/lib/research/domain-display";

describe("domain overview run", () => {
  it("writes the four panels on the Prospects id and stops before any call when the sum does not fit", async () => {
    const stores = createMemoryStores();
    const prospects = await ensureProspectsProject(stores);
    const client = mockClient();
    const spy = vi.spyOn(client, "post");
    const ran = await runDomainOverview(
      { stores, client, budgetSource: "mock", now: new Date("2026-10-02T00:00:00.000Z") },
      { projectId: prospects.id, target: "bakery.example", market: DEFAULT_MARKET, refresh: false },
    );
    expect(spy).toHaveBeenCalledTimes(4);
    expect(ran.overview.rows[0]).toMatchObject({ organicCount: 100 + "bakery".length, target: "bakery.example" });
    expect((await stores.cache.latest(prospects.id, "labs.domain_rank_overview"))?.projectId).toBe(prospects.id);
    expect(top3Count(ran.overview.rows[0])).toBe(3);
    expect(historyBarPct(0, 0)).toBe(0);
    expect(historyBarPct(100, null)).toBe(0);
    expect(historyBarPct(50, 100)).toBe(50);

    const tight = await stores.projects.create({
      name: "Tight",
      primaryDomain: "tight.example",
      competitorDomains: [],
      monthlyApiBudgetUsd: 0.01,
    });
    spy.mockClear();
    const stopped = await runDomainOverview(
      { stores, client, budgetSource: "mock", now: new Date("2026-10-02T00:00:00.000Z") },
      { projectId: tight.id, target: "tight.example", market: DEFAULT_MARKET, refresh: false },
    );
    expect(spy).not.toHaveBeenCalled();
    expect(stopped.overview.budgetBlocked).toBe(true);
    expect(stopped.history.budgetBlocked).toBe(true);
    expect(stopped.pages.budgetBlocked).toBe(true);
    expect(stopped.keywords.budgetBlocked).toBe(true);
  });
});
```

The non-Riverbend overview fixture from Task 3 uses `100 + stem.length` for `organicCount` and `pos_1: 1`, `pos_2_3: 2`, so top 3 is 3.

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run tests/research-partials.test.ts -t "domain overview run"`

Expected: FAIL. `@/lib/research/domain` cannot be resolved.

- [ ] **Step 3: Implement the four-call run and the shared page**

Create `src/lib/research/domain-display.ts`:

```ts
import type { DomainHistoryRow, DomainOverviewRow } from "@/lib/dataforseo/types";

export function top3Count(row: DomainOverviewRow | undefined): number | null {
  if (!row || row.organicPos1 === null || row.organicPos2_3 === null) return null;
  return row.organicPos1 + row.organicPos2_3;
}

export function historyMaxEtv(rows: DomainHistoryRow[]): number | null {
  const values = rows.flatMap((row) => (row.organicEtv === null ? [] : [row.organicEtv]));
  if (values.length === 0) return null;
  return Math.max(...values);
}

export function historyBarPct(etv: number | null, maxEtv: number | null): number {
  if (maxEtv === null || maxEtv <= 0 || etv === null || etv <= 0) return 0;
  return (etv / maxEtv) * 100;
}
```

Create `src/lib/research/domain.ts`:

```ts
import { CACHE_TTL_MS, isFresh } from "@/lib/cache/ttl";
import { estimateDomainRankOverview, estimateHistoricalRankOverview, estimateRankedKeywords, estimateRelevantPages } from "@/lib/cost/estimates";
import { normalizeEndpoint } from "@/lib/dataforseo/normalize";
import { domainRankOverviewTask, historicalRankOverviewTask, rankedKeywordsTask, relevantPagesTask } from "@/lib/dataforseo/tasks";
import type { DomainHistoryRow, DomainOverviewRow, RankedKeywordRow, RelevantPageRow } from "@/lib/dataforseo/types";
import type { EndpointId } from "@/lib/cache/ttl";
import type { Market } from "@/lib/markets";
import { outcomeFromCache, type QueryOutcome } from "@/lib/research/outcome";
import { PANEL_CACHE_SCAN } from "@/lib/research/panel-cache";
import { runParallelCached, type ParallelCall } from "@/lib/research/parallel";
import { hasRankGroupFilter } from "@/lib/research/position";
import type { ResearchContext } from "@/lib/research/service";
import { LABS_PAGE_LIMIT } from "@/lib/schedule/profile";
import type { CacheEntry, Stores } from "@/lib/store/types";

export type DomainPanels = {
  overview: QueryOutcome<DomainOverviewRow> | null;
  history: QueryOutcome<DomainHistoryRow> | null;
  pages: QueryOutcome<RelevantPageRow> | null;
  keywords: QueryOutcome<RankedKeywordRow> | null;
};

const EMPTY_PANELS: DomainPanels = { overview: null, history: null, pages: null, keywords: null };

function interactive(params: unknown): boolean {
  if (!params || typeof params !== "object" || Array.isArray(params)) return false;
  const record = params as Record<string, unknown>;
  if (typeof record.offset === "number" && record.offset > 0) return false;
  if (typeof record.limit === "number" && record.limit >= LABS_PAGE_LIMIT) return false;
  return true;
}

function targetOf(params: unknown): string | null {
  if (!params || typeof params !== "object" || Array.isArray(params)) return null;
  const target = (params as { target?: unknown }).target;
  return typeof target === "string" ? target : null;
}

function callFor(ctx: ResearchContext, endpoint: EndpointId, task: object, ttlMs: number, estimateUsd: number, refresh: boolean): ParallelCall {
  return {
    endpoint,
    params: task,
    ttlMs,
    estimateUsd,
    refresh,
    fetchVendor: async () => {
      const raw = await ctx.client.post(endpoint, { ...task });
      const normalized = normalizeEndpoint(endpoint, raw);
      return { raw, rows: normalized.rows, meta: normalized.meta, costUsd: normalized.costUsd, dataSource: ctx.budgetSource };
    },
  };
}

export async function runDomainOverview(
  ctx: ResearchContext,
  input: { projectId: string; target: string; market: Market; refresh: boolean },
): Promise<{
  overview: QueryOutcome<DomainOverviewRow>;
  history: QueryOutcome<DomainHistoryRow>;
  pages: QueryOutcome<RelevantPageRow>;
  keywords: QueryOutcome<RankedKeywordRow>;
}> {
  const overviewTask = domainRankOverviewTask(input);
  const historyTask = historicalRankOverviewTask(input);
  const pagesTask = relevantPagesTask({ ...input, limit: 20 });
  const keywordsTask = rankedKeywordsTask({ target: input.target, market: input.market, limit: 20 });
  const outcomes = await runParallelCached(
    { stores: ctx.stores, projectId: input.projectId, budgetSource: ctx.budgetSource, now: ctx.now ?? new Date() },
    [
      callFor(ctx, "labs.domain_rank_overview", overviewTask, CACHE_TTL_MS["labs.domain_rank_overview"], estimateDomainRankOverview(), input.refresh),
      callFor(ctx, "labs.historical_rank_overview", historyTask, CACHE_TTL_MS["labs.historical_rank_overview"], estimateHistoricalRankOverview(), input.refresh),
      callFor(ctx, "labs.relevant_pages", pagesTask, CACHE_TTL_MS["labs.relevant_pages"], estimateRelevantPages(pagesTask.limit), input.refresh),
      callFor(ctx, "labs.ranked_keywords", keywordsTask, CACHE_TTL_MS["labs.ranked_keywords"], estimateRankedKeywords(keywordsTask.limit), input.refresh),
    ],
  );
  return {
    overview: outcomes[0] as QueryOutcome<DomainOverviewRow>,
    history: outcomes[1] as QueryOutcome<DomainHistoryRow>,
    pages: outcomes[2] as QueryOutcome<RelevantPageRow>,
    keywords: outcomes[3] as QueryOutcome<RankedKeywordRow>,
  };
}

async function loadOne<T>(stores: Stores, projectId: string, endpoint: EndpointId, target: string, now: Date): Promise<QueryOutcome<T> | null> {
  const entries = await stores.cache.list(projectId, endpoint, PANEL_CACHE_SCAN);
  const matches = entries.filter((entry) => interactive(entry.params) && targetOf(entry.params) === target && !hasRankGroupFilter(entry.params));
  matches.sort((a, b) => b.fetchedAt.getTime() - a.fetchedAt.getTime());
  const entry = matches[0];
  if (!entry) return null;
  return outcomeFromCache<T>(entry, {
    cacheHit: false,
    stale: !isFresh(entry, now),
    budgetBlocked: false,
    recorded: false,
    error: null,
    estimatedCostUsd: 0,
    costUsd: 0,
  });
}

export async function loadDomainTarget(stores: Stores, projectId: string, target: string, now = new Date()): Promise<DomainPanels> {
  const [overview, history, pages, keywords] = await Promise.all([
    loadOne<DomainOverviewRow>(stores, projectId, "labs.domain_rank_overview", target, now),
    loadOne<DomainHistoryRow>(stores, projectId, "labs.historical_rank_overview", target, now),
    loadOne<RelevantPageRow>(stores, projectId, "labs.relevant_pages", target, now),
    loadOne<RankedKeywordRow>(stores, projectId, "labs.ranked_keywords", target, now),
  ]);
  return { overview, history, pages, keywords };
}

export async function reopenProspectTarget(stores: Stores, projectId: string, now = new Date()): Promise<string | null> {
  const entries = await stores.cache.list(projectId, "labs.domain_rank_overview", PANEL_CACHE_SCAN);
  const interactiveRows = entries.filter((entry: CacheEntry) => interactive(entry.params));
  interactiveRows.sort((a, b) => b.fetchedAt.getTime() - a.fetchedAt.getTime());
  return targetOf(interactiveRows[0]?.params);
}

export { EMPTY_PANELS };
```

A blank target never reaches `runDomainOverview`. The action returns the form error first. `keywordsTask` omits `position`, so the object has no `filters` key. `rankedKeywordsTask` returns `Record<string, unknown>` after Task 4, and `limit` is a number. `rankedKeywordsTask` keeps `limit` as a number. Use `estimateRankedKeywords(keywordsTask.limit)` without a cast.

Create `src/app/actions/domain.ts`:

```ts
"use server";

import { revalidatePath } from "next/cache";
import { DomainError, normalizeDomain } from "@/lib/domains";
import { parseMarket, type Market } from "@/lib/markets";
import type { DomainHistoryRow, DomainOverviewRow, RankedKeywordRow, RelevantPageRow } from "@/lib/dataforseo/types";
import { runDomainOverview } from "@/lib/research/domain";
import type { QueryOutcome } from "@/lib/research/outcome";
import { getRuntime, isUuid } from "@/server/runtime";

export type DomainActionState = {
  error: string | null;
  target: string;
  overview: QueryOutcome<DomainOverviewRow> | null;
  history: QueryOutcome<DomainHistoryRow> | null;
  pages: QueryOutcome<RelevantPageRow> | null;
  keywords: QueryOutcome<RankedKeywordRow> | null;
};

export async function runDomainOverviewAction(prev: DomainActionState, formData: FormData): Promise<DomainActionState> {
  const projectId = String(formData.get("projectId") ?? "");
  if (!isUuid(projectId)) return { ...prev, error: "Project not found." };
  const runtime = getRuntime();
  const project = await runtime.stores.projects.get(projectId);
  if (!project) return { ...prev, error: "Project not found." };
  const market = parseMarket(String(formData.get("market") ?? ""));
  if (!market) return { ...prev, error: "Choose a market." };
  let target = "";
  try {
    target = normalizeDomain(String(formData.get("target") ?? ""));
  } catch (error) {
    return { ...prev, error: error instanceof DomainError ? error.message : "Enter a domain like example.com." };
  }
  if (runtime.config.mode === "misconfigured") return { ...prev, error: runtime.config.message };
  const result = await runDomainOverview(
    { stores: runtime.stores, client: runtime.client, budgetSource: runtime.budgetSource },
    { projectId: project.id, target, market, refresh: formData.get("refresh") === "on" },
  );
  if (project.systemKey === null) revalidatePath(`/projects/${project.id}/domain`);
  else revalidatePath("/domain-overview");
  return { error: null, target, ...result };
}

export function domainMarket(project: { locationCode: number; languageCode: string }): Market {
  return parseMarket(`${project.locationCode}:${project.languageCode}`) ?? parseMarket("2840:en")!;
}
```

Create `src/components/paged-rows.tsx`:

```tsx
"use client";

import { useState } from "react";

export function PagedRows<T>({ rows, pageSize = 50, children }: { rows: T[]; pageSize?: number; children: (page: T[]) => React.ReactNode }) {
  const [page, setPage] = useState(0);
  const pages = Math.max(1, Math.ceil(rows.length / pageSize));
  const safe = Math.min(page, pages - 1);
  const slice = rows.slice(safe * pageSize, safe * pageSize + pageSize);
  return (
    <div className="space-y-3">
      {children(slice)}
      {pages > 1 ? (
        <div className="flex items-center gap-2 text-sm">
          <button type="button" className="btn btn-secondary" disabled={safe === 0} onClick={() => setPage(safe - 1)}>Previous</button>
          <span>Page {safe + 1} of {pages}</span>
          <button type="button" className="btn btn-secondary" disabled={safe >= pages - 1} onClick={() => setPage(safe + 1)}>Next</button>
        </div>
      ) : null}
    </div>
  );
}
```

Add `RelevantPagesTable` and `DomainHistoryTable` to `src/components/tables.tsx`, using the existing `Table`, `Th`, and `Td`. History rows show `YYYY-MM`, keyword count, estimated traffic, and a bar:

```tsx
export function DomainHistoryTable({ rows }: { rows: DomainHistoryRow[] }) {
  const maxEtv = historyMaxEtv(rows);
  return (
    <Table>
      <thead>
        <tr>
          <Th>Month</Th>
          <Th align="right">Keywords</Th>
          <Th align="right">Estimated traffic</Th>
          <Th>Traffic</Th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={`${row.year}-${row.month}`}>
            <Td>{row.year}-{String(row.month).padStart(2, "0")}</Td>
            <Td align="right">{formatCount(row.organicCount)}</Td>
            <Td align="right">{formatDecimal(row.organicEtv, 0)}</Td>
            <Td>
              <div className="h-1.5 rounded bg-foreground" style={{ width: `${historyBarPct(row.organicEtv, maxEtv)}%` }} />
            </Td>
          </tr>
        ))}
      </tbody>
    </Table>
  );
}
```

`RelevantPagesTable` columns are URL, estimated traffic, keywords, and position 1. Render URL with the same link classes as `RankedTable`.

Give `MarketFields` an optional `initialMarket?: string`. Initialize its market state with `initialMarket ?? marketKey(DEFAULT_MARKET)`. The domain form passes the page's `marketKey`, which is the project's location and language when that pair is in `MARKETS`, otherwise `2840:en`.

Create `src/components/domain-overview.tsx` as a client component. Props are `projectId`, `initialTarget`, `marketKey`, and the four initial outcomes. The form posts `projectId`, `target`, and `MarketFields` with `initialMarket={marketKey}` and no row limit. The submit button says `Run domain overview`. Below the form:

- KPI strip from `overview.rows[0]`: organic keywords, estimated organic traffic, top 3 via `top3Count`, positions 4–10, positions 11–20. Use `formatCount` and `formatDecimal(value, 0)`. Paid metrics are not rendered.
- When the overview outcome has an error and zero rows, render `role="alert"` with that error instead of the strip.
- History heading `12-month history`. An error with zero rows replaces the table. Otherwise render `DomainHistoryTable` or an `EmptyState` of `No history for this domain yet`.
- Top pages and top keywords each sit in `ResultFrame`. Pass the outcome rows through `PagedRows` at 50. Top pages are already limited to 100 by `LIMITS.pages.max`. The domain run asks for 20.

Create `src/app/projects/[projectId]/domain/page.tsx`:

```tsx
import { notFound } from "next/navigation";
import { DomainOverview } from "@/components/domain-overview";
import { loadDomainTarget } from "@/lib/research/domain";
import { domainMarket } from "@/app/actions/domain";
import { loadProject } from "@/server/loaders";
import { getRuntime, isUuid } from "@/server/runtime";

export const metadata = { title: "Domain" };
export const maxDuration = 60;

export default async function DomainPage({ params }: { params: Promise<{ projectId: string }> }) {
  const { projectId } = await params;
  if (!isUuid(projectId)) notFound();
  const project = await loadProject(projectId);
  if (!project) notFound();
  const panels = await loadDomainTarget(getRuntime().stores, project.id, project.primaryDomain);
  return <DomainOverview projectId={project.id} initialTarget={project.primaryDomain} marketKey={`${domainMarket(project).locationCode}:${domainMarket(project).languageCode}`} {...panels} />;
}
```

The initial field is always `primaryDomain`. Cache for a previously typed competitor is not reopened. `useActionState` keeps the last submission until reload.

Create `src/app/domain-overview/page.tsx`:

```tsx
import { PageHeader } from "@/components/page-header";
import { DomainOverview } from "@/components/domain-overview";
import { ensureProspectsProject } from "@/lib/projects/system";
import { loadDomainTarget, reopenProspectTarget } from "@/lib/research/domain";
import { getRuntime } from "@/server/runtime";

export const metadata = { title: "Domain overview" };
export const maxDuration = 60;

export default async function DomainOverviewPage() {
  const runtime = getRuntime();
  const project = await ensureProspectsProject(runtime.stores);
  const target = await reopenProspectTarget(runtime.stores, project.id);
  const panels = target ? await loadDomainTarget(runtime.stores, project.id, target) : { overview: null, history: null, pages: null, keywords: null };
  return (
    <div className="space-y-4">
      <PageHeader title="Domain overview" description="This lookup is cached on the shared Prospects budget and is not a client project." />
      <DomainOverview projectId={project.id} initialTarget={target ?? ""} marketKey="2840:en" {...panels} />
    </div>
  );
}
```

There is no project nav on this page. The first visit with an empty cache leaves the domain field empty and the panels as empty states.

In `src/components/project-nav.tsx`, insert `{ href: "/domain", label: "Domain" }` after Overview. Treat the path as Research:

```tsx
const research = pathname === base || pathname === `${base}/domain` || pathname === `${base}/keywords` || pathname === `${base}/competitors`;
```

In `src/components/shell.tsx`, add `{ href: "/domain-overview", label: "Domain overview", icon: "globe", current: pathname === "/domain-overview" }` to the workspace array after Projects. Extend the `NavIcon` name union with `"globe"` and render a circle-and-meridian icon before the final bars return:

```tsx
if (name === "globe") {
  return (
    <svg {...common}>
      <circle cx="8" cy="8" r="5.25" />
      <path d="M8 2.75v10.5M2.75 8h10.5M3.6 5.2h8.8M3.6 10.8h8.8" />
    </svg>
  );
}
```

Set `aria-current="page"` when `pathname === item.href`. The Projects link stays current only for `/` and `/projects`.

- [ ] **Step 4: Run the test**

Run: `npx vitest run tests/research-partials.test.ts -t "domain overview run" && npx tsc --noEmit`

Expected: PASS, and `tsc` reports no errors.

- [ ] **Step 5: Commit**

```bash
git add src/lib/research/domain.ts src/lib/research/domain-display.ts src/app/actions/domain.ts src/components/domain-overview.tsx src/components/paged-rows.tsx src/components/tables.tsx src/components/project-nav.tsx src/components/shell.tsx src/components/market-fields.tsx src/app/domain-overview/page.tsx "src/app/projects/[projectId]/domain/page.tsx" tests/research-partials.test.ts
git commit -m "feat: add the domain overview page and Prospects lookup"
```

---

### Task 9: Keywords top pages, quick wins, and the ranked domain control

**Files:**
- Modify: `src/app/actions/research.ts`
- Modify: `src/components/keyword-research.tsx`
- Modify: `src/app/projects/[projectId]/keywords/page.tsx`
- Test: `tests/research-partials.test.ts`

**Interfaces:**
- Consumes: `runRankedKeywords` with `position`, `runRelevantPages`, `gscQuickWins`, `loadUnfilteredRanked`, `PagedRows`, `RankedTable`, `ResultFrame`.
- Produces:
  - `runTopPagesAction` always uses `project.primaryDomain`. It does not read `otherDomain`.
  - `runQuickWinsAction` always uses `project.primaryDomain`, `position: { min: 4, max: 20 }`, and `limit: 50`.

- [ ] **Step 1: Write the failing test**

The Labs quick-wins path is `runRankedKeywords` with the primary domain and window 4–20. Append:

```ts
describe("labs quick wins", () => {
  it("asks for the primary domain at positions 4–20 and limit 50", async () => {
    const stores = createMemoryStores();
    const project = await stores.projects.create({
      name: "Riverbend",
      primaryDomain: "riverbend.example",
      competitorDomains: ["homeschoolhive.example"],
      monthlyApiBudgetUsd: 40,
    });
    const client = mockClient();
    const spy = vi.spyOn(client, "post");
    const outcome = await runRankedKeywords(
      { stores, client, budgetSource: "mock", now: new Date("2026-10-02T00:00:00.000Z") },
      { projectId: project.id, target: project.primaryDomain, market: DEFAULT_MARKET, limit: 50, position: { min: 4, max: 20 }, refresh: false },
    );
    expect(spy).toHaveBeenCalledTimes(1);
    const task = spy.mock.calls[0]?.[1] as { target?: string; limit?: number; filters?: unknown };
    expect(task.target).toBe("riverbend.example");
    expect(task.limit).toBe(50);
    expect(task.filters).toEqual(rankGroupFilters({ min: 4, max: 20 }));
    expect(outcome.rows.map((row) => row.position)).toEqual([4, 5, 6, 7, 8]);
  });
});
```

Import `runRankedKeywords` and `rankGroupFilters`.

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run tests/research-partials.test.ts -t "labs quick wins"`

Expected: FAIL until `runRankedKeywords` forwards `position`. Task 4 already does that. If Task 4 is complete, this test PASSes on the first run. Keep the test. It locks the quick-wins request shape.

- [ ] **Step 3: Add the two actions and the Keywords panels**

Add `runTopPagesAction` and `runQuickWinsAction` to `src/app/actions/research.ts`. Both require the project, a market, and a configured DataForSEO mode, using the same `fail` helper as `runRankedAction`. `runTopPagesAction` calls `runRelevantPages` with `target: project.primaryDomain` and `readLimit(formData, LIMITS.pages.default, LIMITS.pages.max)`. `runQuickWinsAction` calls `runRankedKeywords` with `target: project.primaryDomain`, `limit: 50`, and `position: { min: 4, max: 20 }`. Neither action reads `otherDomain` or `rankedDomain`.

Export `maxDuration = 60` from the keywords page. Load `gscProperty`, the latest GSC period, and `gscQuickWins` for that period when `gscProperty` is non-null. Pass `competitors`, `gscProperty`, `gscPeriod`, and `gscRows` into `KeywordResearch`. Ranked still comes from `loadUnfilteredRanked`. Top pages and Labs quick wins initial outcomes are `null`.

Replace `RankedPanel` so the form contains:

- hidden `projectId`
- a select named `rankedDomain` whose options are the primary domain and then `competitors`
- an input named `otherDomain` labeled `Other domain`, placeholder `example.com`
- a select named `positionMode` with options `any` (label `Any`), `4-20` (label `4–20`), and `custom` (label `Custom`)
- inputs `positionMin` and `positionMax` rendered when the local mode state is `custom`
- the existing `MarketFields` for the ranked limit

Copy under the select: `A non-empty Other domain is used instead of the menu.`

Add `TopPagesPanel` under Ideas. Heading `Top pages`. Lede `Organic pages for the primary domain. Cached for 14 days.` Form posts `projectId` and `MarketFields` with `limitDefault={LIMITS.pages.default}` and `limitMax={LIMITS.pages.max}`. `ResultFrame` wraps `PagedRows` of `RelevantPagesTable`.

Add `QuickWinsPanel` under Top pages.

When `gscProperty` is non-null, do not render a Labs form. Status line: `GSC · {gscPeriod ?? "no snapshot"} · {gscProperty}`. Table columns: query, page (blank when null), clicks, impressions, CTR via `formatPercent(row.ctr)`, position via `formatDecimal(row.position, 1)`. Page the rows with `PagedRows` at 50. The query already sliced to 100. When `gscRows` is empty, render `EmptyState` with title `No quick wins in this snapshot` and description `The property is connected and the latest snapshot has no queries in positions 4–20.`

When `gscProperty` is null, the lede is `Labs positions 4–20 because no Search Console property is saved.` The form posts only `projectId` and market, with no limit field and no domain select. The button says `Run quick wins`. Render `ResultFrame` and `PagedRows` of `RankedTable`.

- [ ] **Step 4: Run the test**

Run: `npx vitest run tests/research-partials.test.ts -t "labs quick wins" && npx tsc --noEmit`

Expected: PASS, and `tsc` reports no errors.

- [ ] **Step 5: Commit**

```bash
git add src/app/actions/research.ts src/components/keyword-research.tsx "src/app/projects/[projectId]/keywords/page.tsx" tests/research-partials.test.ts
git commit -m "feat: add top pages, quick wins, and ranked domain filters"
```

---

### Task 10: Keyword gap panel

**Files:**
- Modify: `src/components/competitor-research.tsx`
- Modify: `src/components/tables.tsx`
- Modify: `src/app/projects/[projectId]/competitors/page.tsx`
- Modify: `src/app/actions/research.ts`
- Test: `tests/research-partials.test.ts`

**Interfaces:**
- Consumes: `runKeywordGapAction`, `saveKeywordGapAction`, `GapItem`, `keywordGaps.latestRun`.
- Produces: the Competitors page initial gap state from the latest saved run, not from `loadSavedIntersection(..., false)`. Overlap still uses `loadSavedIntersection(..., true)`. Traffic still uses `loadLatest`.

- [ ] **Step 1: Write the failing test**

Append a test that a saved run reloads both lists without calling `client.post`:

```ts
describe("saved gap reload", () => {
  it("returns the stored missing and weak rows from the latest run", async () => {
    const stores = createMemoryStores();
    const project = await stores.projects.create({
      name: "Riverbend",
      primaryDomain: "riverbend.example",
      competitorDomains: ["homeschoolhive.example"],
      monthlyApiBudgetUsd: 40,
    });
    const client = mockClient();
    const ctx = { stores, client, budgetSource: "mock" as const, now: new Date("2026-10-02T00:00:00.000Z") };
    const input = { projectId: project.id, primaryDomain: project.primaryDomain, competitors: ["homeschoolhive.example"], market: DEFAULT_MARKET, limit: 50, refresh: false };
    await runKeywordGap(ctx, input);
    const saved = await saveKeywordGap(stores, { ...input, now: ctx.now });
    expect(saved.ok).toBe(true);
    const latest = await stores.keywordGaps.latestRun(project.id);
    expect(latest?.items.some((item) => item.list === "weak" && item.keyword === "riverbend weak spot")).toBe(true);
    expect(latest?.items.some((item) => item.list === "missing")).toBe(true);
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run tests/research-partials.test.ts -t "saved gap reload"`

Expected: PASS once Task 5 is in place. Keep it. It is the reload contract for this panel.

- [ ] **Step 3: Replace the gap panel**

Delete `runGapAction` from `src/app/actions/research.ts`. Keep `runOverlapAction`, `runTrafficAction`, and `runIntersection` for overlap (`intersections: true` only). Remove the `intersections === false` branch by making `runIntersection` local to overlap and deleting the `intersections` parameter. `runOverlapAction` calls it directly.

Add `GapTable` to `tables.tsx`. Columns: keyword, volume, KD, intent, our position, best competitor, score, competitor positions. Our position is `—` when null. Score is `—` when null, otherwise `formatDecimal(score, 4)`. Competitor positions use `domain:position` joined with `"; "`.

On the competitors page, stop calling `loadSavedIntersection` for `false`. Load `stores.keywordGaps.latestRun(project.id)`. Build the initial action state:

```ts
function savedOutcome(items: GapItem[]): QueryOutcome<GapItem> {
  const rows = items.slice(0, 100);
  return emptyOutcome("labs.domain_intersection", null, {
    rows,
    meta: { totalCount: items.length, itemsCount: rows.length },
    recorded: false,
    servedFrom: "cache",
  });
}
```

Map stored rows into `GapItem` by copying the stored fields and setting `list`. Pass `initial={{ error: null, missing: savedOutcome(missing), weak: savedOutcome(weak), runId: run?.id ?? null }}`.

Export `maxDuration = 60` from the page. Keep the empty state when `competitorDomains.length === 0`.

Replace `GapPanel` in `competitor-research.tsx`. Props: `projectId`, `primary`, `competitors`, `initial: GapActionState`. Local state `tab` is `"missing" | "weak"`, default `"missing"`. Checkboxes named `competitors`, one per saved domain, default the first checkbox checked. Selection order is repaired on the server by `selectGapCompetitors`. `MarketFields` uses the intersection default and max. Buttons: `Run keyword gap` submits `runKeywordGapAction`. `Save` submits `saveKeywordGapAction` through a second form that repeats the hidden project id, market, limit, and checked competitors. The simplest shared state is one form with two submit buttons whose `formAction` is set to the matching server action. `useActionState` accepts one action, so use `runKeywordGapAction` as the state action and give the Save button `formAction={saveKeywordGapAction}`. Both actions return `GapActionState`.

Render two tabs as buttons with `aria-pressed`. The visible `ResultFrame` receives `state.missing` or `state.weak`. Its children are `PagedRows` at 50 around `GapTable`. When `state.error` is set and the visible list has no rows, `ResultFrame` already shows the alert.

Export control: when `state.runId` is set, an anchor `href={`/api/projects/${projectId}/keyword-gap/${state.runId}`}` with text `Export CSV`. When it is null, a disabled button with the same text and `aria-disabled="true"`.

Leave the Traffic and Overlap panels in this file. Overlap keeps its single competitor select.

- [ ] **Step 4: Run the tests**

Run: `npx vitest run tests/research-partials.test.ts tests/research.test.ts && npx tsc --noEmit`

Expected: PASS. No remaining import of `runGapAction`.

- [ ] **Step 5: Commit**

```bash
git add src/components/competitor-research.tsx src/components/tables.tsx "src/app/projects/[projectId]/competitors/page.tsx" src/app/actions/research.ts tests/research-partials.test.ts
git commit -m "feat: replace the single-competitor gap panel with a saved keyword gap"
```

---

### Task 11: Project form Search Console property

**Files:**
- Modify: `src/lib/projects/validation.ts`
- Modify: `src/components/project-form.tsx`
- Modify: `src/app/actions/projects.ts`
- Modify: `src/app/projects/[projectId]/edit/page.tsx`
- Modify: `src/app/projects/new/page.tsx` only if it builds the form initial state. It does not. Leave it.
- Test: `tests/research.test.ts`

**Interfaces:**
- Consumes: `parseGscProperty` from Task 7 and `projects.getByGscProperty` from Task 2.
- Produces: `ProjectInput.gscProperty: string | null`. Create and update persist that field. They never write `systemKey`.

- [ ] **Step 1: Write the failing test**

Append to the `project validation` describe in `tests/research.test.ts`:

```ts
it("accepts a domain property and a URL prefix, and rejects a bare host", () => {
  expect(validateProjectInput({
    name: "Riverbend",
    primaryDomain: "riverbend.example",
    competitorDomainsRaw: "",
    monthlyApiBudgetRaw: "",
    gscPropertyRaw: "sc-domain:WWW.Riverbend.example",
  }).gscProperty).toBe("sc-domain:riverbend.example");
  expect(validateProjectInput({
    name: "Riverbend",
    primaryDomain: "riverbend.example",
    competitorDomainsRaw: "",
    monthlyApiBudgetRaw: "",
    gscPropertyRaw: "https://riverbend.example/menu",
  }).gscProperty).toBe("https://riverbend.example/menu");
  expect(() => validateProjectInput({
    name: "Riverbend",
    primaryDomain: "riverbend.example",
    competitorDomainsRaw: "",
    monthlyApiBudgetRaw: "",
    gscPropertyRaw: "riverbend.example",
  })).toThrow(/Search Console property/);
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run tests/research.test.ts -t "domain property"`

Expected: FAIL. `gscProperty` is undefined, or the bare host does not throw.

- [ ] **Step 3: Add the field and the unique-property check**

Add `gscPropertyRaw?: string` to `validateProjectInput`. Include `gscProperty: parseGscProperty(input.gscPropertyRaw ?? "")` on the returned object. Add `gscProperty: string | null` to `ProjectInput`.

In `ProjectForm`, add optional state `gscProperty` initialized from `initial?.gscProperty ?? ""`. Render:

```tsx
<label className="block">
  <span className="label">Search Console property</span>
  <span className="hint">Optional. Use sc-domain:example.com or an http(s) URL prefix.</span>
  <input
    name="gscProperty"
    value={gscProperty}
    onChange={(event) => setGscProperty(event.target.value)}
    className="input font-mono"
    placeholder="sc-domain:example.com"
    spellCheck={false}
  />
</label>
```

Pass `gscProperty: project.gscProperty ?? ""` from the edit page initial object. A blank field stores null.

In `readDraft`, pass `gscPropertyRaw: String(formData.get("gscProperty") ?? "")`. After a valid draft in both create and update, if `draft.gscProperty` is non-null:

```ts
const other = await getRuntime().stores.projects.getByGscProperty(draft.gscProperty);
if (other && other.id !== id) {
  return { error: `That Search Console property is already on ${other.name}.` };
}
```

Create has no id, so any `other` rejects. Update ignores the project being saved. `ProjectDraft` already has optional `gscProperty` from Task 2. Pass `gscProperty: draft.gscProperty` into `create` and `update`. Do not pass `systemKey`.

The Prospects edit branch from Task 6 still returns before the form, so this field is not offered there.

- [ ] **Step 4: Run the test**

Run: `npx vitest run tests/research.test.ts && npx tsc --noEmit`

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/lib/projects/validation.ts src/components/project-form.tsx src/app/actions/projects.ts "src/app/projects/[projectId]/edit/page.tsx" tests/research.test.ts
git commit -m "feat: save an optional Search Console property on the project"
```

---

### Task 12: End-to-end mock checks and the manual smoke list

**Files:**
- Modify: `tests/research-partials.test.ts`
- Modify: `docs/n8n-monthly-refresh.md` only if Task 7 did not already record the five endpoint ids. It did. Do not add a second copy.
- Modify: `tests/schedule.test.ts` with the locked endpoint assertion below.

**Interfaces:**
- Consumes every producer from Tasks 1 through 11. This task adds no production function.

- [ ] **Step 1: Write the failing test**

Append to `tests/schedule.test.ts`:

```ts
it("keeps the monthly snapshot on the five Labs endpoints and does not send a position filter", () => {
  const plan = planProjectRefresh({ primaryDomain: "client.example", competitorDomains: ["rival.example"] });
  expect([...new Set(plan.map((query) => query.endpoint))].sort()).toEqual([
    "labs.bulk_traffic_estimation",
    "labs.domain_intersection",
    "labs.keyword_ideas",
    "labs.keyword_overview",
    "labs.ranked_keywords",
  ]);
  expect(plan.some((query) => query.endpoint === "labs.domain_rank_overview" || query.endpoint === "labs.historical_rank_overview" || query.endpoint === "labs.relevant_pages")).toBe(false);
  expect(plan.filter((query) => query.endpoint === "labs.ranked_keywords").every((query) => !("filters" in query.task))).toBe(true);
  const gaps = plan.filter((query) => query.endpoint === "labs.domain_intersection" && query.task.intersections === false);
  expect(gaps).toHaveLength(8);
  expect(new Set(gaps.map((query) => query.task.target1))).toEqual(new Set(["rival.example"]));
});
```

Append to `tests/research-partials.test.ts`:

```ts
describe("mock research partials for Riverbend", () => {
  it("runs overview, gap, and GSC quick wins while the example env stays mock", async () => {
    const example = readFileSync(".env.example", "utf8");
    expect(example).toMatch(/^DATAFORSEO_MODE=mock$/m);
    expect(example).toMatch(/^AUDIT_MODE=mock$/m);

    const stores = createMemoryStores();
    const project = await stores.projects.create({
      name: "Riverbend (demo)",
      primaryDomain: "riverbend.example",
      competitorDomains: ["homeschoolhive.example"],
      monthlyApiBudgetUsd: 40,
    });
    await ensureDemoGsc(stores, project);
    const wins = gscQuickWins(await stores.gsc.listPeriod(project.id, "2026-10"));
    expect(wins.map((row) => row.query)).toEqual(["apple pie near me", "pecan pie", "order pumpkin pie", "pie shop"]);

    const client = mockClient();
    const overview = await runDomainOverview(
      { stores, client, budgetSource: "mock", now: new Date("2026-10-02T00:00:00.000Z") },
      { projectId: project.id, target: project.primaryDomain, market: DEFAULT_MARKET, refresh: false },
    );
    expect(overview.overview.rows[0]).toMatchObject({ organicCount: 244, organicEtv: 1275 });
    expect(overview.history.rows).toHaveLength(12);
    expect(overview.pages.rows.length).toBeGreaterThan(0);
    expect(overview.keywords.rows[0]?.position).toBe(1);

    const gap = await runKeywordGap(
      { stores, client, budgetSource: "mock", now: new Date("2026-10-02T00:00:00.000Z") },
      { projectId: project.id, primaryDomain: project.primaryDomain, competitors: ["homeschoolhive.example"], market: DEFAULT_MARKET, limit: 50, refresh: false },
    );
    expect(gap.missing.rows.length).toBeGreaterThan(0);
    expect(gap.weak.rows.some((row) => row.keyword === "riverbend weak spot")).toBe(true);
    const prospects = await ensureProspectsProject(stores);
    expect(clientProjects([project, prospects]).map((item) => item.name)).toEqual(["Riverbend (demo)"]);
  });
});
```

- [ ] **Step 2: Run the tests to verify the new schedule assertion**

Run: `npx vitest run tests/schedule.test.ts -t "five Labs endpoints"`

Expected: PASS if `planProjectRefresh` was left unchanged. FAIL if an earlier task added an endpoint or a `filters` key. Remove that addition. Do not change `planProjectRefresh` to make this pass by editing the expected list.

- [ ] **Step 3: Run the full verification**

Run: `npm test && npm run typecheck && npm run build`

Expected: all three exit 0. Postgres tests stay skipped when `postgres://seo:seo@localhost:5432/seo_test` is down. When it is up, the coalesce upsert from Task 2 passes and the migration from `drizzle/0005_research_partials.sql` has been applied by the existing migrator call.

Do not change `DATAFORSEO_MODE` or `AUDIT_MODE` in `.env`, `.env.example`, or `resolveDataForSeoConfig`.

- [ ] **Step 4: Manual mock smoke, after deploy, with `DATAFORSEO_MODE` still `mock`**

These checks are not part of `npm test`. Run them against the deployed mock environment before calling the feature done:

1. Open Riverbend → Domain. The primary domain shows the KPI strip, a 12-month table from 2025-11 through 2026-10, top pages, and top keywords.
2. Open Riverbend → Keywords. Ranked accepts `homeschoolhive.example` from the menu and a 4–20 window. Reload the page and confirm the reopened Ranked list is not that filtered query. Top pages returns rows. Quick wins shows `apple pie near me`, `pecan pie`, `order pumpkin pie`, and `pie shop`, and does not show `bakery`.
3. Open Riverbend → Competitors. Keyword gap against `homeschoolhive.example` shows a Missing tab and a Weak tab that includes `riverbend weak spot`. Save, then Export CSV. With this one competitor the file matches the on-screen keywords. A merge longer than 100 rows is the only case where the file is longer than the on-screen cap.
4. Open `/domain-overview`. Type a domain that is not a project. The lookup succeeds. The project directory does not list Prospects.
5. When the BMP project is present, open its Domain page and run the primary domain once. Confirm either a budget stop or a mock result, and confirm the environment is still `mock`.

- [ ] **Step 5: Commit**

```bash
git add tests/research-partials.test.ts tests/schedule.test.ts
git commit -m "test: lock the monthly plan and the Riverbend mock research path"
```

---

## Spec coverage

The implementer does not need to extend this list. It is the check used when the plan was written.

| Spec requirement | Task |
| --- | --- |
| Score `volume / max(KD, 1)`, half up to 4 decimals, null volume | Task 1 |
| Weak filter `ourPosition > theirPosition`, equals and nulls drop | Tasks 1 and 3 |
| Merge within one list, keep a keyword on both lists, pecan-pie pin | Task 1 |
| Position window helpers and rank-group filters | Tasks 1 and 4 |
| `gsc_property`, snapshot coalesce key, gap tables, `system_key` | Task 2 |
| Memory and Postgres reads and writes | Task 2 |
| Three Labs endpoints, fixtures, normalizers, guards, TTL | Task 3 |
| Ranked target plus optional window, unfiltered list unchanged | Task 4 |
| Parallel gap, save, CSV, formula quote, 101st row | Task 5 |
| Prospects seed, hidden from directory, shell, reports, and schedules | Task 6 |
| `POST /api/schedule/gsc`, Riverbend fixture, quick wins | Task 7 |
| Domain subtab, `/domain-overview`, CSS history bars | Task 8 |
| Top pages, quick wins, ranked selector | Task 9 |
| Keyword gap panel, save, export | Task 10 |
| Project form property | Task 11 |
| Monthly endpoint lock, `npm test`, typecheck, build, manual smoke | Task 12 |
| `DATAFORSEO_MODE` and `AUDIT_MODE` unchanged | Every task. No step edits those files |
| `planProjectRefresh` unchanged | Task 12 assertion |
| No nullable `project_id`, `competitors_domain`, `page_intersection`, GA4, draft scoring, gap status, quick-wins CSV, chart library, or M10 section | No task adds them |
