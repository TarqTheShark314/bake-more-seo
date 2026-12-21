# M8 Content Brief + Draft Scoring Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship a mock-first Research → Content page that generates one saved content brief for a keyword and scores a pasted draft against that brief.

**Architecture:** One page at `/projects/[id]/content`. Generate runs a depth-10 desktop SERP through `runCachedQuery` (`serp.content_top10`), fetches rival HTML with a new fetcher, builds a deterministic skeleton, then overlays an LLM JSON object. Score is a pure function of the saved brief and the pasted title, meta, and body. Briefs and scores are ordinary table writes. The score path does not call DataForSEO, does not call the LLM, and does not write `api_spend`. The approved spec ships the brief and the score together because they share the page, the brief row, and the pinned apple-pie demo. This plan does not split them.

**Tech Stack:** Next.js App Router (async `params` and `searchParams`), Drizzle/Neon, Vitest, the existing DataForSEO client, `runCachedQuery`, `cheerio` (already installed). No new npm package.

**Spec:** `docs/superpowers/specs/2026-11-02-m8-content-brief-design.md`. Before editing `src/app/projects/[projectId]/content/page.tsx`, read the Next.js guide in `node_modules/next/dist/docs/` and copy the async `params` pattern from `src/app/projects/[projectId]/keywords/page.tsx`. `searchParams` is also a `Promise`. Do not add a chart library. Do not add a visual system. Do not add rules to `src/app/globals.css`.

## Global Constraints

- `DATAFORSEO_MODE` stays `mock`. Do not flip it to live. Do not edit the `DATAFORSEO_MODE` line in `.env` or `.env.example`. Do not change `resolveDataForSeoConfig`. Unset mode with credentials still means live. This build assumes the deployed env stays `mock`.
- Do not add the content SERP, the HTML fetch, or the LLM call to `planProjectRefresh`. The monthly research plan stays the five Labs endpoints it has today: `labs.ranked_keywords`, `labs.keyword_ideas`, `labs.keyword_overview`, `labs.domain_intersection`, `labs.bulk_traffic_estimation`. Briefs are on demand.
- Do not edit anything under `src/lib/audits/`, the audit route, the audit page, or `AUDIT_MODE`. Rival HTML is a new fetcher. It does not import the audit crawler, Playwright, or `AUDIT_USER_AGENT`.
- Do not add a Google Docs plugin, a WordPress plugin, or any in-editor add-on. Do not add a backlink outreach list, originality or plagiarism, a tone-of-voice score, live-as-you-type scoring, or AI Compose or Rephrase.
- Do not add a mobile SERP, a device picker, or a second Labs call (`keyword_ideas`, `related_keywords`, or OnPage `content_parsing`) inside the brief.
- Scoring does not call DataForSEO, does not call an LLM, and does not write an `api_spend` row. Scoring does not read `DATAFORSEO_MODE`.
- Do not add an n8n schedule, a schedule route, or an M10 report section for briefs. Do not raise `src/app/api/schedule/research/route.ts` above 300. There is no `POST /api/schedule/content`.
- Do not store briefs on the Prospects system project. Do not add brief delete, CSV export, stored rival HTML, or rival JavaScript execution.
- Do not add an art-bot branding pass. This feature uses the classes that already exist (`.card`, `.badge`, `.meter`, `.alert`, `.section-title`, `.data-table`, `.empty`). It does not add rules to `globals.css` and does not change shared tokens, the sidebar, or other tabs. Do not use `.meter.is-over`.
- Do not change the rank tracker. `serpOrganic` stays depth 100, uncached, and on the spend id `serp.google_organic`. Do not change `estimateSerp`. Do not change the `postJson` default of 60 seconds. Do not change `LLM_TIMEOUT_MS` (120 seconds, AEO).
- `cheerio` is already a dependency. Do not add an npm package. The LLM call is `fetch` to a chat-completions URL. While `DATAFORSEO_MODE` resolves to `mock`, do not read `CONTENT_LLM_API_KEY` and do not call the LLM host.
- Add `CONTENT_LLM_BASE_URL`, `CONTENT_LLM_MODEL`, and `CONTENT_LLM_API_KEY` to `.env.example` as blank or commented lines. Do not change the `DATAFORSEO_MODE=mock` line. Never prefix those names with `NEXT_PUBLIC_`. The client bundle never receives DataForSEO credentials, `CONTENT_LLM_API_KEY`, or `SCHEDULE_SECRET`.
- Neon migration is `drizzle/0006_content_briefs.sql` for `content_briefs` and `content_draft_scores`. Stored draft text is capped at 20,000 UTF-16 code units. Apply that migration to Neon after merge, the same way `0002` through `0005` were applied. Do not run that migration against Neon as part of writing or implementing this plan. The existing Postgres test migrator may apply it to local `seo_test` when that database is up.
- The Content page exports `maxDuration = 60`. The content SERP timeout is 20 seconds. Mock fixtures are pinned, including the apple pie brief (word-count target 300, Flesch target 80). Two pinned drafts score 88 and 13.
- SERP and fetch failures stay on the page. They do not answer HTTP 500. An LLM failure still saves the skeleton and marks the brief incomplete.
- `api_cache.project_id` and `api_spend.project_id` stay `NOT NULL`.

## File map

| File | Responsibility |
| --- | --- |
| `src/lib/content/text.ts` | Whitespace collapse, words, sentences, syllables, Flesch |
| `src/lib/content/fixtures.ts` | Apple-pie pages, PAA, and `apple pie` phrase swap |
| `src/lib/content/types.ts` | Outline, FAQ, rival card, brief, score breakdown |
| `src/lib/content/serp-mock.ts` | `buildMockContentSerp` only. Not a `buildMockPayload` case |
| `src/lib/content/fetch-rivals.ts` | Rival HTML fetch, mock fixtures, live SSRF guard, cheerio extract |
| `src/lib/content/skeleton.ts` | Related terms, medians, targets, skeleton outline, entities, FAQ, tips |
| `src/lib/content/llm.ts` | Mock overlay, live chat-completions call, overlay validation |
| `src/lib/content/brief.ts` | `generateContentBrief` |
| `src/lib/content/score.ts` | Pure `scoreDraft` and `saveDraftScore` |
| `src/lib/content/copy.ts` | User-facing strings shared by the action and the page |
| `src/lib/cache/ttl.ts` | `LabsEndpointId`, `serp.content_top10`, 7-day TTL, label `Content SERP` |
| `src/lib/cost/estimates.ts` | `estimateContentSerp()` returns `0.002` |
| `src/lib/dataforseo/types.ts` | `ContentOrganicRow`, optional `ResultMeta.paa` |
| `src/lib/dataforseo/tasks.ts` | `contentSerpTask` |
| `src/lib/dataforseo/normalize.ts` | `normalizeContentSerp`. `normalizeEndpoint` stays Labs-only |
| `src/lib/dataforseo/client.ts` | `serpContentTop10`. `post` and `PATHS` stay Labs-only |
| `src/lib/dataforseo/mock.ts` | Parameter type becomes `LabsEndpointId`. No content case |
| `src/lib/research/service.ts` | `vendorCall` / `fetchResearchPayload` take `LabsEndpointId` |
| `src/lib/research/domain.ts` | `callFor` takes `LabsEndpointId` |
| `drizzle/0006_content_briefs.sql` | Both tables and indexes |
| `drizzle/meta/_journal.json` | Journal entry only. No new snapshot |
| `src/db/schema.ts` | Drizzle twins of that SQL |
| `src/lib/store/types.ts` | `ContentStore` on `Stores` |
| `src/lib/store/content-memory.ts` | Memory briefs and scores |
| `src/lib/store/memory.ts` | Wire the memory store and drop it on project delete |
| `src/db/content-store.ts` | Postgres briefs and scores |
| `src/db/store.ts` | Wire the Postgres store |
| `src/app/actions/content.ts` | Generate and score actions |
| `src/components/content-brief.tsx` | Generate form, brief, paste score |
| `src/components/project-nav.tsx` | Content subtab |
| `src/app/projects/[projectId]/content/page.tsx` | Page, `maxDuration = 60` |
| `.env.example` | Three commented LLM names. `DATAFORSEO_MODE=mock` unchanged |
| `tests/content-brief.test.ts` | Metrics, SERP, rivals, skeleton, LLM, orchestrator, score |
| `tests/ttl-cost.test.ts` | TTL and `0.002` guard |
| `tests/postgres.test.ts` | Skippable round-trip. Truncate list includes the new tables |
| `tests/schedule.test.ts` | Monthly plan still excludes `serp.content_top10` |

---

### Task 1: Text metrics

**Files:**
- Create: `src/lib/content/text.ts`
- Test: `tests/content-brief.test.ts`

**Interfaces:**
- Consumes: nothing.
- Produces:
  - `collapseKeyword(raw: string): string` — trim, then collapse internal whitespace to one space.
  - `countWords(text: string): string[]` — split on whitespace, strip leading and trailing characters that are not ASCII letters or digits, drop empties.
  - `countSentences(text: string): number` — split on `[.!?]+`, trim, drop empties. Zero sentences returns 1.
  - `countSyllables(word: string): number` — letters only, lowercase, count runs of `[aeiouy]`. If the letters end in `e` and the count is greater than 1, subtract 1. Minimum 1 when the word has a letter. A word with no letter returns 1.
  - `fleschReadingEase(text: string): number | null` — `206.835 − 1.015 × (words / sentences) − 84.6 × (syllables / words)`, clamped to 0–100, then `Math.round`. Zero words returns null.

- [ ] **Step 1: Write the failing test**

Create `tests/content-brief.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { collapseKeyword, countSentences, countSyllables, countWords, fleschReadingEase } from "@/lib/content/text";

describe("content text metrics", () => {
  it("collapses the keyword the operator typed", () => {
    expect(collapseKeyword("  Apple   Pie \n ")).toBe("Apple Pie");
  });

  it("counts words, sentences, and syllables by the brief rules", () => {
    expect(countWords("  Apple, pie!\nCrust.")).toEqual(["Apple", "pie", "Crust"]);
    expect(countSentences("One. Two! Three?")).toBe(3);
    expect(countSentences("No punctuation here")).toBe(1);
    expect(countSyllables("apples")).toBe(1);
    expect(countSyllables("bake")).toBe(1);
    expect(countSyllables("pie")).toBe(1);
    expect(countSyllables("gold")).toBe(1);
    expect(countSyllables("2026")).toBe(1);
    expect(fleschReadingEase("   ")).toBeNull();
  });

  it("scores the apple pie recipe visible text at 50 words and Flesch 87", () => {
    const visible = [
      "Apple Pie Recipe",
      "Pie crust",
      "Apple filling",
      "Warm apples bake in a flaky crust until the filling sets and the top turns gold. Bakers rest the dough so the crust stays tender and the slices hold. A pinch of spice keeps the fruit bright without turning the pie too sweet.",
    ].join("\n");
    expect(countWords(visible)).toHaveLength(50);
    expect(fleschReadingEase(visible)).toBe(87);
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run tests/content-brief.test.ts`

Expected: FAIL. The module `@/lib/content/text` cannot be resolved.

- [ ] **Step 3: Write the implementation**

Create `src/lib/content/text.ts`:

```ts
export function collapseKeyword(raw: string): string {
  return raw.trim().replace(/\s+/g, " ");
}

export function countWords(text: string): string[] {
  return text
    .split(/\s+/)
    .map((word) => word.replace(/^[^A-Za-z0-9]+|[^A-Za-z0-9]+$/g, ""))
    .filter((word) => word.length > 0);
}

export function countSentences(text: string): number {
  const parts = text.split(/[.!?]+/).map((part) => part.trim()).filter((part) => part.length > 0);
  return parts.length === 0 ? 1 : parts.length;
}

export function countSyllables(word: string): number {
  const letters = word.toLowerCase().replace(/[^a-z]/g, "");
  if (!letters) return 1;
  const runs = letters.match(/[aeiouy]+/g);
  let count = runs ? runs.length : 0;
  if (letters.endsWith("e") && count > 1) count -= 1;
  return Math.max(1, count);
}

export function fleschReadingEase(text: string): number | null {
  const words = countWords(text);
  if (words.length === 0) return null;
  const sentences = countSentences(text);
  const syllables = words.reduce((sum, word) => sum + countSyllables(word), 0);
  const raw = 206.835 - 1.015 * (words.length / sentences) - 84.6 * (syllables / words.length);
  return Math.round(Math.min(100, Math.max(0, raw)));
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `npx vitest run tests/content-brief.test.ts`

Expected: PASS. 3 tests.

- [ ] **Step 5: Commit**

```bash
git add tests/content-brief.test.ts src/lib/content/text.ts
git commit -m "feat: add content brief text metrics"
```

---

### Task 2: Content SERP endpoint, fixture, and normalizer

**Files:**
- Create: `src/lib/content/fixtures.ts`
- Create: `src/lib/content/serp-mock.ts`
- Modify: `src/lib/cache/ttl.ts`
- Modify: `src/lib/cost/estimates.ts`
- Modify: `src/lib/dataforseo/types.ts`
- Modify: `src/lib/dataforseo/tasks.ts`
- Modify: `src/lib/dataforseo/normalize.ts`
- Modify: `src/lib/dataforseo/client.ts`
- Modify: `src/lib/dataforseo/mock.ts` (import type only)
- Modify: `src/lib/research/service.ts` (`vendorCall` and `fetchResearchPayload` take `LabsEndpointId`)
- Modify: `src/lib/research/domain.ts` (`callFor` takes `LabsEndpointId`)
- Modify: `tests/ttl-cost.test.ts`
- Test: `tests/content-brief.test.ts`

**Interfaces:**
- Consumes: `collapseKeyword` from Task 1. `DataForSeoClient.postJson` (private, 60 second default). `readEnvelope` in `normalize.ts`. `MARKETS` / `DEFAULT_MARKET`.
- Produces:
  - `LabsEndpointId` — the eight Labs ids that exist today. `EndpointId` is `LabsEndpointId | "serp.content_top10"`.
  - `CACHE_TTL_MS["serp.content_top10"]` is `7 * DAY_MS`. `endpointLabel("serp.content_top10")` is `Content SERP`.
  - `estimateContentSerp(): number` returns `0.002`. `estimateSerp` is unchanged.
  - `ContentOrganicRow = { rank: number; url: string; title: string | null; description: string | null }`.
  - `ResultMeta.paa?: string[]`.
  - `contentSerpTask(input: { keyword: string; market: Market }): ContentSerpTask` with `keyword` collapsed and lowercased, `device: "desktop"`, `depth: 10`.
  - `buildMockContentSerp(task: ContentSerpTask): unknown`.
  - `normalizeContentSerp(raw: unknown): { costUsd: number; rows: ContentOrganicRow[]; meta: ResultMeta }`.
  - `DataForSeoClient.serpContentTop10(task: ContentSerpTask): Promise<unknown>`. Mock does not call `fetch`. Live posts the task plus `os: "windows"` to the existing organic live URL with a 20 second timeout.
  - `PATHS`, `DataForSeoClient.post`, and `buildMockPayload` accept `LabsEndpointId` only. `normalizeEndpoint` accepts `LabsEndpointId` only. There is no Labs path and no `buildMockPayload` case for the content SERP.

- [ ] **Step 1: Write the failing test**

Append to `tests/content-brief.test.ts`:

```ts
import { CACHE_TTL_MS, DAY_MS, endpointLabel } from "@/lib/cache/ttl";
import { estimateContentSerp, estimateSerp } from "@/lib/cost/estimates";
import { DataForSeoClient } from "@/lib/dataforseo/client";
import { normalizeContentSerp } from "@/lib/dataforseo/normalize";
import { contentSerpTask } from "@/lib/dataforseo/tasks";
import { buildMockContentSerp } from "@/lib/content/serp-mock";
import { DEFAULT_MARKET } from "@/lib/markets";
import { buildMockSerp } from "@/lib/ranks/mock-serp";

describe("content SERP", () => {
  it("pins the apple pie top 10, four PAA questions, and a 0.002 mock cost", () => {
    expect(CACHE_TTL_MS["serp.content_top10"]).toBe(7 * DAY_MS);
    expect(endpointLabel("serp.content_top10")).toBe("Content SERP");
    expect(estimateContentSerp()).toBe(0.002);
    expect(estimateSerp(1)).toBe(0.0006);

    const task = contentSerpTask({ keyword: "  Apple   Pie ", market: DEFAULT_MARKET });
    expect(task).toEqual({ keyword: "apple pie", location_code: 2840, language_code: "en", device: "desktop", depth: 10 });
    const normalized = normalizeContentSerp(buildMockContentSerp(task));
    expect(normalized.costUsd).toBe(0.002);
    expect(normalized.rows.map((row) => row.rank)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(normalized.rows.map((row) => row.url)).toEqual([
      "https://content.example/apple-pie-recipe",
      "https://content.example/best-apple-pie",
      "https://content.example/apple-pie-filling",
      "https://content.example/dutch-apple-pie",
      "https://content.example/apple-pie-spice",
      "https://content.example/how-to-make-apple-pie",
      "https://content.example/apple-pie-crust",
      "https://content.example/easy-apple-pie",
      "https://content.example/apple-pie-bars",
      "https://content.example/apple-pie-vs-pecan-pie",
    ]);
    expect(normalized.rows[0]).toMatchObject({ title: "Apple Pie Recipe", description: "Apple Pie Recipe." });
    expect(normalized.meta.paa).toEqual([
      "How long do you bake apple pie?",
      "What apples are best for apple pie?",
      "How do you keep apple pie from getting soggy?",
      "Can you freeze apple pie?",
    ]);
    expect(normalized.meta.totalCount).toBe(10);
    expect(normalized.meta.itemsCount).toBe(10);
  });

  it("keeps ten content.example URLs for any other keyword and does not return the rank mock", () => {
    const task = contentSerpTask({ keyword: "Pecan Pie", market: DEFAULT_MARKET });
    const raw = buildMockContentSerp(task);
    const normalized = normalizeContentSerp(raw);
    expect(normalized.rows).toHaveLength(10);
    expect(normalized.rows.every((row) => row.url.startsWith("https://content.example/"))).toBe(true);
    expect(normalized.rows[0]?.title).toBe("Pecan Pie Recipe");
    expect(normalized.meta.paa?.[0]).toBe("How long do you bake pecan pie?");
    const rank = buildMockSerp(
      { keyword: "pecan pie", location_code: 2840, language_code: "en", device: "desktop", depth: 100 },
      { domains: [], weekStamp: "2026-W44" },
    );
    expect(raw).not.toEqual(rank);
  });

  it("sends depth 10 for the content SERP and still sends depth 100 for serpOrganic", async () => {
    const bodies: unknown[] = [];
    const fetchImpl = async (_url: string, init?: RequestInit) => {
      bodies.push(JSON.parse(String(init?.body)));
      return new Response(JSON.stringify({ status_code: 20000, cost: 0.002, tasks: [{ status_code: 20000, cost: 0.002, result: [{}] }] }), { status: 200 });
    };
    const client = new DataForSeoClient({ config: { mode: "live" }, login: "login", password: "password", fetchImpl });
    await client.serpContentTop10(contentSerpTask({ keyword: "Apple Pie", market: DEFAULT_MARKET }));
    await client.serpOrganic({ keyword: "apple pie", location_code: 2840, language_code: "en", device: "desktop", depth: 100 });
    expect(bodies[0]).toEqual([{ keyword: "apple pie", location_code: 2840, language_code: "en", device: "desktop", os: "windows", depth: 10 }]);
    expect(bodies[1]).toEqual([{ keyword: "apple pie", location_code: 2840, language_code: "en", device: "desktop", os: "windows", depth: 100 }]);
  });

  it("does not call fetch in mock mode", async () => {
    const client = new DataForSeoClient({
      config: { mode: "mock", reason: "explicit" },
      fetchImpl: async () => {
        throw new Error("mock must not fetch");
      },
    });
    const raw = await client.serpContentTop10(contentSerpTask({ keyword: "apple pie", market: DEFAULT_MARKET }));
    expect(normalizeContentSerp(raw).rows).toHaveLength(10);
  });

  it("normalizes a missing organic list to zero rows and an empty PAA list", () => {
    const normalized = normalizeContentSerp({
      status_code: 20000,
      cost: 0.002,
      tasks: [{ status_code: 20000, cost: 0.002, result: [{ items: [{ type: "people_also_ask", items: [{ title: "  " }, { title: "Real question?" }] }] }] }],
    });
    expect(normalized.rows).toEqual([]);
    expect(normalized.meta.paa).toEqual(["Real question?"]);
    expect(normalized.meta.totalCount).toBe(0);
  });
});
```

Add to the TTL test in `tests/ttl-cost.test.ts`, inside `"matches the spec defaults"`:

```ts
expect(CACHE_TTL_MS["serp.content_top10"]).toBe(7 * DAY_MS);
```

Add to the cost test in the same file, inside `"guards keyword overview higher than list endpoints"`:

```ts
expect(estimateContentSerp()).toBe(0.002);
```

Import `estimateContentSerp` next to the other estimate imports.

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run tests/content-brief.test.ts tests/ttl-cost.test.ts`

Expected: FAIL. `@/lib/content/serp-mock` cannot be resolved, and `CACHE_TTL_MS["serp.content_top10"]` is missing.

- [ ] **Step 3: Split the Labs id and add the endpoint**

In `src/lib/cache/ttl.ts`, replace the `ENDPOINTS` array and the `EndpointId` line with:

```ts
export const LABS_ENDPOINTS = [
  "labs.keyword_overview",
  "labs.keyword_ideas",
  "labs.ranked_keywords",
  "labs.domain_intersection",
  "labs.bulk_traffic_estimation",
  "labs.domain_rank_overview",
  "labs.historical_rank_overview",
  "labs.relevant_pages",
] as const;

export type LabsEndpointId = (typeof LABS_ENDPOINTS)[number];

export const ENDPOINTS = [...LABS_ENDPOINTS, "serp.content_top10"] as const;

export type EndpointId = (typeof ENDPOINTS)[number];
```

Add the TTL entry:

```ts
"serp.content_top10": 7 * DAY_MS,
```

Add the label arm before `serp.google_organic`:

```ts
case "serp.content_top10":
  return "Content SERP";
```

In `src/lib/cost/estimates.ts`, add this after `estimateSerp`. Do not change `estimateSerp` or `SERP_USD`.

```ts
/** One live-advanced SERP. A guard, not an invoice. Higher than estimateSerp. */
export function estimateContentSerp(): number {
  return 0.002;
}
```

In `src/lib/dataforseo/types.ts`, add:

```ts
export type ContentOrganicRow = {
  rank: number;
  url: string;
  title: string | null;
  description: string | null;
};
```

Add `paa?: string[]` to `ResultMeta`.

In `src/lib/dataforseo/mock.ts`, change the import and the function parameter from `EndpointId` to `LabsEndpointId`. Do not add a switch case.

In `src/lib/dataforseo/normalize.ts`, change `normalizeEndpoint` so its `endpoint` parameter is `LabsEndpointId`. Do not add a content arm to that switch.

In `src/lib/dataforseo/client.ts`:

- Import `LabsEndpointId` instead of `EndpointId` for `PATHS` and `post`.
- Change `PATHS` to `Record<LabsEndpointId, string>`.
- Change `post(endpoint: LabsEndpointId, ...)`.
- Import `buildMockContentSerp` from `@/lib/content/serp-mock` and `ContentSerpTask` from `@/lib/dataforseo/tasks`.
- Add this method after `serpOrganic`. Do not change `serpOrganic` or `postJson`'s default argument.

```ts
/**
 * Desktop organic SERP, depth 10, for a content brief.
 * Mock does not use the network. Live timeout is 20 seconds for this method only.
 */
async serpContentTop10(task: ContentSerpTask): Promise<unknown> {
  if (this.options.config.mode === "misconfigured") {
    throw new VendorError(this.options.config.message);
  }
  if (this.options.config.mode === "mock") {
    return buildMockContentSerp(task);
  }
  return this.postJson(
    SERP_ORGANIC_URL,
    [
      {
        keyword: task.keyword,
        location_code: task.location_code,
        language_code: task.language_code,
        device: "desktop",
        os: "windows",
        depth: 10,
      },
    ],
    20_000,
  );
}
```

In `src/lib/research/service.ts`, import `LabsEndpointId` and use it as the `endpoint` parameter of `fetchResearchPayload` and `vendorCall`.

In `src/lib/research/domain.ts`, import `LabsEndpointId` and use it as the `endpoint` parameter of `callFor`. The four call sites already pass Labs ids.

- [ ] **Step 4: Add the task, the fixture, and the normalizer**

Append to `src/lib/dataforseo/tasks.ts`:

```ts
export type ContentSerpTask = {
  keyword: string;
  location_code: number;
  language_code: string;
  device: "desktop";
  depth: 10;
};

export function contentSerpTask(input: { keyword: string; market: Market }): ContentSerpTask {
  return {
    keyword: input.keyword.trim().replace(/\s+/g, " ").toLowerCase(),
    location_code: input.market.locationCode,
    language_code: input.market.languageCode,
    device: "desktop",
    depth: 10,
  };
}
```

Use `collapseKeyword` from `@/lib/content/text` if you import it. The inline trim-and-collapse above must match `collapseKeyword` plus `toLowerCase()`. The brief row stores the collapsed keyword before lowercasing. The task stores the lowercased form. Two casings share one cache row.

Create `src/lib/content/fixtures.ts`:

```ts
export type ApplePage = {
  path: string;
  title: string;
  h2a: string;
  h2b: string;
  body: string;
};

export const APPLE_PIE_PAA = [
  "How long do you bake apple pie?",
  "What apples are best for apple pie?",
  "How do you keep apple pie from getting soggy?",
  "Can you freeze apple pie?",
];

export const APPLE_PIE_PAGES: ApplePage[] = [
  ["apple-pie-recipe", "Apple Pie Recipe", "Pie crust", "Apple filling", "Warm apples bake in a flaky crust until the filling sets and the top turns gold. Bakers rest the dough so the crust stays tender and the slices hold. A pinch of spice keeps the fruit bright without turning the pie too sweet."],
  ["best-apple-pie", "Best Apple Pie", "Pie crust", "Baking time", "The best apple pie uses firm apples and a hot oven. Bake until the crust is deep gold and the filling bubbles at the edge. Cool the pie before you slice so the juices thicken."],
  ["apple-pie-filling", "Apple Pie Filling", "Apple filling", "Pie spice", "Cook the apple filling on the stove before it goes into the crust. Sugar and spice coat the fruit. The filling should be thick enough to sit on a spoon."],
  ["dutch-apple-pie", "Dutch Apple Pie", "Pie crust", "Crumb topping", "Dutch apple pie swaps a full top crust for a crumb topping. Butter and sugar bake into a crisp layer. The apples underneath stay soft and the base crust holds the juice."],
  ["apple-pie-spice", "Apple Pie Spice", "Pie spice", "Apple filling", "Apple pie spice is a blend of cinnamon nutmeg and allspice. Use a light hand so the apples still taste like apples. Stir the spice into the filling and not into the crust."],
  ["how-to-make-apple-pie", "How to Make Apple Pie", "Pie crust", "Baking time", "Make the crust first and chill it. Toss the apples with sugar and spice. Bake the pie on a lower rack until the filling is bubbling and the crust is firm."],
  ["apple-pie-crust", "Apple Pie Crust", "Pie crust", "Butter crust", "A butter crust needs cold fat and a quick mix. Add water a spoon at a time until the dough just holds. Roll it out and keep the edge even so the pie bakes flat."],
  ["easy-apple-pie", "Easy Apple Pie", "Apple filling", "Baking time", "An easy apple pie starts with a ready crust and sliced apples. Mix the filling in one bowl. Bake until the top is gold and a knife slides into the fruit."],
  ["apple-pie-bars", "Apple Pie Bars", "Pie crust", "Shortbread base", "Apple pie bars use a shortbread base instead of a round pan. Press the crust into the tin. Spread the apples on top and bake until the edges are crisp."],
  ["apple-pie-vs-pecan-pie", "Apple Pie vs Pecan Pie", "Apple filling", "Pecan pie", "Apple pie and pecan pie bake in the same dish but the filling is not the same. Apples need spice and a thick juice. Pecans need a sweet custard that sets as it cools."],
].map(([path, title, h2a, h2b, body]) => ({ path, title, h2a, h2b, body }));

export function swapApplePie(text: string, keyword: string): string {
  const phrase = keyword.trim().replace(/\s+/g, " ");
  if (phrase.toLowerCase() === "apple pie") return text;
  return text.replace(/apple pie/gi, phrase);
}
```

Create `src/lib/content/serp-mock.ts`:

```ts
import { APPLE_PIE_PAGES, APPLE_PIE_PAA, swapApplePie } from "@/lib/content/fixtures";
import type { ContentSerpTask } from "@/lib/dataforseo/tasks";

export function buildMockContentSerp(task: ContentSerpTask): unknown {
  const keyword = task.keyword;
  const organic = APPLE_PIE_PAGES.map((page, index) => {
    const title = swapApplePie(page.title, keyword);
    return {
      type: "organic",
      rank_group: index + 1,
      url: `https://content.example/${page.path}`,
      title,
      description: `${title}.`,
      domain: "content.example",
    };
  });
  const paa = {
    type: "people_also_ask",
    items: APPLE_PIE_PAA.map((title) => ({
      type: "people_also_ask_element",
      title: swapApplePie(title, keyword),
    })),
  };
  return {
    version: "mock",
    status_code: 20000,
    status_message: "Ok.",
    time: "0.01 sec.",
    cost: 0.002,
    tasks_count: 1,
    tasks_error: 0,
    tasks: [
      {
        id: "mock-content-serp",
        status_code: 20000,
        status_message: "Ok.",
        time: "0.01 sec.",
        cost: 0.002,
        result_count: 1,
        path: ["v3", "serp", "google", "organic", "live", "advanced"],
        data: task,
        result: [{ items: [paa, ...organic] }],
      },
    ],
  };
}
```

Add `normalizeContentSerp` to `src/lib/dataforseo/normalize.ts`. Import `ContentOrganicRow`. A missing organic list is zero rows and `paa: []`. It does not throw. Other item types are ignored. Keep `type === "organic"`, a numeric `rank_group` from 1 to 10, and a non-empty `url`. Sort by `rank` ascending, then `url` ascending. Keep 10. `meta.totalCount` and `meta.itemsCount` are that kept length. `meta.paa` is at most 8 trimmed titles, in order, from every `people_also_ask` item's nested `items[].title`.

```ts
export function normalizeContentSerp(raw: unknown): Normalized<ContentOrganicRow> & { costUsd: number } {
  const { costUsd, result } = readEnvelope(raw);
  const items = Array.isArray(result.items) ? result.items : [];
  const paa: string[] = [];
  const rows: ContentOrganicRow[] = [];
  for (const item of items) {
    if (!isRecord(item)) continue;
    if (item.type === "people_also_ask" && Array.isArray(item.items)) {
      for (const question of item.items) {
        if (!isRecord(question)) continue;
        const title = typeof question.title === "string" ? question.title.trim() : "";
        if (title && paa.length < 8) paa.push(title);
      }
      continue;
    }
    if (item.type !== "organic") continue;
    const rank = num(item.rank_group);
    const url = str(item.url);
    if (rank === null || rank < 1 || rank > 10 || !url) continue;
    rows.push({
      rank,
      url,
      title: typeof item.title === "string" && item.title.trim() ? item.title : null,
      description: typeof item.description === "string" && item.description.trim() ? item.description : null,
    });
  }
  rows.sort((a, b) => a.rank - b.rank || a.url.localeCompare(b.url));
  const kept = rows.slice(0, 10);
  return { costUsd, rows: kept, meta: { totalCount: kept.length, itemsCount: kept.length, paa } };
}
```

`str()` already drops empty strings. Titles may be stored as the raw vendor string when non-empty. The test expects `"Apple Pie Recipe"` with no extra trim requirement beyond a non-empty string. Use the raw title when it is a non-empty string, including one that is only spaces? The PAA path trims. Organic titles in the fixture have no surrounding space. Keep organic title as the raw string when `typeof title === "string" && title.trim().length > 0`, and store `title.trim()`.

- [ ] **Step 5: Run the tests to verify they pass**

Run: `npx vitest run tests/content-brief.test.ts tests/ttl-cost.test.ts tests/dataforseo.test.ts`

Expected: PASS. `npx tsc --noEmit` is not required in this step. If the Labs switch in `buildMockPayload` or `normalizeEndpoint` reports a missing case, the parameter type is still `EndpointId`. Narrow it to `LabsEndpointId`.

- [ ] **Step 6: Commit**

```bash
git add src/lib/cache/ttl.ts src/lib/cost/estimates.ts src/lib/dataforseo/types.ts src/lib/dataforseo/tasks.ts src/lib/dataforseo/normalize.ts src/lib/dataforseo/client.ts src/lib/dataforseo/mock.ts src/lib/research/service.ts src/lib/research/domain.ts src/lib/content/fixtures.ts src/lib/content/serp-mock.ts tests/content-brief.test.ts tests/ttl-cost.test.ts
git commit -m "feat: cache a depth-10 content SERP fixture"
```

The organic title stored by `normalizeContentSerp` is `item.title.trim()` when the trimmed string is non-empty, otherwise null. The code block above is the one to paste. Change the `title:` line in that block to:

```ts
title: typeof item.title === "string" && item.title.trim() ? item.title.trim() : null,
description: typeof item.description === "string" && item.description.trim() ? item.description.trim() : null,
```

In `src/lib/content/fixtures.ts`, type the source rows so the map is not `string | undefined`:

```ts
const APPLE_PIE_ROWS: Array<[path: string, title: string, h2a: string, h2b: string, body: string]> = [
  ["apple-pie-recipe", "Apple Pie Recipe", "Pie crust", "Apple filling", "Warm apples bake in a flaky crust until the filling sets and the top turns gold. Bakers rest the dough so the crust stays tender and the slices hold. A pinch of spice keeps the fruit bright without turning the pie too sweet."],
  ["best-apple-pie", "Best Apple Pie", "Pie crust", "Baking time", "The best apple pie uses firm apples and a hot oven. Bake until the crust is deep gold and the filling bubbles at the edge. Cool the pie before you slice so the juices thicken."],
  ["apple-pie-filling", "Apple Pie Filling", "Apple filling", "Pie spice", "Cook the apple filling on the stove before it goes into the crust. Sugar and spice coat the fruit. The filling should be thick enough to sit on a spoon."],
  ["dutch-apple-pie", "Dutch Apple Pie", "Pie crust", "Crumb topping", "Dutch apple pie swaps a full top crust for a crumb topping. Butter and sugar bake into a crisp layer. The apples underneath stay soft and the base crust holds the juice."],
  ["apple-pie-spice", "Apple Pie Spice", "Pie spice", "Apple filling", "Apple pie spice is a blend of cinnamon nutmeg and allspice. Use a light hand so the apples still taste like apples. Stir the spice into the filling and not into the crust."],
  ["how-to-make-apple-pie", "How to Make Apple Pie", "Pie crust", "Baking time", "Make the crust first and chill it. Toss the apples with sugar and spice. Bake the pie on a lower rack until the filling is bubbling and the crust is firm."],
  ["apple-pie-crust", "Apple Pie Crust", "Pie crust", "Butter crust", "A butter crust needs cold fat and a quick mix. Add water a spoon at a time until the dough just holds. Roll it out and keep the edge even so the pie bakes flat."],
  ["easy-apple-pie", "Easy Apple Pie", "Apple filling", "Baking time", "An easy apple pie starts with a ready crust and sliced apples. Mix the filling in one bowl. Bake until the top is gold and a knife slides into the fruit."],
  ["apple-pie-bars", "Apple Pie Bars", "Pie crust", "Shortbread base", "Apple pie bars use a shortbread base instead of a round pan. Press the crust into the tin. Spread the apples on top and bake until the edges are crisp."],
  ["apple-pie-vs-pecan-pie", "Apple Pie vs Pecan Pie", "Apple filling", "Pecan pie", "Apple pie and pecan pie bake in the same dish but the filling is not the same. Apples need spice and a thick juice. Pecans need a sweet custard that sets as it cools."],
];

export const APPLE_PIE_PAGES: ApplePage[] = APPLE_PIE_ROWS.map(([path, title, h2a, h2b, body]) => ({ path, title, h2a, h2b, body }));
```

Replace the untyped `.map(([path, title, ...]) => ...)` array in the earlier snippet with this. The titles, H2s, and bodies stay the strings in this block.

---

### Task 3: Rival HTML fetcher

**Files:**
- Create: `src/lib/content/fetch-rivals.ts`
- Test: `tests/content-brief.test.ts`

**Interfaces:**
- Consumes: `APPLE_PIE_PAGES`, `swapApplePie` from Task 2. `cheerio` (already a dependency). `resolveDataForSeoConfig`.
- Produces:
  - `FetchedRival = { url: string; fetchStatus: "ok" | "failed"; title: string | null; h2: string[]; h3: string[]; visibleText: string }`
  - `fetchRivalPages(urls: string[], options?: { mode?: "mock" | "live"; keyword?: string; fetchImpl?: FetchLike; lookupImpl?: DnsLookup }): Promise<FetchedRival[]>`
  - `DnsLookup = (hostname: string) => Promise<Array<{ address: string }>>`
  - One result per input URL, in order. The function does not throw.
  - Mock mode never calls `fetch`. A URL whose pathname is one of the ten fixture paths returns that fixture. Any other URL is `failed` with `title: null`, `h2: []`, `h3: []`, `visibleText: ""`.
  - `keyword` defaults to `"apple pie"`. Any other keyword runs `swapApplePie` on the fixture title, both H2s, and the body.
  - Live mode: `http:` or `https:` only. Reject `localhost`, a host that ends with `.localhost` or `.local`, and an IP literal in `0.0.0.0/8`, `10.0.0.0/8`, `127.0.0.0/8`, `169.254.0.0/16`, `172.16.0.0/12`, `192.168.0.0/16`, `100.64.0.0/10`, `::1`, `fc00::/7`, or `fe80::/10`. Also reject an IPv4-mapped IPv6 address whose embedded IPv4 is in those IPv4 ranges. Resolve the hostname with DNS and reject the URL when any address falls in those ranges. Timeout 8 seconds for the whole redirect chain. At most 3 redirects. At most 4 fetches in flight. Read at most 500_000 bytes. User-Agent `BakeMorePies-ContentBrief/1.0`. Status 200 and a content-type that is missing, contains `text/html`, or contains `application/xhtml+xml`: parse. Everything else: `failed`. Do not execute JavaScript.
  - Parse with `cheerio`. Remove `script`, `style`, `noscript`, `svg`, `nav`, `footer`, and `form` before reading text. `h2` and `h3` are trimmed text, document order, max 40 each. Visible text is the text of `h1`, `h2`, `h3`, `p`, and `li`, in document order, joined with a newline. Do not add the `<title>` string to visible text. `FetchedRival.title` is the trimmed `<title>`, then the first trimmed `h1`, then null.

- [ ] **Step 1: Write the failing test**

Append to `tests/content-brief.test.ts`:

`countWords` and `fleschReadingEase` are already imported from Task 1. Append these imports and the tests:

```ts
import { readFileSync } from "node:fs";
import { fetchRivalPages } from "@/lib/content/fetch-rivals";

const APPLE_URLS = [
  "https://content.example/apple-pie-recipe",
  "https://content.example/best-apple-pie",
  "https://content.example/apple-pie-filling",
  "https://content.example/dutch-apple-pie",
  "https://content.example/apple-pie-spice",
  "https://content.example/how-to-make-apple-pie",
  "https://content.example/apple-pie-crust",
  "https://content.example/easy-apple-pie",
  "https://content.example/apple-pie-bars",
  "https://content.example/apple-pie-vs-pecan-pie",
];

describe("rival HTML", () => {
  it("pins apple pie word counts and Flesch from the fixture pages", async () => {
    let fetched = false;
    const pages = await fetchRivalPages(APPLE_URLS, {
      mode: "mock",
      keyword: "apple pie",
      fetchImpl: async () => {
        fetched = true;
        throw new Error("mock must not fetch");
      },
    });
    expect(fetched).toBe(false);
    expect(pages.map((page) => page.fetchStatus)).toEqual(Array(10).fill("ok"));
    expect(pages.map((page) => countWords(page.visibleText).length)).toEqual([50, 42, 37, 39, 40, 40, 42, 38, 37, 43]);
    expect(pages.map((page) => fleschReadingEase(page.visibleText))).toEqual([87, 88, 91, 92, 88, 94, 96, 85, 94, 92]);
    expect(pages[0]?.h2).toEqual(["Pie crust", "Apple filling"]);
    expect(pages[0]?.h3).toEqual([]);
    expect(pages[0]?.title).toBe("Apple Pie Recipe");
    const missed = await fetchRivalPages(["https://content.example/other"], { mode: "mock" });
    expect(missed[0]).toEqual({ url: "https://content.example/other", fetchStatus: "failed", title: null, h2: [], h3: [], visibleText: "" });
  });

  it("does not import the audit crawler", () => {
    const source = readFileSync("src/lib/content/fetch-rivals.ts", "utf8");
    expect(source.includes("src/lib/audits")).toBe(false);
    expect(source.includes("AUDIT_USER_AGENT")).toBe(false);
    expect(source.includes("playwright")).toBe(false);
    expect(source.includes("AUDIT_MODE")).toBe(false);
  });

  it("rejects private hosts and a DNS answer in a private range", async () => {
    const fetchImpl = async () => {
      throw new Error("blocked URL must not fetch");
    };
    const lookupImpl = async () => [{ address: "127.0.0.1" }];
    const urls = ["http://127.0.0.1/pie", "http://10.1.2.3/pie", "http://pie.local/x", "ftp://content.example/apple-pie-recipe", "https://content.example/apple-pie-recipe"];
    const pages = await fetchRivalPages(urls, { mode: "live", fetchImpl, lookupImpl });
    expect(pages.every((page) => page.fetchStatus === "failed")).toBe(true);
  });

  it("parses a public HTML response, caps the body, and keeps at most four fetches in flight", async () => {
    const html = `<!DOCTYPE html><html><head><title>Public Title</title></head><body><script>secret()</script><h1>Public H1</h1><h2>First</h2><p>Visible sentence.</p><nav>Skip</nav><p>${"Z".repeat(600_000)}VISIBLE_TAIL</p></body></html>`;
    let active = 0;
    let maxActive = 0;
    const signals: AbortSignal[] = [];
    const fetchImpl = async (_url: string, init?: RequestInit) => {
      active += 1;
      maxActive = Math.max(maxActive, active);
      signals.push(init?.signal as AbortSignal);
      await new Promise((resolve) => setTimeout(resolve, 15));
      active -= 1;
      const headers = new Headers(init?.headers);
      expect(headers.get("user-agent")).toBe("BakeMorePies-ContentBrief/1.0");
      return new Response(html + "Z".repeat(500_000), { status: 200, headers: { "content-type": "text/html; charset=utf-8" } });
    };
    const pages = await fetchRivalPages(
      Array.from({ length: 6 }, (_unused, index) => `https://public.example/page-${index}`),
      { mode: "live", fetchImpl, lookupImpl: async () => [{ address: "93.184.216.34" }] },
    );
    expect(maxActive).toBeLessThanOrEqual(4);
    expect(pages).toHaveLength(6);
    expect(pages[0]).toMatchObject({ fetchStatus: "ok", title: "Public Title", h2: ["First"] });
    expect(pages[0]?.visibleText.startsWith("Public H1\nFirst\nVisible sentence.")).toBe(true);
    expect(pages[0]?.visibleText.includes("secret")).toBe(false);
    expect(pages[0]?.visibleText.includes("Skip")).toBe(false);
    expect(pages[0]?.visibleText.includes("VISIBLE_TAIL")).toBe(false);
    expect(signals.length).toBe(6);
  });

  it("stops after three redirects and does not follow a private Location", async () => {
    const fetchImpl = async (url: string) => {
      if (url === "https://public.example/start") {
        return new Response(null, { status: 302, headers: { location: "https://public.example/next" } });
      }
      if (url === "https://public.example/next") {
        return new Response("<html><head><title>Landed</title></head><body><h1>Landed</h1><p>Ok.</p></body></html>", {
          status: 200,
          headers: { "content-type": "text/html" },
        });
      }
      if (url === "https://public.example/loop") {
        return new Response(null, { status: 302, headers: { location: "https://public.example/loop" } });
      }
      return new Response("no", { status: 200, headers: { "content-type": "text/plain" } });
    };
    const lookupImpl = async () => [{ address: "93.184.216.34" }];
    const [ok, plain, loop, sneaky] = await fetchRivalPages(
      ["https://public.example/start", "https://public.example/file.txt", "https://public.example/loop", "https://public.example/bad"],
      {
        mode: "live",
        lookupImpl,
        fetchImpl: async (url: string, init?: RequestInit) => {
          if (url === "https://public.example/bad") {
            return new Response(null, { status: 302, headers: { location: "http://127.0.0.1/secret" } });
          }
          return fetchImpl(url, init);
        },
      },
    );
    expect(ok).toMatchObject({ fetchStatus: "ok", title: "Landed" });
    expect(plain?.fetchStatus).toBe("failed");
    expect(loop?.fetchStatus).toBe("failed");
    expect(sneaky?.fetchStatus).toBe("failed");
  });
});
```

The word-count order is the fixture table order, which is not the same as the spec's Flesch table order. The spec's Flesch table lists Easy Apple Pie before Apple Pie Crust. This test follows the rank order in the SERP table: recipe, best, filling, dutch, spice, how-to, crust, easy, bars, versus. Those Flesch numbers are 87, 88, 91, 92, 88, 94, 96, 85, 94, 92.

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run tests/content-brief.test.ts -t "rival HTML"`

Expected: FAIL. `@/lib/content/fetch-rivals` cannot be resolved.

- [ ] **Step 3: Write the fetcher**

Create `src/lib/content/fetch-rivals.ts`:

```ts
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import * as cheerio from "cheerio";
import { APPLE_PIE_PAGES, swapApplePie } from "@/lib/content/fixtures";
import { resolveDataForSeoConfig } from "@/lib/dataforseo/config";

export type FetchedRival = {
  url: string;
  fetchStatus: "ok" | "failed";
  title: string | null;
  h2: string[];
  h3: string[];
  visibleText: string;
};

export type DnsLookup = (hostname: string) => Promise<Array<{ address: string }>>;

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

const USER_AGENT = "BakeMorePies-ContentBrief/1.0";
const FETCH_TIMEOUT_MS = 8_000;
const MAX_REDIRECTS = 3;
const MAX_IN_FLIGHT = 4;
const MAX_BYTES = 500_000;

function failed(url: string): FetchedRival {
  return { url, fetchStatus: "failed", title: null, h2: [], h3: [], visibleText: "" };
}

function fixtureFor(url: string, keyword: string): FetchedRival | null {
  let pathname = "";
  try {
    pathname = new URL(url).pathname.replace(/\/+$/, "");
  } catch {
    return null;
  }
  const page = APPLE_PIE_PAGES.find((item) => pathname === `/${item.path}`);
  if (!page) return null;
  const title = swapApplePie(page.title, keyword);
  const h2a = swapApplePie(page.h2a, keyword);
  const h2b = swapApplePie(page.h2b, keyword);
  const body = swapApplePie(page.body, keyword);
  const html = `<!DOCTYPE html><html><head><title>${title}</title></head><body><h1>${title}</h1><h2>${h2a}</h2><h2>${h2b}</h2><p>${body}</p></body></html>`;
  return parseHtml(url, html);
}

export function parseHtml(url: string, html: string): FetchedRival {
  const $ = cheerio.load(html);
  $("script, style, noscript, svg, nav, footer, form").remove();
  const textOf = (element: unknown) => $(element as never).text().replace(/\s+/g, " ").trim();
  const h2 = $("h2").toArray().map(textOf).filter(Boolean).slice(0, 40);
  const h3 = $("h3").toArray().map(textOf).filter(Boolean).slice(0, 40);
  const titleTag = $("title").first().text().replace(/\s+/g, " ").trim();
  const h1 = $("h1").first().text().replace(/\s+/g, " ").trim();
  const visible = $("h1, h2, h3, p, li")
    .toArray()
    .filter((element) => {
      const parent = $(element).parent();
      const name = parent.prop("tagName");
      return name !== "H1" && name !== "H2" && name !== "H3" && name !== "P" && name !== "LI";
    })
    .map(textOf)
    .filter(Boolean);
  return {
    url,
    fetchStatus: "ok",
    title: titleTag || h1 || null,
    h2,
    h3,
    visibleText: visible.join("\n"),
  };
}

function ipv4ToInt(address: string): number | null {
  const parts = address.split(".");
  if (parts.length !== 4) return null;
  const nums = parts.map((part) => (/^\d+$/.test(part) ? Number(part) : Number.NaN));
  if (nums.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return null;
  return (((nums[0]! << 24) | (nums[1]! << 16) | (nums[2]! << 8) | nums[3]!) >>> 0);
}

function inCidr(ip: number, base: string, bits: number): boolean {
  const baseInt = ipv4ToInt(base);
  if (baseInt === null) return false;
  const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
  return (ip & mask) === (baseInt & mask);
}

function blockedV4(address: string): boolean {
  const ip = ipv4ToInt(address);
  if (ip === null) return false;
  return (
    inCidr(ip, "0.0.0.0", 8) ||
    inCidr(ip, "10.0.0.0", 8) ||
    inCidr(ip, "127.0.0.0", 8) ||
    inCidr(ip, "169.254.0.0", 16) ||
    inCidr(ip, "172.16.0.0", 12) ||
    inCidr(ip, "192.168.0.0", 16) ||
    inCidr(ip, "100.64.0.0", 10)
  );
}

function expandV6(address: string): number[] | null {
  const lower = address.toLowerCase();
  const halves = lower.split("::");
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(":") : [];
  const tail = halves.length === 1 ? [] : halves[1] ? halves[1].split(":") : [];
  if (halves.length === 1 && head.length !== 8) return null;
  const missing = 8 - head.length - tail.length;
  if (missing < 0) return null;
  const parts = halves.length === 1 ? head : [...head, ...Array(missing).fill("0"), ...tail];
  if (parts.length !== 8) return null;
  const nums = parts.map((part) => (part === "" ? Number.NaN : Number.parseInt(part, 16)));
  if (nums.some((part) => !Number.isInteger(part) || part < 0 || part > 0xffff)) return null;
  return nums;
}

export function isBlockedAddress(address: string): boolean {
  const mapped = address.toLowerCase().match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped) return blockedV4(mapped[1]!);
  if (isIP(address) === 4) return blockedV4(address);
  if (isIP(address) !== 6) return false;
  const parts = expandV6(address);
  if (!parts) return true;
  if (parts.slice(0, 7).every((part) => part === 0) && parts[7] === 1) return true;
  const first = parts[0]!;
  if ((first & 0xfe00) === 0xfc00) return true;
  if ((first & 0xffc0) === 0xfe80) return true;
  return false;
}

function blockedHostname(hostname: string): boolean {
  const host = hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local")) return true;
  if (isIP(host)) return isBlockedAddress(host);
  return false;
}

async function hostResolvesBlocked(hostname: string, lookupImpl: DnsLookup): Promise<boolean> {
  const host = hostname.replace(/^\[|\]$/g, "");
  if (isIP(host)) return isBlockedAddress(host);
  let answers: Array<{ address: string }> = [];
  try {
    answers = await lookupImpl(host);
  } catch {
    return true;
  }
  if (answers.length === 0) return true;
  return answers.some((answer) => isBlockedAddress(answer.address));
}

async function readCap(response: Response): Promise<string> {
  const reader = response.body?.getReader();
  if (!reader) return "";
  const chunks: Uint8Array[] = [];
  let received = 0;
  while (received < MAX_BYTES) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;
    const room = MAX_BYTES - received;
    const slice = value.byteLength > room ? value.subarray(0, room) : value;
    chunks.push(slice);
    received += slice.byteLength;
    if (value.byteLength > room) {
      await reader.cancel().catch(() => undefined);
      break;
    }
  }
  const bytes = new Uint8Array(received);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder("utf-8", { fatal: false }).decode(bytes);
}

async function fetchOne(url: string, fetchImpl: FetchLike, lookupImpl: DnsLookup, signal: AbortSignal): Promise<FetchedRival> {
  let current = url;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    let parsed: URL;
    try {
      parsed = new URL(current);
    } catch {
      return failed(url);
    }
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return failed(url);
    if (blockedHostname(parsed.hostname)) return failed(url);
    if (await hostResolvesBlocked(parsed.hostname, lookupImpl)) return failed(url);
    let response: Response;
    try {
      response = await fetchImpl(current, {
        method: "GET",
        redirect: "manual",
        headers: { "User-Agent": USER_AGENT, Accept: "text/html,application/xhtml+xml" },
        signal,
      });
    } catch {
      return failed(url);
    }
    if (response.status >= 300 && response.status < 400) {
      if (hop === MAX_REDIRECTS) return failed(url);
      const location = response.headers.get("location");
      if (!location) return failed(url);
      try {
        current = new URL(location, current).toString();
      } catch {
        return failed(url);
      }
      continue;
    }
    if (response.status !== 200) return failed(url);
    const contentType = response.headers.get("content-type");
    const parseable = !contentType || contentType.includes("text/html") || contentType.includes("application/xhtml+xml");
    if (!parseable) return failed(url);
    const html = await readCap(response);
    return parseHtml(url, html);
  }
  return failed(url);
}

async function mapPool<T, R>(items: T[], limit: number, worker: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  async function run() {
    while (next < items.length) {
      const index = next;
      next += 1;
      const item = items[index];
      if (item === undefined) return;
      results[index] = await worker(item);
    }
  }
  const workers = Array.from({ length: Math.min(limit, items.length) }, () => run());
  await Promise.all(workers);
  return results;
}

export async function fetchRivalPages(
  urls: string[],
  options?: { mode?: "mock" | "live"; keyword?: string; fetchImpl?: FetchLike; lookupImpl?: DnsLookup },
): Promise<FetchedRival[]> {
  const mode = options?.mode ?? (resolveDataForSeoConfig(process.env).mode === "live" ? "live" : "mock");
  const keyword = options?.keyword ?? "apple pie";
  if (mode !== "live") {
    return urls.map((url) => fixtureFor(url, keyword) ?? failed(url));
  }
  const fetchImpl = options?.fetchImpl ?? fetch;
  const lookupImpl = options?.lookupImpl ?? ((hostname: string) => lookup(hostname, { all: true, verbatim: true }));
  const signal = AbortSignal.timeout(FETCH_TIMEOUT_MS);
  return mapPool(urls, MAX_IN_FLIGHT, (url) => fetchOne(url, fetchImpl, lookupImpl, signal));
}
```

`parseHtml` is exported so the fixture path and the live path share one extractor. The test file does not need to import it.

Do not import `src/lib/audits/`, `playwright`, `AUDIT_USER_AGENT`, or `AUDIT_MODE`.

- [ ] **Step 4: Run the test to verify it passes**

Run: `npx vitest run tests/content-brief.test.ts -t "rival HTML"`

Expected: PASS. 5 tests. If cheerio's `parent().prop("tagName")` is undefined, compare `parent()[0]?.tagName` or `parent.get(0)?.name` instead, case-insensitive, against `h1`, `h2`, `h3`, `p`, and `li`. The visible-text assertion is `Public H1\nFirst\nVisible sentence.`

- [ ] **Step 5: Commit**

```bash
git add src/lib/content/fetch-rivals.ts tests/content-brief.test.ts
git commit -m "feat: fetch rival HTML outside the audit crawler"
```

The public HTML test already places `VISIBLE_TAIL` after 600,000 `Z` characters inside a paragraph. The capped read must drop that tail. A truncated run of `Z` may remain in `visibleText`.

---

### Task 4: Related terms, targets, and the skeleton

**Files:**
- Create: `src/lib/content/types.ts`
- Create: `src/lib/content/skeleton.ts`
- Test: `tests/content-brief.test.ts`

**Interfaces:**
- Consumes: `countWords`, `fleschReadingEase`, `fetchRivalPages`, `APPLE_PIE_PAGES`, `APPLE_PIE_PAA`.
- Produces:
  - `ContentOutlineItem = { h2: string; h3s: string[] }`
  - `ContentFaqItem = { question: string; answerAngle: string | null }`
  - `SkeletonBrief` with `relatedKeywords: string[]`, `wordCountTarget: number`, `fleschTarget: number`, `outline: ContentOutlineItem[]`, `paa: string[]`, `entities: string[]`, `faq: ContentFaqItem[]`, `titleTip: string`, `metaTip: string`
  - `relatedKeywords(keyword: string, fieldsByPage: string[][]): string[]`
  - `wordCountTarget(counts: number[]): number`
  - `fleschTarget(scores: number[]): number`
  - `buildSkeleton(input: { keyword: string; paa: string[]; pages: Array<{ title: string | null; h2: string[]; h3: string[] }>; wordCounts: number[]; fleschScores: number[] }): SkeletonBrief`
  - `SKELETON_TITLE_TIP` = `Use the target keyword near the start. Aim for 50–60 characters.`
  - `SKELETON_META_TIP` = `Use the target keyword once in the first 120 characters. Aim for 140–160 characters.`
  - `schemaSuggestion(faq: ContentFaqItem[]): "FAQPage" | "none"` — `FAQPage` when `faq.length >= 2`, otherwise `none`.

`fieldsByPage` is one array per fetched page. Each field is a title, an H2, or an H3. Do not join fields before taking bigrams. Do not read the body. `pages` passed to `buildSkeleton` are the rivals with `fetchStatus === "ok"`. `wordCounts` is the word counts of those rivals whose count is at least 1. `fleschScores` is the non-null Flesch values from that same sample. The two samples are independent. Fewer than 3 values uses the default: word count 1200, Flesch 60. The LLM does not change either target.

Stopwords, split on whitespace:

```text
a an the and or but if then else when while of to in on for with from by at as is are was were be been being it this that these those your our their you we they how what why who which into over under about than too very can will just not no yes do does did doing have has had its vs
```

- [ ] **Step 1: Write the failing test**

Append:

```ts
import { APPLE_PIE_PAA } from "@/lib/content/fixtures";
import { buildSkeleton, fleschTarget, schemaSuggestion, wordCountTarget } from "@/lib/content/skeleton";

describe("content skeleton", () => {
  it("pins the apple pie related terms, targets, and H2s", async () => {
    const fetched = await fetchRivalPages(APPLE_URLS, { mode: "mock", keyword: "apple pie" });
    const wordCounts = fetched.map((page) => countWords(page.visibleText).length).filter((count) => count >= 1);
    const fleschScores = fetched.map((page) => fleschReadingEase(page.visibleText)).filter((score): score is number => score !== null);
    const skeleton = buildSkeleton({
      keyword: "apple pie",
      paa: [...APPLE_PIE_PAA],
      pages: fetched.map((page) => ({ title: page.title, h2: page.h2, h3: page.h3 })),
      wordCounts,
      fleschScores,
    });
    expect(skeleton.relatedKeywords).toEqual(["pie crust", "apple filling", "baking time", "pie spice"]);
    expect(skeleton.wordCountTarget).toBe(300);
    expect(skeleton.fleschTarget).toBe(80);
    expect(skeleton.outline.map((item) => item.h2)).toEqual([
      "How long do you bake apple pie",
      "What apples are best for apple pie",
      "How do you keep apple pie from getting soggy",
      "Can you freeze apple pie",
      "Pie crust",
      "Apple filling",
    ]);
    expect(skeleton.outline.every((item) => item.h3s.length === 0)).toBe(true);
    expect(skeleton.entities).toEqual([]);
    expect(skeleton.faq).toEqual(APPLE_PIE_PAA.map((question) => ({ question, answerAngle: null })));
    expect(skeleton.paa).toEqual([...APPLE_PIE_PAA]);
    expect(skeleton.titleTip).toBe("Use the target keyword near the start. Aim for 50–60 characters.");
    expect(skeleton.metaTip).toBe("Use the target keyword once in the first 120 characters. Aim for 140–160 characters.");
    expect(schemaSuggestion(skeleton.faq)).toBe("FAQPage");
  });

  it("uses the defaults below three samples and fills four H2s when the SERP is empty", () => {
    expect(wordCountTarget([37, 50])).toBe(1200);
    expect(fleschTarget([87, 88])).toBe(60);
    const skeleton = buildSkeleton({
      keyword: "pecan pie",
      paa: [],
      pages: [],
      wordCounts: [],
      fleschScores: [],
    });
    expect(skeleton.relatedKeywords).toEqual([]);
    expect(skeleton.wordCountTarget).toBe(1200);
    expect(skeleton.fleschTarget).toBe(60);
    expect(skeleton.outline.map((item) => item.h2)).toEqual([
      "What pecan pie means",
      "How to use pecan pie",
      "Common mistakes",
      "pecan pie FAQ",
    ]);
    expect(skeleton.faq).toEqual([]);
    expect(schemaSuggestion(skeleton.faq)).toBe("none");
  });

  it("keeps a capitalized name that is not the keyword and drops the keyword sequence", () => {
    const skeleton = buildSkeleton({
      keyword: "apple pie",
      paa: [],
      pages: [
        { title: "Best Granny Smith Apples", h2: [], h3: [] },
        { title: "Try Granny Smith Apples", h2: [], h3: [] },
        { title: "Best Apple Pie", h2: [], h3: [] },
        { title: "Easy Apple Pie", h2: [], h3: [] },
      ],
      wordCounts: [100, 100, 100],
      fleschScores: [70, 70, 70],
    });
    expect(skeleton.entities).toEqual(["Granny Smith", "Granny Smith Apples", "Smith Apples"]);
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run tests/content-brief.test.ts -t "content skeleton"`

Expected: FAIL. `@/lib/content/skeleton` cannot be resolved.

- [ ] **Step 3: Write the types and the skeleton**

Create `src/lib/content/types.ts`:

```ts
export type ContentOutlineItem = { h2: string; h3s: string[] };
export type ContentFaqItem = { question: string; answerAngle: string | null };

export type SkeletonBrief = {
  relatedKeywords: string[];
  wordCountTarget: number;
  fleschTarget: number;
  outline: ContentOutlineItem[];
  paa: string[];
  entities: string[];
  faq: ContentFaqItem[];
  titleTip: string;
  metaTip: string;
};
```

Create `src/lib/content/skeleton.ts`:

```ts
import type { ContentFaqItem, ContentOutlineItem, SkeletonBrief } from "@/lib/content/types";

const STOPWORDS = new Set(
  "a an the and or but if then else when while of to in on for with from by at as is are was were be been being it this that these those your our their you we they how what why who which into over under about than too very can will just not no yes do does did doing have has had its vs".split(" "),
);

export const SKELETON_TITLE_TIP = "Use the target keyword near the start. Aim for 50–60 characters.";
export const SKELETON_META_TIP = "Use the target keyword once in the first 120 characters. Aim for 140–160 characters.";

function fieldTokens(field: string): string[] {
  return field
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((token) => token.length >= 3 && !STOPWORDS.has(token));
}

export function relatedKeywords(keyword: string, fieldsByPage: string[][]): string[] {
  const target = keyword.trim().replace(/\s+/g, " ").toLowerCase();
  const targetTokens = new Set(fieldTokens(target));
  const counts = new Map<string, number>();
  for (const fields of fieldsByPage) {
    const pageTerms = new Set<string>();
    for (const field of fields) {
      const tokens = fieldTokens(field);
      const terms = [...tokens];
      for (let index = 0; index < tokens.length - 1; index += 1) {
        const left = tokens[index];
        const right = tokens[index + 1];
        if (left && right) terms.push(`${left} ${right}`);
      }
      for (const term of terms) {
        if (!term.includes(" ") && targetTokens.has(term)) continue;
        if (term === target) continue;
        pageTerms.add(term);
      }
    }
    for (const term of pageTerms) counts.set(term, (counts.get(term) ?? 0) + 1);
  }
  const minimum = fieldsByPage.length >= 2 ? 2 : 1;
  const ranked = [...counts.entries()].filter(([, count]) => count >= minimum);
  const bigrams = ranked.filter(([term]) => term.includes(" "));
  const filtered = ranked.filter(([term, count]) => {
    if (term.includes(" ")) return true;
    return !bigrams.some(([bigram, bigramCount]) => bigramCount >= count && bigram.split(" ").includes(term));
  });
  const chosen = filtered.length === 0 ? ranked : filtered;
  chosen.sort((a, b) => b[1] - a[1] || b[0].length - a[0].length || a[0].localeCompare(b[0]));
  return chosen.slice(0, 12).map(([term]) => term);
}

export function median(values: number[]): number {
  const sorted = [...values].sort((left, right) => left - right);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid] ?? 0;
  return ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2;
}

export function wordCountTarget(counts: number[]): number {
  if (counts.length < 3) return 1200;
  const nearest = Math.round(median(counts) / 50) * 50;
  return Math.min(2500, Math.max(300, nearest));
}

export function fleschTarget(scores: number[]): number {
  if (scores.length < 3) return 60;
  return Math.min(80, Math.max(30, Math.round(median(scores))));
}

function h2Frequency(pages: Array<{ h2: string[] }>): string[] {
  const counts = new Map<string, { text: string; count: number }>();
  for (const page of pages) {
    for (const heading of page.h2) {
      const text = heading.trim();
      if (!text) continue;
      const key = text.toLowerCase();
      const current = counts.get(key);
      if (current) current.count += 1;
      else counts.set(key, { text, count: 1 });
    }
  }
  return [...counts.values()]
    .sort((left, right) => right.count - left.count || left.text.localeCompare(right.text))
    .map((item) => item.text);
}

function capitalizedSequences(title: string): string[] {
  const tokens = title.split(/\s+/).filter(Boolean);
  const sequences: string[] = [];
  for (let start = 1; start < tokens.length; start += 1) {
    for (const length of [2, 3]) {
      const slice = tokens.slice(start, start + length);
      if (slice.length !== length) continue;
      if (!slice.every((token) => /^[A-Z]/.test(token) && /[A-Za-z]/.test(token))) continue;
      sequences.push(slice.join(" "));
    }
  }
  return sequences;
}

function containsKeyword(text: string, keyword: string): boolean {
  const lower = text.toLowerCase();
  const target = keyword.trim().replace(/\s+/g, " ").toLowerCase();
  if (lower === target) return true;
  const tokens = lower.split(/\s+/);
  const wanted = target.split(/\s+/).filter(Boolean);
  for (let index = 0; index <= tokens.length - wanted.length; index += 1) {
    if (wanted.every((token, offset) => tokens[index + offset] === token)) return true;
  }
  return false;
}

function entitiesFrom(titles: Array<string | null>, keyword: string): string[] {
  const counts = new Map<string, number>();
  for (const title of titles) {
    if (!title) continue;
    const seen = new Set<string>();
    for (const sequence of capitalizedSequences(title)) {
      if (containsKeyword(sequence, keyword)) continue;
      const key = sequence.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      counts.set(sequence, (counts.get(sequence) ?? 0) + 1);
    }
  }
  return [...counts.entries()]
    .filter(([, count]) => count >= 2)
    .sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0]))
    .slice(0, 8)
    .map(([text]) => text);
}

export function schemaSuggestion(faq: ContentFaqItem[]): "FAQPage" | "none" {
  return faq.length >= 2 ? "FAQPage" : "none";
}

export function buildSkeleton(input: {
  keyword: string;
  paa: string[];
  pages: Array<{ title: string | null; h2: string[]; h3: string[] }>;
  wordCounts: number[];
  fleschScores: number[];
}): SkeletonBrief {
  const keyword = input.keyword.trim().replace(/\s+/g, " ");
  const paa = input.paa.map((question) => question.trim()).filter(Boolean).slice(0, 8);
  const outline: ContentOutlineItem[] = [];
  const seen = new Set<string>();
  for (const question of paa.slice(0, 4)) {
    const h2 = question.replace(/\?+$/, "").trim();
    if (!h2 || seen.has(h2.toLowerCase())) continue;
    seen.add(h2.toLowerCase());
    outline.push({ h2, h3s: [] });
  }
  for (const heading of h2Frequency(input.pages)) {
    if (outline.length >= 6) break;
    if (seen.has(heading.toLowerCase())) continue;
    seen.add(heading.toLowerCase());
    outline.push({ h2: heading, h3s: [] });
  }
  for (const heading of [`What ${keyword} means`, `How to use ${keyword}`, "Common mistakes", `${keyword} FAQ`]) {
    if (outline.length >= 4) break;
    if (seen.has(heading.toLowerCase())) continue;
    seen.add(heading.toLowerCase());
    outline.push({ h2: heading, h3s: [] });
  }
  const fieldsByPage = input.pages.map((page) => [page.title ?? "", ...page.h2, ...page.h3].filter((field) => field.trim().length > 0));
  return {
    relatedKeywords: relatedKeywords(keyword, fieldsByPage),
    wordCountTarget: wordCountTarget(input.wordCounts),
    fleschTarget: fleschTarget(input.fleschScores),
    outline,
    paa,
    entities: entitiesFrom(input.pages.map((page) => page.title), keyword),
    faq: paa.map((question) => ({ question, answerAngle: null })),
    titleTip: SKELETON_TITLE_TIP,
    metaTip: SKELETON_META_TIP,
  };
}
```

Entity map keys must stay distinct when two titles produce the same display text. The code above keys `counts` by the display sequence, so `"Granny Smith"` from two titles increments one entry. That matches the pin.

- [ ] **Step 4: Run the test to verify it passes**

Run: `npx vitest run tests/content-brief.test.ts -t "content skeleton"`

Expected: PASS. 3 tests.

- [ ] **Step 5: Commit**

```bash
git add src/lib/content/types.ts src/lib/content/skeleton.ts tests/content-brief.test.ts
git commit -m "feat: build the deterministic content skeleton"
```

---

### Task 5: LLM overlay

**Files:**
- Create: `src/lib/content/llm.ts`
- Test: `tests/content-brief.test.ts`

**Interfaces:**
- Consumes: `SkeletonBrief`, `ContentOutlineItem`, `ContentFaqItem`, `schemaSuggestion`, `SKELETON_TITLE_TIP`, `SKELETON_META_TIP`. `resolveDataForSeoConfig`.
- Produces:
  - `LlmBriefInput = { keyword: string; paa: string[]; rivals: Array<{ url: string; title: string | null; h2: string[]; h3: string[] }>; skeleton: SkeletonBrief }`
  - `mockOverlay(input: LlmBriefInput): Record<string, unknown>`
  - `completeContentBrief(input: LlmBriefInput, env?: Record<string, string | undefined>, fetchImpl?: FetchLike): Promise<unknown>`
  - `applyOverlay(keyword: string, skeleton: SkeletonBrief, raw: unknown): AppliedBrief`
  - `AppliedBrief = { relatedKeywords: string[]; outline: ContentOutlineItem[]; entities: string[]; faq: ContentFaqItem[]; titleTip: string; metaTip: string; schemaSuggestion: "FAQPage" | "none"; applied: boolean; validationFailed: boolean; llmError: string | null }`

`mockOverlay` is a pure function of the skeleton and the keyword:

- `relatedKeywords`: the skeleton list. Do not add the keyword when the list is empty.
- `outline`: the skeleton outline. When it has at least one H2, set that first item's `h3s` to `["Oven temperature", "Doneness"]`.
- `entities`: `["Granny Smith", "Honeycrisp"]`.
- `faq`: the skeleton questions, each with `answerAngle` `Answer in two sentences using the rival pages.` When the skeleton FAQ is empty, one item whose question is `What should a reader know about {keyword}?` and whose answer angle is that same sentence.
- `titleTip`: `Start the title with {keyword}. Keep it between 50 and 60 characters.`
- `metaTip`: `Mention {keyword} once in the first 120 characters. Keep the description between 140 and 160 characters.`

`completeContentBrief` while `resolveDataForSeoConfig(env).mode === "mock"` returns `mockOverlay(input)` and does not read `CONTENT_LLM_API_KEY` and does not call `fetchImpl`. While mode is `live` and the trimmed key is empty, throw `Error("CONTENT_LLM_API_KEY is empty.")`. While mode is `live` and the key is set: one `POST` to `{CONTENT_LLM_BASE_URL}/chat/completions`, default base `https://api.openai.com/v1`, default model `gpt-4.1-mini` from `CONTENT_LLM_MODEL`, timeout 15 seconds, `temperature: 0`, `response_format: { type: "json_object" }`, `max_tokens: 1200`, `Authorization: Bearer` plus the key. The key is not logged and is not put on the thrown error. A non-2xx response throws `Error("LLM HTTP {status}")` and the message does not include the body. The user message is JSON with `keyword`, `paa`, `rivals` (`url`, `title`, `h2`, `h3` only), and the skeleton's `relatedKeywords`, `outline`, `entities`, and `faq`. Do not send rival body text. Do not send a draft.

System prompt, exact:

```text
You write an SEO content brief as JSON. Use only the supplied SERP titles, headings, and questions. Do not invent statistics. Return one JSON object with keys relatedKeywords, outline, entities, faq, titleTip, metaTip. No markdown.
```

`applyOverlay` accepts a section or keeps the skeleton for that section:

| Key | Accept | On reject |
| --- | --- | --- |
| `relatedKeywords` | 1–12 strings, each trimmed, 2–80 characters, unique case-insensitively, none equal to the target | Keep the skeleton list. This rejection alone sets `validationFailed` false. |
| `outline` | 4–8 items. `h2` trimmed, 3–120 characters. `h3s` 0–3 items, each trimmed, 3–120 characters. | Keep the skeleton outline. `validationFailed` true. |
| `entities` | 0–8 strings, each trimmed, 2–60 characters. | Keep the skeleton entities. `validationFailed` true. |
| `faq` | 0–8 items. `question` trimmed, 3–160 characters. `answerAngle` a trimmed string of 1–240 characters, or null. | Keep the skeleton FAQ. `validationFailed` true. |
| `titleTip` | Trimmed, non-empty, at most 200 characters. | Keep the skeleton tip. `validationFailed` true. |
| `metaTip` | Trimmed, non-empty, at most 240 characters. | Keep the skeleton tip. `validationFailed` true. |

A value that is not a JSON object sets `applied` false, keeps every skeleton field, and sets `llmError` to `LLM response was not a JSON object.` `validationFailed` is true in that case so the brief cannot be complete. When a section fails validation, `applied` stays true, `llmError` is `LLM response failed validation.`, and `schemaSuggestion` follows the FAQ that was kept. When the overlay is fully accepted, or only the related-keyword list was rejected, `llmError` is null and `validationFailed` is false.

- [ ] **Step 1: Write the failing test**

Append:

```ts
import { applyOverlay, completeContentBrief, mockOverlay } from "@/lib/content/llm";
import { SKELETON_META_TIP, SKELETON_TITLE_TIP } from "@/lib/content/skeleton";

describe("content LLM overlay", () => {
  it("builds the apple pie mock overlay on the skeleton", async () => {
    const fetched = await fetchRivalPages(APPLE_URLS, { mode: "mock", keyword: "apple pie" });
    const skeleton = buildSkeleton({
      keyword: "apple pie",
      paa: [...APPLE_PIE_PAA],
      pages: fetched.map((page) => ({ title: page.title, h2: page.h2, h3: page.h3 })),
      wordCounts: fetched.map((page) => countWords(page.visibleText).length),
      fleschScores: fetched.map((page) => fleschReadingEase(page.visibleText)).filter((score): score is number => score !== null),
    });
    const input = {
      keyword: "apple pie",
      paa: skeleton.paa,
      rivals: fetched.map((page) => ({ url: page.url, title: page.title, h2: page.h2, h3: page.h3 })),
      skeleton,
    };
    let called = false;
    const raw = await completeContentBrief(input, { DATAFORSEO_MODE: "mock", CONTENT_LLM_API_KEY: "secret" }, async () => {
      called = true;
      throw new Error("mock must not call the LLM host");
    });
    expect(called).toBe(false);
    expect(raw).toEqual(mockOverlay(input));
    const applied = applyOverlay("apple pie", skeleton, raw);
    expect(applied.applied).toBe(true);
    expect(applied.validationFailed).toBe(false);
    expect(applied.llmError).toBeNull();
    expect(applied.relatedKeywords).toEqual(["pie crust", "apple filling", "baking time", "pie spice"]);
    expect(applied.outline[0]?.h3s).toEqual(["Oven temperature", "Doneness"]);
    expect(applied.entities).toEqual(["Granny Smith", "Honeycrisp"]);
    expect(applied.faq).toHaveLength(4);
    expect(applied.faq[0]?.answerAngle).toBe("Answer in two sentences using the rival pages.");
    expect(applied.titleTip).toBe("Start the title with apple pie. Keep it between 50 and 60 characters.");
    expect(applied.metaTip).toBe("Mention apple pie once in the first 120 characters. Keep the description between 140 and 160 characters.");
    expect(applied.schemaSuggestion).toBe("FAQPage");
  });

  it("keeps a rejected related list without marking the brief incomplete", () => {
    const skeleton = buildSkeleton({ keyword: "apple pie", paa: [...APPLE_PIE_PAA], pages: [], wordCounts: [100, 100, 100], fleschScores: [70, 70, 70] });
    const applied = applyOverlay("apple pie", skeleton, {
      ...mockOverlay({ keyword: "apple pie", paa: skeleton.paa, rivals: [], skeleton }),
      relatedKeywords: ["apple pie"],
    });
    expect(applied.relatedKeywords).toEqual(skeleton.relatedKeywords);
    expect(applied.validationFailed).toBe(false);
    expect(applied.llmError).toBeNull();
    expect(applied.outline[0]?.h3s).toEqual(["Oven temperature", "Doneness"]);
  });

  it("keeps the skeleton section that fails validation", () => {
    const skeleton = buildSkeleton({ keyword: "apple pie", paa: [...APPLE_PIE_PAA], pages: [], wordCounts: [100, 100, 100], fleschScores: [70, 70, 70] });
    const applied = applyOverlay("apple pie", skeleton, { ...mockOverlay({ keyword: "apple pie", paa: skeleton.paa, rivals: [], skeleton }), outline: [] });
    expect(applied.outline.map((item) => item.h2)).toEqual(skeleton.outline.map((item) => item.h2));
    expect(applied.validationFailed).toBe(true);
    expect(applied.llmError).toBe("LLM response failed validation.");
    expect(applied.titleTip).toBe("Start the title with apple pie. Keep it between 50 and 60 characters.");
  });

  it("discards a non-object and reports an HTTP failure without the body", async () => {
    const skeleton = buildSkeleton({ keyword: "pecan pie", paa: [], pages: [], wordCounts: [], fleschScores: [] });
    const discarded = applyOverlay("pecan pie", skeleton, "nope");
    expect(discarded.applied).toBe(false);
    expect(discarded.llmError).toBe("LLM response was not a JSON object.");
    expect(discarded.titleTip).toBe(SKELETON_TITLE_TIP);
    expect(discarded.metaTip).toBe(SKELETON_META_TIP);
    const input = { keyword: "pecan pie", paa: [], rivals: [], skeleton };
    await expect(completeContentBrief(input, { DATAFORSEO_MODE: "live", CONTENT_LLM_API_KEY: "" })).rejects.toThrow("CONTENT_LLM_API_KEY is empty.");
    await expect(
      completeContentBrief(input, { DATAFORSEO_MODE: "live", CONTENT_LLM_API_KEY: "secret" }, async () => new Response("secret body", { status: 503 })),
    ).rejects.toThrow("LLM HTTP 503");
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run tests/content-brief.test.ts -t "content LLM overlay"`

Expected: FAIL. `@/lib/content/llm` cannot be resolved.

- [ ] **Step 3: Write the overlay**

Create `src/lib/content/llm.ts` with `mockOverlay`, `completeContentBrief`, and `applyOverlay` implementing the contracts in this task's Interfaces block.

`completeContentBrief` posts this body:

```ts
{
  model,
  temperature: 0,
  max_tokens: 1200,
  response_format: { type: "json_object" },
  messages: [
    { role: "system", content: "You write an SEO content brief as JSON. Use only the supplied SERP titles, headings, and questions. Do not invent statistics. Return one JSON object with keys relatedKeywords, outline, entities, faq, titleTip, metaTip. No markdown." },
    {
      role: "user",
      content: JSON.stringify({
        keyword: input.keyword,
        paa: input.paa,
        rivals: input.rivals.map((rival) => ({ url: rival.url, title: rival.title, h2: rival.h2, h3: rival.h3 })),
        relatedKeywords: input.skeleton.relatedKeywords,
        outline: input.skeleton.outline,
        entities: input.skeleton.entities,
        faq: input.skeleton.faq,
      }),
    },
  ],
}
```

Read `choices[0].message.content`. If it is not a string, throw `Error("LLM response was not JSON.")`. `JSON.parse` that string. If parsing throws, let that error propagate. `applyOverlay` is what the orchestrator calls after a successful return. The orchestrator, not this function, turns a thrown error into `llm_error`.

Trim strings before the length checks. Reject a related keyword whose trimmed lowercase value equals the trimmed lowercase keyword. Reject duplicate related keywords case-insensitively after trim. `schemaSuggestion` uses the FAQ array that survived validation.

An empty-skeleton mock overlay still returns `entities: ["Granny Smith", "Honeycrisp"]` and one FAQ item. `applyOverlay` accepts that FAQ item because the question is longer than 3 characters and the answer angle is within 240.

- [ ] **Step 4: Run the test to verify it passes**

Run: `npx vitest run tests/content-brief.test.ts -t "content LLM overlay"`

Expected: PASS. 4 tests. The HTTP assertion message is exactly `LLM HTTP 503` and does not contain `secret body`.

- [ ] **Step 5: Commit**

```bash
git add src/lib/content/llm.ts tests/content-brief.test.ts
git commit -m "feat: validate the content brief LLM overlay"
```

Step 3 names the functions and the request body. Paste this file as `src/lib/content/llm.ts` so the step is the implementation, not a description of it:

```ts
import { schemaSuggestion } from "@/lib/content/skeleton";
import type { ContentFaqItem, ContentOutlineItem, SkeletonBrief } from "@/lib/content/types";
import { resolveDataForSeoConfig } from "@/lib/dataforseo/config";

export type LlmBriefInput = {
  keyword: string;
  paa: string[];
  rivals: Array<{ url: string; title: string | null; h2: string[]; h3: string[] }>;
  skeleton: SkeletonBrief;
};

export type AppliedBrief = {
  relatedKeywords: string[];
  outline: ContentOutlineItem[];
  entities: string[];
  faq: ContentFaqItem[];
  titleTip: string;
  metaTip: string;
  schemaSuggestion: "FAQPage" | "none";
  applied: boolean;
  validationFailed: boolean;
  llmError: string | null;
};

const SYSTEM_PROMPT = "You write an SEO content brief as JSON. Use only the supplied SERP titles, headings, and questions. Do not invent statistics. Return one JSON object with keys relatedKeywords, outline, entities, faq, titleTip, metaTip. No markdown.";
const ANSWER_ANGLE = "Answer in two sentences using the rival pages.";

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

export function mockOverlay(input: LlmBriefInput): Record<string, unknown> {
  const outline = input.skeleton.outline.map((item, index) => (index === 0 ? { ...item, h3s: ["Oven temperature", "Doneness"] } : item));
  const faq = input.skeleton.faq.length > 0
    ? input.skeleton.faq.map((item) => ({ question: item.question, answerAngle: ANSWER_ANGLE }))
    : [{ question: `What should a reader know about ${input.keyword}?`, answerAngle: ANSWER_ANGLE }];
  return {
    relatedKeywords: input.skeleton.relatedKeywords,
    outline,
    entities: ["Granny Smith", "Honeycrisp"],
    faq,
    titleTip: `Start the title with ${input.keyword}. Keep it between 50 and 60 characters.`,
    metaTip: `Mention ${input.keyword} once in the first 120 characters. Keep the description between 140 and 160 characters.`,
  };
}

export async function completeContentBrief(
  input: LlmBriefInput,
  env: Record<string, string | undefined> = process.env,
  fetchImpl: FetchLike = fetch,
): Promise<unknown> {
  const config = resolveDataForSeoConfig(env);
  if (config.mode !== "live") return mockOverlay(input);
  const key = env.CONTENT_LLM_API_KEY?.trim() ?? "";
  if (!key) throw new Error("CONTENT_LLM_API_KEY is empty.");
  const base = (env.CONTENT_LLM_BASE_URL?.trim() || "https://api.openai.com/v1").replace(/\/$/, "");
  const model = env.CONTENT_LLM_MODEL?.trim() || "gpt-4.1-mini";
  const response = await fetchImpl(`${base}/chat/completions`, {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model,
      temperature: 0,
      max_tokens: 1200,
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: SYSTEM_PROMPT },
        {
          role: "user",
          content: JSON.stringify({
            keyword: input.keyword,
            paa: input.paa,
            rivals: input.rivals.map((rival) => ({ url: rival.url, title: rival.title, h2: rival.h2, h3: rival.h3 })),
            relatedKeywords: input.skeleton.relatedKeywords,
            outline: input.skeleton.outline,
            entities: input.skeleton.entities,
            faq: input.skeleton.faq,
          }),
        },
      ],
    }),
    signal: AbortSignal.timeout(15_000),
    cache: "no-store",
  });
  if (!response.ok) throw new Error(`LLM HTTP ${response.status}`);
  const parsed: unknown = await response.json();
  const content = isRecord(parsed) && Array.isArray(parsed.choices) && isRecord(parsed.choices[0]) && isRecord(parsed.choices[0].message)
    ? parsed.choices[0].message.content
    : null;
  if (typeof content !== "string") throw new Error("LLM response was not JSON.");
  return JSON.parse(content) as unknown;
}

function trimmedStrings(value: unknown, min: number, max: number, limit: number): string[] | null {
  if (!Array.isArray(value) || value.length > limit) return null;
  const out: string[] = [];
  for (const item of value) {
    if (typeof item !== "string") return null;
    const text = item.trim();
    if (text.length < min || text.length > max) return null;
    out.push(text);
  }
  return out;
}

export function applyOverlay(keyword: string, skeleton: SkeletonBrief, raw: unknown): AppliedBrief {
  const keep = (llmError: string | null, applied: boolean, validationFailed: boolean): AppliedBrief => ({
    relatedKeywords: skeleton.relatedKeywords,
    outline: skeleton.outline,
    entities: skeleton.entities,
    faq: skeleton.faq,
    titleTip: skeleton.titleTip,
    metaTip: skeleton.metaTip,
    schemaSuggestion: schemaSuggestion(skeleton.faq),
    applied,
    validationFailed,
    llmError,
  });
  if (!isRecord(raw)) return keep("LLM response was not a JSON object.", false, true);
  let validationFailed = false;
  const target = keyword.trim().replace(/\s+/g, " ").toLowerCase();
  const relatedRaw = trimmedStrings(raw.relatedKeywords, 2, 80, 12);
  const relatedUnique = relatedRaw !== null && relatedRaw.length >= 1 && new Set(relatedRaw.map((item) => item.toLowerCase())).size === relatedRaw.length && relatedRaw.every((item) => item.toLowerCase() !== target);
  const relatedKeywords = relatedUnique && relatedRaw ? relatedRaw : skeleton.relatedKeywords;
  let outline = skeleton.outline;
  if (Array.isArray(raw.outline) && raw.outline.length >= 4 && raw.outline.length <= 8) {
    const next: ContentOutlineItem[] = [];
    let ok = true;
    for (const item of raw.outline) {
      if (!isRecord(item) || typeof item.h2 !== "string" || !Array.isArray(item.h3s)) {
        ok = false;
        break;
      }
      const h2 = item.h2.trim();
      if (h2.length < 3 || h2.length > 120 || item.h3s.length > 3) {
        ok = false;
        break;
      }
      const h3s: string[] = [];
      for (const h3 of item.h3s) {
        if (typeof h3 !== "string") {
          ok = false;
          break;
        }
        const text = h3.trim();
        if (text.length < 3 || text.length > 120) {
          ok = false;
          break;
        }
        h3s.push(text);
      }
      if (!ok) break;
      next.push({ h2, h3s });
    }
    if (ok) outline = next;
    else validationFailed = true;
  } else {
    validationFailed = true;
  }
  const entityRaw = trimmedStrings(raw.entities, 2, 60, 8);
  const entities = entityRaw ?? skeleton.entities;
  if (!entityRaw) validationFailed = true;
  let faq = skeleton.faq;
  if (Array.isArray(raw.faq) && raw.faq.length <= 8) {
    const next: ContentFaqItem[] = [];
    let ok = true;
    for (const item of raw.faq) {
      if (!isRecord(item) || typeof item.question !== "string") {
        ok = false;
        break;
      }
      const question = item.question.trim();
      if (question.length < 3 || question.length > 160) {
        ok = false;
        break;
      }
      let answerAngle: string | null = null;
      if (item.answerAngle !== null) {
        if (typeof item.answerAngle !== "string") {
          ok = false;
          break;
        }
        answerAngle = item.answerAngle.trim();
        if (answerAngle.length < 1 || answerAngle.length > 240) {
          ok = false;
          break;
        }
      }
      next.push({ question, answerAngle });
    }
    if (ok) faq = next;
    else validationFailed = true;
  } else {
    validationFailed = true;
  }
  const titleTip = typeof raw.titleTip === "string" && raw.titleTip.trim().length > 0 && raw.titleTip.trim().length <= 200 ? raw.titleTip.trim() : skeleton.titleTip;
  const metaTip = typeof raw.metaTip === "string" && raw.metaTip.trim().length > 0 && raw.metaTip.trim().length <= 240 ? raw.metaTip.trim() : skeleton.metaTip;
  if (titleTip === skeleton.titleTip && !(typeof raw.titleTip === "string" && raw.titleTip.trim() === skeleton.titleTip)) {
    if (!(typeof raw.titleTip === "string" && raw.titleTip.trim().length > 0 && raw.titleTip.trim().length <= 200)) validationFailed = true;
  }
  if (!(typeof raw.metaTip === "string" && raw.metaTip.trim().length > 0 && raw.metaTip.trim().length <= 240)) validationFailed = true;
  if (!(typeof raw.titleTip === "string" && raw.titleTip.trim().length > 0 && raw.titleTip.trim().length <= 200)) validationFailed = true;
  return {
    relatedKeywords,
    outline,
    entities,
    faq,
    titleTip,
    metaTip,
    schemaSuggestion: schemaSuggestion(faq),
    applied: true,
    validationFailed,
    llmError: validationFailed ? "LLM response failed validation." : null,
  };
}
```

The title-tip block in that paste checks the tip twice. Keep one check: if the trimmed title tip is empty or longer than 200, set `validationFailed` and use the skeleton tip. Do the same for the meta tip, with a limit of 240. Delete the duplicated `if (titleTip === skeleton.titleTip && ...)` branch so a valid tip that happens to equal the skeleton tip stays valid.

---

### Task 6: Schema, migration, and both stores

**Files:**
- Create: `drizzle/0006_content_briefs.sql`
- Create: `src/lib/store/content-memory.ts`
- Create: `src/db/content-store.ts`
- Modify: `drizzle/meta/_journal.json`
- Modify: `src/db/schema.ts`
- Modify: `src/lib/content/types.ts`
- Modify: `src/lib/store/types.ts`
- Modify: `src/lib/store/memory.ts`
- Modify: `src/db/store.ts`
- Modify: `tests/postgres.test.ts` (truncate list and one skippable test)
- Test: `tests/content-brief.test.ts`

**Interfaces:**
- Consumes: `ContentOutlineItem`, `ContentFaqItem`.
- Produces `ContentStore` on `Stores`:
  - `insertBrief(input: ContentBriefDraft): Promise<ContentBrief>` always inserts a new row.
  - `listBriefs(projectId: string, limit: number): Promise<ContentBrief[]>` newest `createdAt` first.
  - `getBrief(projectId: string, briefId: string): Promise<ContentBrief | null>` returns null when the brief belongs to another project.
  - `insertScore(input: ContentScoreDraft): Promise<ContentDraftScore>` stores `draftText` as `body.slice(0, 20_000)`, `draftChars` as `body.length`, and `draftTruncated` when those differ. `String.prototype.slice` counts UTF-16 code units.
  - `listScores(projectId: string, briefId: string, limit: number): Promise<ContentDraftScore[]>` newest first, only rows for that project and brief.
- `ContentBriefDraft` is `ContentBrief` without `id`. `createdAt` is required on the draft so tests can order rows.
- `ContentScoreDraft` is `ContentDraftScore` without `id`, `draftText`, `draftChars`, and `draftTruncated`, plus `body: string`.
- `ContentRivalCard = { url: string; title: string | null; wordCount: number | null; flesch: number | null; fetchStatus: "ok" | "failed" }`.
- `ContentScoreBreakdown` is the object in the spec: `covered`, `missing`, `termCount`, `draftWords`, `draftFlesch`, `fleschPoints`, `lengthPoints`, `titlePoints`, `titleLength`, `metaLength`, and `checks` with the six booleans `titlePresent`, `titleHasKeyword`, `titleLengthInRange`, `metaPresent`, `metaLengthInRange`, `metaHasKeyword`. `lengthPoints` is the unrounded value.
- `device` is `"desktop"`. `status` is `"complete" | "incomplete"`. `incompleteReason` is `"thin_sources" | "llm_failed" | "llm_failed_and_thin_sources" | null`. `schemaSuggestion` is `"FAQPage" | "none"`.

No new file under `drizzle/meta` except the journal entry. Do not run `drizzle-kit generate`. Do not run the migration against Neon.

- [ ] **Step 1: Write the failing memory test**

Append:

```ts
import { randomUUID } from "node:crypto";
import { createMemoryStores } from "@/lib/store/memory";

describe("content stores", () => {
  it("inserts a second brief instead of updating, hides another project's brief, and caps the stored draft", async () => {
    const stores = createMemoryStores();
    const project = await stores.projects.create({
      name: "Riverbend",
      primaryDomain: "riverbend.example",
      competitorDomains: [],
      monthlyApiBudgetUsd: 40,
    });
    const other = await stores.projects.create({
      name: "Other",
      primaryDomain: "other.example",
      competitorDomains: [],
      monthlyApiBudgetUsd: 40,
    });
    const draft = {
      projectId: project.id,
      keyword: "apple pie",
      locationCode: 2840,
      languageCode: "en",
      device: "desktop" as const,
      status: "complete" as const,
      incompleteReason: null,
      wordCountTarget: 300,
      fleschTarget: 80,
      relatedKeywords: ["pie crust"],
      outline: [{ h2: "Pie crust", h3s: ["Oven temperature"] }],
      paa: ["How long do you bake apple pie?"],
      entities: ["Granny Smith"],
      faq: [{ question: "How long do you bake apple pie?", answerAngle: "Answer in two sentences using the rival pages." }],
      schemaSuggestion: "FAQPage" as const,
      rivals: [{ url: "https://content.example/apple-pie-recipe", title: "Apple Pie Recipe", wordCount: 50, flesch: 87, fetchStatus: "ok" as const }],
      titleTip: "Start the title with apple pie. Keep it between 50 and 60 characters.",
      metaTip: "Mention apple pie once in the first 120 characters. Keep the description between 140 and 160 characters.",
      llmError: null,
    };
    const first = await stores.content.insertBrief({ ...draft, createdAt: new Date("2026-11-02T12:00:00.000Z") });
    const second = await stores.content.insertBrief({ ...draft, keyword: "pecan pie", createdAt: new Date("2026-11-02T13:00:00.000Z") });
    expect(first.id).not.toBe(second.id);
    expect((await stores.content.listBriefs(project.id, 20)).map((brief) => brief.keyword)).toEqual(["pecan pie", "apple pie"]);
    expect(await stores.content.getBrief(other.id, first.id)).toBeNull();
    const body = `${"n".repeat(19_998)} qq`;
    const score = await stores.content.insertScore({
      projectId: project.id,
      briefId: first.id,
      title: "qq title",
      metaDescription: "qq meta",
      body,
      overall: 10,
      seoScore: 20,
      readabilityScore: 30,
      stuffing: false,
      stuffingTerm: null,
      breakdown: {
        covered: ["qq"],
        missing: [],
        termCount: 1,
        draftWords: 2,
        draftFlesch: 100,
        fleschPoints: 0,
        lengthPoints: 26.666666666666657,
        titlePoints: 30,
        titleLength: 8,
        metaLength: 7,
        checks: {
          titlePresent: true,
          titleHasKeyword: false,
          titleLengthInRange: false,
          metaPresent: true,
          metaLengthInRange: false,
          metaHasKeyword: false,
        },
      },
      createdAt: new Date("2026-11-02T14:00:00.000Z"),
    });
    expect(score.draftChars).toBe(20_001);
    expect(score.draftTruncated).toBe(true);
    expect(score.draftText).toHaveLength(20_000);
    expect(score.draftText.includes("qq")).toBe(false);
    expect(await stores.content.listScores(other.id, first.id, 10)).toEqual([]);
    expect(await stores.projects.delete(project.id)).toBe(true);
    expect(await stores.content.listBriefs(project.id, 20)).toEqual([]);
    expect(await stores.content.listScores(project.id, first.id, 10)).toEqual([]);
  });
});
```

`19_998` n characters, one space, and `qq` is 20_001 characters. The stored slice drops the final `q`.

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run tests/content-brief.test.ts -t "content stores"`

Expected: FAIL. `stores.content` is missing.

- [ ] **Step 3: Add the SQL, the journal entry, and the Drizzle tables**

Create `drizzle/0006_content_briefs.sql`:

```sql
CREATE TABLE "content_briefs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"keyword" text NOT NULL,
	"location_code" integer NOT NULL,
	"language_code" text NOT NULL,
	"device" text NOT NULL,
	"status" text NOT NULL,
	"incomplete_reason" text,
	"word_count_target" integer NOT NULL,
	"flesch_target" integer NOT NULL,
	"related_keywords" jsonb NOT NULL,
	"outline" jsonb NOT NULL,
	"paa" jsonb NOT NULL,
	"entities" jsonb NOT NULL,
	"faq" jsonb NOT NULL,
	"schema_suggestion" text NOT NULL,
	"rivals" jsonb NOT NULL,
	"title_tip" text NOT NULL,
	"meta_tip" text NOT NULL,
	"llm_error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "content_briefs" ADD CONSTRAINT "content_briefs_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "content_briefs_project_created" ON "content_briefs" USING btree ("project_id","created_at");
--> statement-breakpoint
CREATE TABLE "content_draft_scores" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"brief_id" uuid NOT NULL,
	"title" text NOT NULL,
	"meta_description" text NOT NULL,
	"draft_text" text NOT NULL,
	"draft_chars" integer NOT NULL,
	"draft_truncated" boolean NOT NULL,
	"overall" integer NOT NULL,
	"seo_score" integer NOT NULL,
	"readability_score" integer NOT NULL,
	"stuffing" boolean NOT NULL,
	"stuffing_term" text,
	"breakdown" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "content_draft_scores" ADD CONSTRAINT "content_draft_scores_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "content_draft_scores" ADD CONSTRAINT "content_draft_scores_brief_id_content_briefs_id_fk" FOREIGN KEY ("brief_id") REFERENCES "public"."content_briefs"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "content_draft_scores_brief_created" ON "content_draft_scores" USING btree ("brief_id","created_at");
```

Append this object to `entries` in `drizzle/meta/_journal.json`. Do not add a snapshot file.

```json
{
  "idx": 6,
  "version": "7",
  "when": 1793500000000,
  "tag": "0006_content_briefs",
  "breakpoints": true
}
```

Add these tables to `src/db/schema.ts` after `keywordGapItems`. Import the content types from `@/lib/content/types`.

```ts
export const contentBriefs = pgTable(
  "content_briefs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
    keyword: text("keyword").notNull(),
    locationCode: integer("location_code").notNull(),
    languageCode: text("language_code").notNull(),
    device: text("device").$type<"desktop">().notNull(),
    status: text("status").$type<"complete" | "incomplete">().notNull(),
    incompleteReason: text("incomplete_reason").$type<"thin_sources" | "llm_failed" | "llm_failed_and_thin_sources" | null>(),
    wordCountTarget: integer("word_count_target").notNull(),
    fleschTarget: integer("flesch_target").notNull(),
    relatedKeywords: jsonb("related_keywords").$type<string[]>().notNull(),
    outline: jsonb("outline").$type<ContentOutlineItem[]>().notNull(),
    paa: jsonb("paa").$type<string[]>().notNull(),
    entities: jsonb("entities").$type<string[]>().notNull(),
    faq: jsonb("faq").$type<ContentFaqItem[]>().notNull(),
    schemaSuggestion: text("schema_suggestion").$type<"FAQPage" | "none">().notNull(),
    rivals: jsonb("rivals").$type<ContentRivalCard[]>().notNull(),
    titleTip: text("title_tip").notNull(),
    metaTip: text("meta_tip").notNull(),
    llmError: text("llm_error"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("content_briefs_project_created").on(table.projectId, table.createdAt)],
);

export const contentDraftScores = pgTable(
  "content_draft_scores",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
    briefId: uuid("brief_id").notNull().references(() => contentBriefs.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    metaDescription: text("meta_description").notNull(),
    draftText: text("draft_text").notNull(),
    draftChars: integer("draft_chars").notNull(),
    draftTruncated: boolean("draft_truncated").notNull(),
    overall: integer("overall").notNull(),
    seoScore: integer("seo_score").notNull(),
    readabilityScore: integer("readability_score").notNull(),
    stuffing: boolean("stuffing").notNull(),
    stuffingTerm: text("stuffing_term"),
    breakdown: jsonb("breakdown").$type<ContentScoreBreakdown>().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("content_draft_scores_brief_created").on(table.briefId, table.createdAt)],
);
```

`ContentRivalCard` and `ContentScoreBreakdown` are added to `src/lib/content/types.ts` in the next step of this task. If this table block is pasted first, add those two types in the same edit so `schema.ts` typechecks. `index` and `boolean` are already imported in `src/db/schema.ts`.

Add these types to `src/lib/content/types.ts`, then import them from `src/lib/store/types.ts` and add `content: ContentStore` to `Stores`:

```ts
export type ContentRivalCard = {
  url: string;
  title: string | null;
  wordCount: number | null;
  flesch: number | null;
  fetchStatus: "ok" | "failed";
};

export type ContentBriefStatus = "complete" | "incomplete";
export type ContentIncompleteReason = "thin_sources" | "llm_failed" | "llm_failed_and_thin_sources";

export type ContentScoreChecks = {
  titlePresent: boolean;
  titleHasKeyword: boolean;
  titleLengthInRange: boolean;
  metaPresent: boolean;
  metaLengthInRange: boolean;
  metaHasKeyword: boolean;
};

export type ContentScoreBreakdown = {
  covered: string[];
  missing: string[];
  termCount: number;
  draftWords: number;
  draftFlesch: number | null;
  fleschPoints: number;
  lengthPoints: number;
  titlePoints: number;
  titleLength: number;
  metaLength: number;
  checks: ContentScoreChecks;
};

export type ContentBrief = {
  id: string;
  projectId: string;
  keyword: string;
  locationCode: number;
  languageCode: string;
  device: "desktop";
  status: ContentBriefStatus;
  incompleteReason: ContentIncompleteReason | null;
  wordCountTarget: number;
  fleschTarget: number;
  relatedKeywords: string[];
  outline: ContentOutlineItem[];
  paa: string[];
  entities: string[];
  faq: ContentFaqItem[];
  schemaSuggestion: "FAQPage" | "none";
  rivals: ContentRivalCard[];
  titleTip: string;
  metaTip: string;
  llmError: string | null;
  createdAt: Date;
};

export type ContentDraftScore = {
  id: string;
  projectId: string;
  briefId: string;
  title: string;
  metaDescription: string;
  draftText: string;
  draftChars: number;
  draftTruncated: boolean;
  overall: number;
  seoScore: number;
  readabilityScore: number;
  stuffing: boolean;
  stuffingTerm: string | null;
  breakdown: ContentScoreBreakdown;
  createdAt: Date;
};
```

`ContentBriefDraft` and `ContentScoreDraft` live next to `ContentStore` in `src/lib/store/types.ts`:

```ts
export type ContentBriefDraft = Omit<ContentBrief, "id">;
export type ContentScoreDraft = Omit<ContentDraftScore, "id" | "draftText" | "draftChars" | "draftTruncated"> & { body: string };

export interface ContentStore {
  insertBrief(input: ContentBriefDraft): Promise<ContentBrief>;
  listBriefs(projectId: string, limit: number): Promise<ContentBrief[]>;
  getBrief(projectId: string, briefId: string): Promise<ContentBrief | null>;
  insertScore(input: ContentScoreDraft): Promise<ContentDraftScore>;
  listScores(projectId: string, briefId: string, limit: number): Promise<ContentDraftScore[]>;
}
```

- [ ] **Step 4: Implement both stores and wire them**

Create `src/lib/store/content-memory.ts`. Use `randomUUID()`. Keep briefs and scores in maps. `listBriefs` sorts by `createdAt` descending and slices to `limit`. `insertScore` sets:

```ts
const draftText = input.body.slice(0, 20_000);
const draftChars = input.body.length;
const draftTruncated = draftText.length !== draftChars;
```

Return `drop(projectId: string)` from the factory and call it from `projects.delete` in `src/lib/store/memory.ts`, next to `research.drop(id)`. Add `content: content.store` to the object `createMemoryStores` returns.

Create `src/db/content-store.ts`:

```ts
import { and, desc, eq } from "drizzle-orm";
import { getDb } from "@/db/client";
import { contentBriefs, contentDraftScores } from "@/db/schema";
import type { ContentBrief, ContentDraftScore } from "@/lib/content/types";
import type { ContentBriefDraft, ContentScoreDraft, ContentStore } from "@/lib/store/types";

export function createPostgresContentStore(): ContentStore {
  const db = getDb();
  return {
    async insertBrief(input: ContentBriefDraft) {
      const rows = await db.insert(contentBriefs).values(input).returning();
      const row = rows[0];
      if (!row) throw new Error("Could not save the content brief.");
      return row as ContentBrief;
    },
    async listBriefs(projectId, limit) {
      const rows = await db.select().from(contentBriefs).where(eq(contentBriefs.projectId, projectId)).orderBy(desc(contentBriefs.createdAt)).limit(limit);
      return rows as ContentBrief[];
    },
    async getBrief(projectId, briefId) {
      const rows = await db.select().from(contentBriefs).where(and(eq(contentBriefs.projectId, projectId), eq(contentBriefs.id, briefId))).limit(1);
      return (rows[0] as ContentBrief | undefined) ?? null;
    },
    async insertScore(input: ContentScoreDraft) {
      const draftText = input.body.slice(0, 20_000);
      const rows = await db.insert(contentDraftScores).values({
        projectId: input.projectId,
        briefId: input.briefId,
        title: input.title,
        metaDescription: input.metaDescription,
        draftText,
        draftChars: input.body.length,
        draftTruncated: draftText.length !== input.body.length,
        overall: input.overall,
        seoScore: input.seoScore,
        readabilityScore: input.readabilityScore,
        stuffing: input.stuffing,
        stuffingTerm: input.stuffingTerm,
        breakdown: input.breakdown,
        createdAt: input.createdAt,
      }).returning();
      const row = rows[0];
      if (!row) throw new Error("Could not save the draft score.");
      return row as ContentDraftScore;
    },
    async listScores(projectId, briefId, limit) {
      const rows = await db
        .select()
        .from(contentDraftScores)
        .where(and(eq(contentDraftScores.projectId, projectId), eq(contentDraftScores.briefId, briefId)))
        .orderBy(desc(contentDraftScores.createdAt))
        .limit(limit);
      return rows as ContentDraftScore[];
    },
  };
}
```

Drizzle's row type matches `ContentBrief` and `ContentDraftScore` field for field, so the casts are the boundary. `incompleteReason` is null on a complete brief. Do not write `api_spend` from this file.

In `src/db/store.ts`, import `createPostgresContentStore` and set `content: createPostgresContentStore()` on the returned `Stores` object.

In `tests/postgres.test.ts`, add `content_draft_scores, content_briefs` to the front of the `truncate table` list. Add this test inside the existing `describe.skipIf(!ready)` block:

```ts
it("stores a content brief and a score and removes both with the project", async () => {
  const project = await stores.projects.create({
    name: "Content river",
    primaryDomain: "content.example",
    competitorDomains: [],
    monthlyApiBudgetUsd: 40,
  });
  const brief = await stores.content.insertBrief({
    projectId: project.id,
    keyword: "apple pie",
    locationCode: 2840,
    languageCode: "en",
    device: "desktop",
    status: "incomplete",
    incompleteReason: "thin_sources",
    wordCountTarget: 1200,
    fleschTarget: 60,
    relatedKeywords: [],
    outline: [{ h2: "What apple pie means", h3s: [] }],
    paa: [],
    entities: [],
    faq: [],
    schemaSuggestion: "none",
    rivals: [],
    titleTip: "Use the target keyword near the start. Aim for 50–60 characters.",
    metaTip: "Use the target keyword once in the first 120 characters. Aim for 140–160 characters.",
    llmError: null,
    createdAt: new Date("2026-11-02T12:00:00.000Z"),
  });
  await stores.content.insertScore({
    projectId: project.id,
    briefId: brief.id,
    title: "",
    metaDescription: "",
    body: "apple pie",
    overall: 13,
    seoScore: 17,
    readabilityScore: 8,
    stuffing: true,
    stuffingTerm: "apple pie",
    breakdown: {
      covered: ["apple pie"],
      missing: [],
      termCount: 1,
      draftWords: 2,
      draftFlesch: 100,
      fleschPoints: 0,
      lengthPoints: 26.6,
      titlePoints: 0,
      titleLength: 0,
      metaLength: 0,
      checks: {
        titlePresent: false,
        titleHasKeyword: false,
        titleLengthInRange: false,
        metaPresent: false,
        metaLengthInRange: false,
        metaHasKeyword: false,
      },
    },
    createdAt: new Date("2026-11-02T12:05:00.000Z"),
  });
  expect((await stores.content.getBrief(project.id, brief.id))?.keyword).toBe("apple pie");
  expect(await stores.content.listScores(project.id, brief.id, 10)).toHaveLength(1);
  expect(await stores.projects.delete(project.id)).toBe(true);
  expect(await stores.content.getBrief(project.id, brief.id)).toBeNull();
});
```

- [ ] **Step 5: Run the tests**

Run: `npx vitest run tests/content-brief.test.ts tests/postgres.test.ts -t "content stores|content brief and a score"`

Expected: the memory test PASSES. The Postgres test PASSES when `postgres://seo:seo@localhost:5432/seo_test` is up, and is skipped when it is down. Do not start a migration against Neon to make this pass.

- [ ] **Step 6: Commit**

```bash
git add drizzle/0006_content_briefs.sql drizzle/meta/_journal.json src/db/schema.ts src/db/content-store.ts src/db/store.ts src/lib/content/types.ts src/lib/store/types.ts src/lib/store/content-memory.ts src/lib/store/memory.ts tests/content-brief.test.ts tests/postgres.test.ts
git commit -m "feat: store content briefs and draft scores"
```

`createMemoryContentStore` in full:

```ts
import { randomUUID } from "node:crypto";
import type { ContentBrief, ContentDraftScore } from "@/lib/content/types";
import type { ContentBriefDraft, ContentScoreDraft, ContentStore } from "@/lib/store/types";

export function createMemoryContentStore(): { store: ContentStore; drop(projectId: string): void } {
  const briefs = new Map<string, ContentBrief>();
  const scores = new Map<string, ContentDraftScore>();
  const store: ContentStore = {
    async insertBrief(input: ContentBriefDraft) {
      const brief: ContentBrief = { ...input, id: randomUUID(), relatedKeywords: [...input.relatedKeywords], outline: input.outline.map((item) => ({ ...item, h3s: [...item.h3s] })), paa: [...input.paa], entities: [...input.entities], faq: input.faq.map((item) => ({ ...item })), rivals: input.rivals.map((rival) => ({ ...rival })) };
      briefs.set(brief.id, brief);
      return brief;
    },
    async listBriefs(projectId, limit) {
      return [...briefs.values()].filter((brief) => brief.projectId === projectId).sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime()).slice(0, limit);
    },
    async getBrief(projectId, briefId) {
      const brief = briefs.get(briefId);
      if (!brief || brief.projectId !== projectId) return null;
      return brief;
    },
    async insertScore(input: ContentScoreDraft) {
      const draftText = input.body.slice(0, 20_000);
      const score: ContentDraftScore = {
        id: randomUUID(),
        projectId: input.projectId,
        briefId: input.briefId,
        title: input.title,
        metaDescription: input.metaDescription,
        draftText,
        draftChars: input.body.length,
        draftTruncated: draftText.length !== input.body.length,
        overall: input.overall,
        seoScore: input.seoScore,
        readabilityScore: input.readabilityScore,
        stuffing: input.stuffing,
        stuffingTerm: input.stuffingTerm,
        breakdown: input.breakdown,
        createdAt: input.createdAt,
      };
      scores.set(score.id, score);
      return score;
    },
    async listScores(projectId, briefId, limit) {
      return [...scores.values()].filter((score) => score.projectId === projectId && score.briefId === briefId).sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime()).slice(0, limit);
    },
  };
  return {
    store,
    drop(projectId: string) {
      for (const [id, brief] of briefs) if (brief.projectId === projectId) briefs.delete(id);
      for (const [id, score] of scores) if (score.projectId === projectId) scores.delete(id);
    },
  };
}
```

The Postgres store copies each column in `insert().values({...})` and maps `row.createdAt` through as a `Date`. Drizzle returns `Date` for `timestamp` columns in this repo's other stores. Do not `JSON.parse` jsonb columns that Drizzle already returns as objects.

---

### Task 7: Generate a brief

**Files:**
- Create: `src/lib/content/copy.ts`
- Create: `src/lib/content/brief.ts`
- Test: `tests/content-brief.test.ts`

**Interfaces:**
- Consumes: `runCachedQuery`, `contentSerpTask`, `normalizeContentSerp`, `estimateContentSerp`, `CACHE_TTL_MS["serp.content_top10"]`, `fetchRivalPages`, `buildSkeleton`, `completeContentBrief`, `applyOverlay`, `countWords`, `fleschReadingEase`, `schemaSuggestion`, `ContentStore`.
- Produces:
  - `contentConfigError(config: DataForSeoConfig): string | null` — the misconfigured message, or null.
  - `generateContentBrief(ctx, input): Promise<{ error: string | null; briefId: string | null; serpNote: string | null }>`
  - `ctx` is `{ stores: Stores; client: DataForSeoClient; budgetSource: "live" | "mock"; now?: Date; fetchRivals?: (urls: string[]) => Promise<FetchedRival[]>; completeBrief?: (input: LlmBriefInput) => Promise<unknown> }`
  - `input` is `{ projectId: string; keyword: string; market: Market; refresh: boolean }`
  - Copy constants: `PROSPECTS_REFUSAL`, `PROJECT_NOT_FOUND`, `SERP_STALE_NOTE`, `SERP_BUDGET_NOTE`.

`PROSPECTS_REFUSAL` is `Content briefs are not available on the Prospects project.`
`PROJECT_NOT_FOUND` is `Project not found.`
`SERP_STALE_NOTE` is `Showing a cached SERP because the latest fetch failed.`
`SERP_BUDGET_NOTE` is `Showing a cached SERP because this run was over the project budget.`

The keyword on the brief is `collapseKeyword(input.keyword)`. The SERP task lowercases that string. Defaults: `fetchRivals` calls `fetchRivalPages(urls, { keyword })`. `completeBrief` calls `completeContentBrief`. Tests pass substitutes and do not add an env flag.

Order:

1. Load the project. Missing project returns `PROJECT_NOT_FOUND`, no spend row, no brief.
2. `systemKey !== null` returns `PROSPECTS_REFUSAL`, no spend row, no brief.
3. `runCachedQuery` for `serp.content_top10` with `estimateContentSerp()`, the task object as params, and `fetchVendor` calling `client.serpContentTop10` then `normalizeContentSerp`. Do not call `loadLatest` or `selectPanelEntry`.
4. If `outcome.error` is set and `outcome.rows.length === 0`, return that error and insert no brief. A budget block with no cache and a SERP throw with no cache both take this path. `runCachedQuery` may already have written the spend row.
5. If `outcome.stale && outcome.rows.length > 0`, set `serpNote` to `SERP_BUDGET_NOTE` when `outcome.budgetBlocked` is true, otherwise `SERP_STALE_NOTE`.
6. Fetch every organic URL. A failed rival does not abort the brief. Its card is `{ url, title: fetched.title ?? serpTitle ?? null, wordCount: null, flesch: null, fetchStatus: "failed" }`. An ok rival stores `countWords(visibleText)` and `fleschReadingEase(visibleText)`.
7. Build the skeleton from ok rivals. Word-count sample: ok and `wordCount >= 1`. Flesch sample: those same rivals whose Flesch is not null.
8. Zero organic rows: do not call the completer. Save an incomplete brief, `incompleteReason: "thin_sources"`, `llmError: null`, empty rivals, empty related keywords, targets 1200 and 60 unless the skeleton's PAA path changes only the outline and FAQ. Targets still come from the empty samples, so they stay 1200 and 60.
9. Otherwise call the completer. A throw sets `applied` false, keeps the skeleton, and uses the error message with newlines removed, cut at 300 characters, as `llmError`. A returned value goes through `applyOverlay`.
10. Status is `complete` only when there is at least one organic row, at least three ok rivals, `applied` is true, and `validationFailed` is false. `complete` stores `incompleteReason` null and `llmError` null. Otherwise `incomplete`, and the reason is `thin_sources` when the sources are thin and the overlay was accepted, `llm_failed` when the sources are sufficient and the overlay failed, and `llm_failed_and_thin_sources` when both are true. Zero organic rows are `thin_sources` even though the completer was not called.
11. Insert the brief. Return its id. A second call inserts a second row.

`schemaSuggestion` is `schemaSuggestion(savedFaq)` after the overlay, including the zero-organic skeleton FAQ.

- [ ] **Step 1: Write the failing test**

Append:

```ts
import { generateContentBrief } from "@/lib/content/brief";
import { PROSPECTS_REFUSAL, SERP_BUDGET_NOTE, SERP_STALE_NOTE } from "@/lib/content/copy";

function mockContentClient() {
  return new DataForSeoClient({
    config: { mode: "mock", reason: "explicit" },
    fetchImpl: async () => {
      throw new Error("mock must not fetch");
    },
  });
}

describe("generate content brief", () => {
  it("saves a complete apple pie brief with targets 300 and 80", async () => {
    const stores = createMemoryStores();
    const project = await stores.projects.create({
      name: "Riverbend",
      primaryDomain: "riverbend.example",
      competitorDomains: [],
      monthlyApiBudgetUsd: 40,
    });
    const now = new Date("2026-11-02T15:00:00.000Z");
    const result = await generateContentBrief(
      { stores, client: mockContentClient(), budgetSource: "mock", now },
      { projectId: project.id, keyword: "  Apple   Pie ", market: DEFAULT_MARKET, refresh: false },
    );
    expect(result.error).toBeNull();
    expect(result.serpNote).toBeNull();
    const brief = await stores.content.getBrief(project.id, result.briefId ?? "");
    expect(brief).toMatchObject({
      keyword: "Apple Pie",
      status: "complete",
      incompleteReason: null,
      llmError: null,
      wordCountTarget: 300,
      fleschTarget: 80,
      relatedKeywords: ["pie crust", "apple filling", "baking time", "pie spice"],
      schemaSuggestion: "FAQPage",
    });
    expect(brief?.outline[0]?.h3s).toEqual(["Oven temperature", "Doneness"]);
    expect(brief?.outline).toHaveLength(6);
    expect(brief?.paa).toHaveLength(4);
    expect(brief?.rivals).toHaveLength(10);
    expect(brief?.rivals[0]).toMatchObject({ wordCount: 50, flesch: 87, fetchStatus: "ok" });
    const spend = await stores.spend.list(project.id, 10);
    expect(spend[0]).toMatchObject({ endpoint: "serp.content_top10", source: "mock", costUsd: 0.002, cacheHit: false });

    const again = await generateContentBrief(
      { stores, client: mockContentClient(), budgetSource: "mock", now },
      { projectId: project.id, keyword: "apple pie", market: DEFAULT_MARKET, refresh: false },
    );
    expect(again.briefId).not.toBe(result.briefId);
    expect((await stores.spend.list(project.id, 10)).some((row) => row.cacheHit && row.costUsd === 0)).toBe(true);
  });

  it("keeps the skeleton when the completer throws and the ten fixtures succeed", async () => {
    const stores = createMemoryStores();
    const project = await stores.projects.create({ name: "Riverbend", primaryDomain: "riverbend.example", competitorDomains: [], monthlyApiBudgetUsd: 40 });
    const result = await generateContentBrief(
      {
        stores,
        client: mockContentClient(),
        budgetSource: "mock",
        now: new Date("2026-11-02T15:00:00.000Z"),
        completeBrief: async () => {
          throw new Error("overlay\nfailed");
        },
      },
      { projectId: project.id, keyword: "apple pie", market: DEFAULT_MARKET, refresh: false },
    );
    const brief = await stores.content.getBrief(project.id, result.briefId ?? "");
    expect(brief?.status).toBe("incomplete");
    expect(brief?.incompleteReason).toBe("llm_failed");
    expect(brief?.llmError).toBe("overlay failed");
    expect(brief?.titleTip).toBe("Use the target keyword near the start. Aim for 50–60 characters.");
    expect(brief?.relatedKeywords).toEqual(["pie crust", "apple filling", "baking time", "pie spice"]);
    expect(brief?.wordCountTarget).toBe(300);
    expect(brief?.outline[0]?.h3s).toEqual([]);
  });

  it("marks thin sources when every rival fetch fails", async () => {
    const stores = createMemoryStores();
    const project = await stores.projects.create({ name: "Riverbend", primaryDomain: "riverbend.example", competitorDomains: [], monthlyApiBudgetUsd: 40 });
    const ctx = {
      stores,
      client: mockContentClient(),
      budgetSource: "mock" as const,
      now: new Date("2026-11-02T15:00:00.000Z"),
      fetchRivals: async (urls: string[]) => urls.map((url) => ({ url, fetchStatus: "failed" as const, title: null, h2: [], h3: [], visibleText: "" })),
    };
    const thin = await generateContentBrief(ctx, { projectId: project.id, keyword: "apple pie", market: DEFAULT_MARKET, refresh: true });
    const thinBrief = await stores.content.getBrief(project.id, thin.briefId ?? "");
    expect(thinBrief).toMatchObject({ status: "incomplete", incompleteReason: "thin_sources", wordCountTarget: 1200, fleschTarget: 60 });
    const both = await generateContentBrief(
      { ...ctx, completeBrief: async () => { throw new Error("down"); } },
      { projectId: project.id, keyword: "apple pie", market: DEFAULT_MARKET, refresh: true },
    );
    const bothBrief = await stores.content.getBrief(project.id, both.briefId ?? "");
    expect(bothBrief?.incompleteReason).toBe("llm_failed_and_thin_sources");
  });

  it("inserts nothing when the SERP throws with an empty cache, and continues from cache when one exists", async () => {
    const stores = createMemoryStores();
    const project = await stores.projects.create({ name: "Riverbend", primaryDomain: "riverbend.example", competitorDomains: [], monthlyApiBudgetUsd: 40 });
    const throwing = new DataForSeoClient({
      config: { mode: "live" },
      login: "login",
      password: "password",
      fetchImpl: async () => {
        throw new Error("vendor down");
      },
    });
    const missed = await generateContentBrief(
      { stores, client: throwing, budgetSource: "live", now: new Date("2026-11-02T15:00:00.000Z") },
      { projectId: project.id, keyword: "apple pie", market: DEFAULT_MARKET, refresh: false },
    );
    expect(missed.briefId).toBeNull();
    expect(missed.error).toContain("vendor down");
    expect(await stores.content.listBriefs(project.id, 10)).toEqual([]);

    await generateContentBrief(
      { stores, client: mockContentClient(), budgetSource: "mock", now: new Date("2026-11-02T15:00:00.000Z") },
      { projectId: project.id, keyword: "apple pie", market: DEFAULT_MARKET, refresh: false },
    );
    const stale = await generateContentBrief(
      {
        stores,
        client: throwing,
        budgetSource: "live",
        now: new Date("2026-11-02T16:00:00.000Z"),
        fetchRivals: async (urls: string[]) => fetchRivalPages(urls, { mode: "mock", keyword: "apple pie" }),
        completeBrief: async (input) => mockOverlay(input),
      },
      { projectId: project.id, keyword: "apple pie", market: DEFAULT_MARKET, refresh: true },
    );
    expect(stale.error).toBeNull();
    expect(stale.serpNote).toBe(SERP_STALE_NOTE);
    expect(stale.briefId).toBeTruthy();
  });

  it("saves a thin brief and does not call the completer when the SERP has no organic rows", async () => {
    const stores = createMemoryStores();
    const project = await stores.projects.create({ name: "Riverbend", primaryDomain: "riverbend.example", competitorDomains: [], monthlyApiBudgetUsd: 40 });
    const emptySerp = {
      status_code: 20000,
      cost: 0.002,
      tasks: [{ status_code: 20000, cost: 0.002, result: [{ items: [{ type: "people_also_ask", items: [{ type: "people_also_ask_element", title: "How long do you bake apple pie?" }] }] }] }],
    };
    const client = new DataForSeoClient({
      config: { mode: "live" },
      login: "login",
      password: "password",
      fetchImpl: async () => new Response(JSON.stringify(emptySerp), { status: 200 }),
    });
    let called = false;
    const result = await generateContentBrief(
      {
        stores,
        client,
        budgetSource: "live",
        now: new Date("2026-11-02T15:00:00.000Z"),
        completeBrief: async () => {
          called = true;
          throw new Error("should not run");
        },
      },
      { projectId: project.id, keyword: "apple pie", market: DEFAULT_MARKET, refresh: false },
    );
    expect(called).toBe(false);
    const brief = await stores.content.getBrief(project.id, result.briefId ?? "");
    expect(brief).toMatchObject({ status: "incomplete", incompleteReason: "thin_sources", llmError: null, wordCountTarget: 1200, fleschTarget: 60, relatedKeywords: [], rivals: [] });
    expect(brief?.paa).toEqual(["How long do you bake apple pie?"]);
    expect(brief?.outline.length).toBeGreaterThanOrEqual(4);
  });

  it("refuses Prospects and a missing project without a brief row", async () => {
    const stores = createMemoryStores();
    const prospects = await stores.projects.insertSystemProject({
      systemKey: "prospects",
      name: "Prospects",
      primaryDomain: "prospects.example",
      competitorDomains: [],
      monthlyApiBudgetUsd: 20,
      crawlPageCap: 1,
      gscProperty: null,
    });
    const refused = await generateContentBrief(
      { stores, client: mockContentClient(), budgetSource: "mock", now: new Date("2026-11-02T15:00:00.000Z") },
      { projectId: prospects.id, keyword: "apple pie", market: DEFAULT_MARKET, refresh: false },
    );
    expect(refused).toEqual({ error: PROSPECTS_REFUSAL, briefId: null, serpNote: null });
    expect(await stores.content.listBriefs(prospects.id, 10)).toEqual([]);
    expect(await stores.spend.list(prospects.id, 10)).toEqual([]);
    const missing = await generateContentBrief(
      { stores, client: mockContentClient(), budgetSource: "mock", now: new Date("2026-11-02T15:00:00.000Z") },
      { projectId: randomUUID(), keyword: "apple pie", market: DEFAULT_MARKET, refresh: false },
    );
    expect(missing.error).toBe("Project not found.");
    expect(missing.briefId).toBeNull();
  });

  it("continues from cache when the project is over budget", async () => {
    const stores = createMemoryStores();
    const project = await stores.projects.create({ name: "Riverbend", primaryDomain: "riverbend.example", competitorDomains: [], monthlyApiBudgetUsd: 40 });
    const now = new Date("2026-11-02T15:00:00.000Z");
    await generateContentBrief(
      { stores, client: mockContentClient(), budgetSource: "mock", now },
      { projectId: project.id, keyword: "apple pie", market: DEFAULT_MARKET, refresh: false },
    );
    await stores.projects.update(project.id, { name: project.name, primaryDomain: project.primaryDomain, competitorDomains: [], monthlyApiBudgetUsd: 0 });
    const blocked = await generateContentBrief(
      { stores, client: mockContentClient(), budgetSource: "mock", now },
      { projectId: project.id, keyword: "apple pie", market: DEFAULT_MARKET, refresh: true },
    );
    expect(blocked.error).toBeNull();
    expect(blocked.serpNote).toBe(SERP_BUDGET_NOTE);
    expect(blocked.briefId).toBeTruthy();
  });
});
```

Import `mockOverlay` from `@/lib/content/llm` and `fetchRivalPages` if that import is not already in the test file.

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run tests/content-brief.test.ts -t "generate content brief"`

Expected: FAIL. `@/lib/content/brief` cannot be resolved.

- [ ] **Step 3: Write the orchestrator**

Create `src/lib/content/copy.ts`:

```ts
export const PROSPECTS_REFUSAL = "Content briefs are not available on the Prospects project.";
export const PROJECT_NOT_FOUND = "Project not found.";
export const SERP_STALE_NOTE = "Showing a cached SERP because the latest fetch failed.";
export const SERP_BUDGET_NOTE = "Showing a cached SERP because this run was over the project budget.";
export const KEYWORD_ERROR = "Enter a keyword between 2 and 80 characters.";
export const MARKET_ERROR = "Choose a market.";
export const BRIEF_NOT_FOUND = "Brief not found.";
export const DRAFT_EMPTY = "Paste a draft.";
export const DRAFT_TOO_LONG = "Draft is too long.";
export const TITLE_TOO_LONG = "Title is too long.";
export const META_TOO_LONG = "Meta description is too long.";
export const INCOMPLETE_NOTE = "This brief is incomplete. Targets and outline may be the skeleton.";
export const EMPTY_BRIEFS = "A brief appears here after Generate.";
export const NOT_FETCHED = "Not fetched";
```

Create `src/lib/content/brief.ts` with this implementation. `contentConfigError` returns `config.message` when `config.mode === "misconfigured"`, otherwise null. Clip a thrown completer message with `replace(/\s+/g, " ").slice(0, 300)`. The stored keyword is the collapsed display keyword, not the lowercased task keyword. Rival title is `fetched.title ?? organic.title ?? null`. Do not store `visibleText`. Defaults use `ctx.budgetSource` so a mock run does not call the network when the process env is live:

```ts
import { CACHE_TTL_MS } from "@/lib/cache/ttl";
import { PROSPECTS_REFUSAL, PROJECT_NOT_FOUND, SERP_BUDGET_NOTE, SERP_STALE_NOTE } from "@/lib/content/copy";
import { fetchRivalPages, type FetchedRival } from "@/lib/content/fetch-rivals";
import { applyOverlay, completeContentBrief, type LlmBriefInput } from "@/lib/content/llm";
import { buildSkeleton, schemaSuggestion } from "@/lib/content/skeleton";
import { collapseKeyword, countWords, fleschReadingEase } from "@/lib/content/text";
import { estimateContentSerp } from "@/lib/cost/estimates";
import { DataForSeoClient } from "@/lib/dataforseo/client";
import type { DataForSeoConfig } from "@/lib/dataforseo/config";
import { normalizeContentSerp } from "@/lib/dataforseo/normalize";
import { contentSerpTask } from "@/lib/dataforseo/tasks";
import type { ContentOrganicRow } from "@/lib/dataforseo/types";
import type { Market } from "@/lib/markets";
import { runCachedQuery } from "@/lib/research/run-query";
import type { Stores } from "@/lib/store/types";

export function contentConfigError(config: DataForSeoConfig): string | null {
  return config.mode === "misconfigured" ? config.message : null;
}

export async function generateContentBrief(
  ctx: {
    stores: Stores;
    client: DataForSeoClient;
    budgetSource: "live" | "mock";
    now?: Date;
    fetchRivals?: (urls: string[]) => Promise<FetchedRival[]>;
    completeBrief?: (input: LlmBriefInput) => Promise<unknown>;
  },
  input: { projectId: string; keyword: string; market: Market; refresh: boolean },
): Promise<{ error: string | null; briefId: string | null; serpNote: string | null }> {
  const project = await ctx.stores.projects.get(input.projectId);
  if (!project) return { error: PROJECT_NOT_FOUND, briefId: null, serpNote: null };
  if (project.systemKey !== null) return { error: PROSPECTS_REFUSAL, briefId: null, serpNote: null };
  const keyword = collapseKeyword(input.keyword);
  const task = contentSerpTask({ keyword, market: input.market });
  const now = ctx.now ?? new Date();
  const outcome = await runCachedQuery<ContentOrganicRow>({
    stores: ctx.stores,
    projectId: project.id,
    endpoint: "serp.content_top10",
    params: task,
    ttlMs: CACHE_TTL_MS["serp.content_top10"],
    estimateUsd: estimateContentSerp(),
    budgetSource: ctx.budgetSource,
    refresh: input.refresh,
    now,
    fetchVendor: async () => {
      const raw = await ctx.client.serpContentTop10(task);
      const normalized = normalizeContentSerp(raw);
      return { raw, rows: normalized.rows, meta: normalized.meta, costUsd: normalized.costUsd, dataSource: ctx.budgetSource };
    },
  });
  if (outcome.error && outcome.rows.length === 0) return { error: outcome.error, briefId: null, serpNote: null };
  const serpNote = outcome.stale && outcome.rows.length > 0 ? (outcome.budgetBlocked ? SERP_BUDGET_NOTE : SERP_STALE_NOTE) : null;
  const paa = outcome.meta.paa ?? [];
  const fetchRivals = ctx.fetchRivals ?? ((urls: string[]) => fetchRivalPages(urls, { mode: ctx.budgetSource, keyword }));
  const fetched = outcome.rows.length === 0 ? [] : await fetchRivals(outcome.rows.map((row) => row.url));
  const rivals = outcome.rows.map((row, index) => {
    const page = fetched[index] ?? { url: row.url, fetchStatus: "failed" as const, title: null, h2: [], h3: [], visibleText: "" };
    if (page.fetchStatus !== "ok") return { url: row.url, title: page.title ?? row.title ?? null, wordCount: null, flesch: null, fetchStatus: "failed" as const };
    return { url: row.url, title: page.title ?? row.title ?? null, wordCount: countWords(page.visibleText).length, flesch: fleschReadingEase(page.visibleText), fetchStatus: "ok" as const, page };
  });
  const okPages = rivals.flatMap((rival) => ("page" in rival && rival.page ? [rival.page] : []));
  const counted = okPages.filter((page) => countWords(page.visibleText).length >= 1);
  const skeleton = buildSkeleton({
    keyword,
    paa,
    pages: okPages.map((page) => ({ title: page.title, h2: page.h2, h3: page.h3 })),
    wordCounts: counted.map((page) => countWords(page.visibleText).length),
    fleschScores: counted.map((page) => fleschReadingEase(page.visibleText)).filter((score): score is number => score !== null),
  });
  const cards = rivals.map(({ url, title, wordCount, flesch, fetchStatus }) => ({ url, title, wordCount, flesch, fetchStatus }));
  let relatedKeywords = skeleton.relatedKeywords;
  let outline = skeleton.outline;
  let entities = skeleton.entities;
  let faq = skeleton.faq;
  let titleTip = skeleton.titleTip;
  let metaTip = skeleton.metaTip;
  let llmError: string | null = null;
  let applied = false;
  let validationFailed = true;
  if (outcome.rows.length > 0) {
    const completeBrief = ctx.completeBrief ?? ((payload: LlmBriefInput) => completeContentBrief(payload, { ...process.env, DATAFORSEO_MODE: ctx.budgetSource === "live" ? "live" : "mock" }));
    try {
      const raw = await completeBrief({ keyword, paa, rivals: fetched.map((page) => ({ url: page.url, title: page.title, h2: page.h2, h3: page.h3 })), skeleton });
      const overlay = applyOverlay(keyword, skeleton, raw);
      relatedKeywords = overlay.relatedKeywords;
      outline = overlay.outline;
      entities = overlay.entities;
      faq = overlay.faq;
      titleTip = overlay.titleTip;
      metaTip = overlay.metaTip;
      llmError = overlay.llmError;
      applied = overlay.applied;
      validationFailed = overlay.validationFailed;
    } catch (error) {
      const message = error instanceof Error ? error.message : "LLM request failed.";
      llmError = message.replace(/\s+/g, " ").slice(0, 300);
      applied = false;
      validationFailed = true;
    }
  }
  const okCount = cards.filter((card) => card.fetchStatus === "ok").length;
  const thin = outcome.rows.length === 0 || okCount < 3;
  const overlayFailed = !applied || validationFailed;
  const status = !thin && !overlayFailed ? "complete" : "incomplete";
  let incompleteReason: "thin_sources" | "llm_failed" | "llm_failed_and_thin_sources" | null =
    status === "complete" ? null : thin && overlayFailed ? "llm_failed_and_thin_sources" : thin ? "thin_sources" : "llm_failed";
  if (outcome.rows.length === 0) {
    incompleteReason = "thin_sources";
    llmError = null;
  }
  const saved = await ctx.stores.content.insertBrief({
    projectId: project.id,
    keyword,
    locationCode: input.market.locationCode,
    languageCode: input.market.languageCode,
    device: "desktop",
    status,
    incompleteReason,
    wordCountTarget: skeleton.wordCountTarget,
    fleschTarget: skeleton.fleschTarget,
    relatedKeywords,
    outline,
    paa,
    entities,
    faq,
    schemaSuggestion: schemaSuggestion(faq),
    rivals: cards,
    titleTip,
    metaTip,
    llmError: status === "complete" ? null : llmError,
    createdAt: now,
  });
  return { error: null, briefId: saved.id, serpNote };
}
```

The code block already forces zero organic rows to `thin_sources` and `llmError` null. That case skips `fetchRivals` and `completeBrief`. `buildSkeleton` still receives the PAA list. A complete brief stores `llmError` null.

- [ ] **Step 4: Run the test to verify it passes**

Run: `npx vitest run tests/content-brief.test.ts -t "generate content brief"`

Expected: PASS. 7 tests. The cold mock spend row is `source: "mock"` and `costUsd: 0.002`. The second generate is a cache hit at `$0` and still a new brief id.

- [ ] **Step 5: Commit**

```bash
git add src/lib/content/copy.ts src/lib/content/brief.ts tests/content-brief.test.ts
git commit -m "feat: generate a content brief from the cached SERP"
```

---

### Task 8: Score a pasted draft

**Files:**
- Create: `src/lib/content/score.ts`
- Test: `tests/content-brief.test.ts`

**Interfaces:**
- Consumes: `countWords`, `countSyllables`, `fleschReadingEase`, `ContentBrief`, `ContentStore`, the copy constants from Task 7.
- Produces:
  - `scoreDraft(brief: Pick<ContentBrief, "keyword" | "relatedKeywords" | "wordCountTarget" | "fleschTarget">, draft: { title: string; meta: string; body: string }): { overall: number; seoScore: number; readabilityScore: number; stuffing: boolean; stuffingTerm: string | null; breakdown: ContentScoreBreakdown }`
  - `saveDraftScore(stores: Stores, input: { projectId: string; briefId: string; title: string; meta: string; body: string; now?: Date }): Promise<{ error: string | null; scoreId: string | null }>`

`scoreDraft` does not take a fetch implementation, a DataForSEO client, or an LLM client. It does not read `DATAFORSEO_MODE`. It does not write `api_spend`.

After trim, `saveDraftScore` rejects a title longer than 120 with `TITLE_TOO_LONG`, a meta longer than 200 with `META_TOO_LONG`, an empty body with `DRAFT_EMPTY` (`Paste a draft.`), and a body longer than 80_000 with `DRAFT_TOO_LONG` (`Draft is too long.`). No score row in those cases. A missing brief, or a brief from another project, returns `BRIEF_NOT_FOUND` and writes nothing. An incomplete brief can be scored.

A term matches the case-insensitive regex `\b${escaped}\b`. Terms are the target keyword plus `relatedKeywords`, in that order. `termCount` is that length. `coverageRatio = coveredCount / termCount`. Coverage and stuffing read the body only.

Stuffing, first match wins:

1. `draftWords === 0`: multiplier `0.85`, term is the target keyword.
2. Target density `occurrences × keywordWordCount / draftWords > 0.03`: warning, term is the target, multiplier `0.85`.
3. Else the first related term, in list order, with density `occurrences × termWordCount / draftWords > 0.04`: warning, that term, multiplier `0.85`.
4. Else multiplier `1` and no warning.

`keywordWordCount` is `countWords(keyword).length`. `termWordCount` is `countWords(term).length`.

```text
seo = Math.round(coverageRatio × 100 × multiplier)
fleschPoints = 100 when draft Flesch is not null and the absolute difference from the target is under 10. Otherwise max(0, 100 − 5 × abs(draftFlesch − target)). A null draft Flesch scores 0.
lengthPoints = 100 when draftWords / wordCountTarget is from 0.80 through 1.20 inclusive. Below 0.80, max(0, 100 − (0.80 − ratio) × 100). Above 1.20, max(0, 100 − (ratio − 1.20) × 100). Do not round lengthPoints before the weighted sum.
titlePoints is the sum of: title non-empty 30, title matches the target 30, title length 50–60 inclusive 20, meta non-empty 10, meta length 140–160 inclusive 5, meta matches the target 5.
readability = Math.round(0.5 × fleschPoints + 0.3 × lengthPoints + 0.2 × titlePoints)
overall = Math.round(0.6 × seo + 0.4 × readability)
```

The full-credit Flesch band is a difference under 10. A difference of exactly 10 uses the linear formula. The coverage draft is 90 versus a target of 80, so `fleschPoints` is 50.

`saveDraftScore` scores the full trimmed body, then `insertScore` stores the 20_000-character cut.

- [ ] **Step 1: Write the failing test**

Append:

```ts
import { saveDraftScore, scoreDraft } from "@/lib/content/score";

function appleBrief() {
  return {
    keyword: "apple pie",
    relatedKeywords: ["pie crust", "apple filling", "baking time", "pie spice"],
    wordCountTarget: 300,
    fleschTarget: 80,
  };
}

function coverageBody(): string {
  const base = "Bakers bake apple pie with a pie crust and apple filling while the baking time and pie spice stay in balance.";
  const filler = "Warm fruit and a tender crust make a calm dessert for a weeknight table.";
  return [base, ...Array.from({ length: 20 }, () => filler)].join(" ");
}

describe("draft score", () => {
  it("scores the coverage draft at 88 and the stuffing draft at 13", () => {
    const title = "Apple pie recipe for a flaky homemade crust";
    const meta = "Apple pie with a flaky pie crust, thick apple filling, careful baking time, and warm pie spice. Slice it after the juices set and serve it the same day.";
    expect(title).toHaveLength(43);
    expect(meta).toHaveLength(152);
    const coverage = scoreDraft(appleBrief(), { title, meta, body: coverageBody() });
    expect(coverage.breakdown.draftWords).toBe(301);
    expect(coverage.breakdown.draftFlesch).toBe(90);
    expect(coverage.breakdown.fleschPoints).toBe(50);
    expect(coverage.breakdown.lengthPoints).toBe(100);
    expect(coverage.breakdown.titlePoints).toBe(80);
    expect(coverage).toMatchObject({ overall: 88, seoScore: 100, readabilityScore: 71, stuffing: false, stuffingTerm: null });
    expect(coverage.breakdown.covered).toEqual(["apple pie", "pie crust", "apple filling", "baking time", "pie spice"]);
    expect(coverage.breakdown.missing).toEqual([]);

    const stuffing = scoreDraft(appleBrief(), { title: "", meta: "", body: Array.from({ length: 10 }, () => "apple pie").join(" ") });
    expect(stuffing.breakdown.draftWords).toBe(20);
    expect(stuffing.breakdown.draftFlesch).toBe(100);
    expect(stuffing).toMatchObject({ overall: 13, seoScore: 17, readabilityScore: 8, stuffing: true, stuffingTerm: "apple pie" });
    expect(stuffing.breakdown.covered).toEqual(["apple pie"]);
    expect(stuffing.breakdown.missing).toEqual(["pie crust", "apple filling", "baking time", "pie spice"]);
  });

  it("stores 20,000 characters and scores a term that the stored text does not contain", async () => {
    const stores = createMemoryStores();
    const project = await stores.projects.create({ name: "Riverbend", primaryDomain: "riverbend.example", competitorDomains: [], monthlyApiBudgetUsd: 40 });
    const brief = await stores.content.insertBrief({
      projectId: project.id,
      keyword: "qq",
      locationCode: 2840,
      languageCode: "en",
      device: "desktop",
      status: "incomplete",
      incompleteReason: "thin_sources",
      wordCountTarget: 1200,
      fleschTarget: 60,
      relatedKeywords: [],
      outline: [],
      paa: [],
      entities: [],
      faq: [],
      schemaSuggestion: "none",
      rivals: [],
      titleTip: "tip",
      metaTip: "meta",
      llmError: null,
      createdAt: new Date("2026-11-02T12:00:00.000Z"),
    });
    const body = `${"n".repeat(19_998)} qq`;
    expect(body).toHaveLength(20_001);
    const fetchImpl = globalThis.fetch;
    globalThis.fetch = async () => {
      throw new Error("score must not fetch");
    };
    process.env.DATAFORSEO_MODE = "live";
    try {
      const saved = await saveDraftScore(stores, { projectId: project.id, briefId: brief.id, title: "qq", meta: "", body, now: new Date("2026-11-02T12:01:00.000Z") });
      expect(saved.error).toBeNull();
      const score = (await stores.content.listScores(project.id, brief.id, 10))[0];
      expect(score?.draftChars).toBe(20_001);
      expect(score?.draftTruncated).toBe(true);
      expect(score?.draftText).toHaveLength(20_000);
      expect(score?.draftText.includes("qq")).toBe(false);
      expect(score?.breakdown.covered).toContain("qq");
      expect(await stores.spend.list(project.id, 20)).toEqual([]);
    } finally {
      globalThis.fetch = fetchImpl;
    }
    const empty = await saveDraftScore(stores, { projectId: project.id, briefId: brief.id, title: "", meta: "", body: "   " });
    const huge = await saveDraftScore(stores, { projectId: project.id, briefId: brief.id, title: "", meta: "", body: "a".repeat(80_001) });
    expect(empty.error).toBe("Paste a draft.");
    expect(huge.error).toBe("Draft is too long.");
    expect(await stores.content.listScores(project.id, brief.id, 10)).toHaveLength(1);
    const other = await stores.projects.create({ name: "Other", primaryDomain: "other.example", competitorDomains: [], monthlyApiBudgetUsd: 40 });
    const foreign = await saveDraftScore(stores, { projectId: other.id, briefId: brief.id, title: "", meta: "", body: "qq" });
    expect(foreign).toEqual({ error: "Brief not found.", scoreId: null });
  });
});
```

The live-mode assertion sets `DATAFORSEO_MODE` for the duration of the call and restores `fetch`. `saveDraftScore` must not call `fetch` and must not record spend. Restore `DATAFORSEO_MODE` to `mock` in the `finally` block as well: `process.env.DATAFORSEO_MODE = "mock"`. Add that line next to the `fetch` restore so later tests still see mock mode.

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run tests/content-brief.test.ts -t "draft score"`

Expected: FAIL. `@/lib/content/score` cannot be resolved.

- [ ] **Step 3: Write the scorer**

Create `src/lib/content/score.ts`.

```ts
import { countSyllables, countWords, fleschReadingEase } from "@/lib/content/text";
import { BRIEF_NOT_FOUND, DRAFT_EMPTY, DRAFT_TOO_LONG, META_TOO_LONG, TITLE_TOO_LONG } from "@/lib/content/copy";
import type { ContentBrief, ContentScoreBreakdown } from "@/lib/content/types";
import type { Stores } from "@/lib/store/types";

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function occurrences(text: string, term: string): number {
  return [...text.matchAll(new RegExp(`\\b${escapeRegExp(term)}\\b`, "gi"))].length;
}

export function scoreDraft(
  brief: Pick<ContentBrief, "keyword" | "relatedKeywords" | "wordCountTarget" | "fleschTarget">,
  draft: { title: string; meta: string; body: string },
): { overall: number; seoScore: number; readabilityScore: number; stuffing: boolean; stuffingTerm: string | null; breakdown: ContentScoreBreakdown } {
  const terms = [brief.keyword, ...brief.relatedKeywords];
  const termCount = Math.max(1, terms.length);
  const covered = terms.filter((term) => occurrences(draft.body, term) > 0);
  const missing = terms.filter((term) => !covered.includes(term));
  const words = countWords(draft.body);
  const draftWords = words.length;
  const draftFlesch = fleschReadingEase(draft.body);
  let multiplier = 1;
  let stuffingTerm: string | null = null;
  if (draftWords === 0) {
    multiplier = 0.85;
    stuffingTerm = brief.keyword;
  } else {
    const targetWords = Math.max(1, countWords(brief.keyword).length);
    if ((occurrences(draft.body, brief.keyword) * targetWords) / draftWords > 0.03) {
      multiplier = 0.85;
      stuffingTerm = brief.keyword;
    } else {
      for (const term of brief.relatedKeywords) {
        const termWords = Math.max(1, countWords(term).length);
        if ((occurrences(draft.body, term) * termWords) / draftWords > 0.04) {
          multiplier = 0.85;
          stuffingTerm = term;
          break;
        }
      }
    }
  }
  const seoScore = Math.round((covered.length / termCount) * 100 * multiplier);
  const fleschPoints = draftFlesch === null ? 0 : Math.abs(draftFlesch - brief.fleschTarget) < 10 ? 100 : Math.max(0, 100 - 5 * Math.abs(draftFlesch - brief.fleschTarget));
  const ratio = brief.wordCountTarget === 0 ? 0 : draftWords / brief.wordCountTarget;
  const lengthPoints = ratio >= 0.8 && ratio <= 1.2 ? 100 : ratio < 0.8 ? Math.max(0, 100 - (0.8 - ratio) * 100) : Math.max(0, 100 - (ratio - 1.2) * 100);
  const checks = {
    titlePresent: draft.title.length > 0,
    titleHasKeyword: occurrences(draft.title, brief.keyword) > 0,
    titleLengthInRange: draft.title.length >= 50 && draft.title.length <= 60,
    metaPresent: draft.meta.length > 0,
    metaLengthInRange: draft.meta.length >= 140 && draft.meta.length <= 160,
    metaHasKeyword: occurrences(draft.meta, brief.keyword) > 0,
  };
  const titlePoints = (checks.titlePresent ? 30 : 0) + (checks.titleHasKeyword ? 30 : 0) + (checks.titleLengthInRange ? 20 : 0) + (checks.metaPresent ? 10 : 0) + (checks.metaLengthInRange ? 5 : 0) + (checks.metaHasKeyword ? 5 : 0);
  const readabilityScore = Math.round(0.5 * fleschPoints + 0.3 * lengthPoints + 0.2 * titlePoints);
  const overall = Math.round(0.6 * seoScore + 0.4 * readabilityScore);
  return {
    overall,
    seoScore,
    readabilityScore,
    stuffing: stuffingTerm !== null,
    stuffingTerm,
    breakdown: {
      covered,
      missing,
      termCount,
      draftWords,
      draftFlesch,
      fleschPoints,
      lengthPoints,
      titlePoints,
      titleLength: draft.title.length,
      metaLength: draft.meta.length,
      checks,
    },
  };
}

export async function saveDraftScore(
  stores: Stores,
  input: { projectId: string; briefId: string; title: string; meta: string; body: string; now?: Date },
): Promise<{ error: string | null; scoreId: string | null }> {
  const title = input.title.trim();
  const meta = input.meta.trim();
  const body = input.body.trim();
  if (title.length > 120) return { error: TITLE_TOO_LONG, scoreId: null };
  if (meta.length > 200) return { error: META_TOO_LONG, scoreId: null };
  if (body.length === 0) return { error: DRAFT_EMPTY, scoreId: null };
  if (body.length > 80_000) return { error: DRAFT_TOO_LONG, scoreId: null };
  const brief = await stores.content.getBrief(input.projectId, input.briefId);
  if (!brief) return { error: BRIEF_NOT_FOUND, scoreId: null };
  const scored = scoreDraft(brief, { title, meta, body });
  const saved = await stores.content.insertScore({
    projectId: input.projectId,
    briefId: brief.id,
    title,
    metaDescription: meta,
    body,
    overall: scored.overall,
    seoScore: scored.seoScore,
    readabilityScore: scored.readabilityScore,
    stuffing: scored.stuffing,
    stuffingTerm: scored.stuffingTerm,
    breakdown: scored.breakdown,
    createdAt: input.now ?? new Date(),
  });
  return { error: null, scoreId: saved.id };
}
```

`countSyllables` is imported and unused. Delete that import. Do not import `DataForSeoClient`, `resolveDataForSeoConfig`, or the spend store's `record` method.

- [ ] **Step 4: Run the test to verify it passes**

Run: `npx vitest run tests/content-brief.test.ts -t "draft score"`

Expected: PASS. Coverage overall is 88. Stuffing overall is 13, SEO 17, readability 8, stuffing term `apple pie`. The 20_001 character body stores 20_000 characters and the score's `covered` list still contains `qq`.

- [ ] **Step 5: Commit**

```bash
git add src/lib/content/score.ts tests/content-brief.test.ts
git commit -m "feat: score a pasted draft against the saved brief"
```

---

### Task 9: Content page

**Files:**
- Create: `src/lib/content/view.ts`
- Create: `src/app/actions/content.ts`
- Create: `src/components/content-brief.tsx`
- Create: `src/app/projects/[projectId]/content/page.tsx`
- Modify: `src/components/project-nav.tsx`
- Modify: `.env.example` (append only)
- Test: `tests/content-brief.test.ts`

**Interfaces:**
- Consumes: `generateContentBrief`, `contentConfigError`, `saveDraftScore`, `collapseKeyword`, `parseMarket`, `MarketFields`, `RunButton`, `domainMarket`, `marketLabel`, `formatTimestamp`, the copy constants.
- Produces:
  - `selectBrief<T extends { id: string }>(briefs: T[], briefId: string | undefined): T | null` — the brief whose id equals `briefId` when that brief is in the list, otherwise the first brief, otherwise null.
  - `schemaLine(suggestion: "FAQPage" | "none"): string` — `Suggest FAQPage schema for the questions below.` or `No FAQ schema. Fewer than two questions.`
  - `stuffingNote(term: string): string` — `Stuffing warning for ${term}.`
  - `generateContentBriefAction(prev: GenerateState, formData: FormData): Promise<GenerateState>` with `GenerateState = { error: string | null; briefId: string | null; serpNote: string | null }`
  - `scoreContentDraftAction(prev: ScoreState, formData: FormData): Promise<ScoreState>` with `ScoreState = { error: string | null; scoreId: string | null }`
  - The page at `src/app/projects/[projectId]/content/page.tsx` exports `maxDuration = 60`.

The page does not render a second project header. `src/app/projects/[projectId]/layout.tsx` already renders `PageHeader`. Do not add rules to `src/app/globals.css`. Do not use `.meter.is-over`. Do not pass DataForSEO credentials, `CONTENT_LLM_API_KEY`, or `SCHEDULE_SECRET` into the client component.

- [ ] **Step 1: Write the failing test**

Append:

```ts
import { readFileSync } from "node:fs";
import { schemaLine, selectBrief, stuffingNote } from "@/lib/content/view";

describe("content page selection", () => {
  it("selects the requested brief when it belongs to the list", () => {
    const briefs = [{ id: "new" }, { id: "old" }];
    expect(selectBrief(briefs, "old")?.id).toBe("old");
    expect(selectBrief(briefs, "missing")?.id).toBe("new");
    expect(selectBrief([], "old")).toBeNull();
    expect(schemaLine("FAQPage")).toBe("Suggest FAQPage schema for the questions below.");
    expect(schemaLine("none")).toBe("No FAQ schema. Fewer than two questions.");
    expect(stuffingNote("apple pie")).toBe("Stuffing warning for apple pie.");
  });

  it("keeps DATAFORSEO_MODE=mock in the example env and names the LLM settings", () => {
    const example = readFileSync(".env.example", "utf8");
    expect(example).toMatch(/^DATAFORSEO_MODE=mock$/m);
    expect(example).toContain("CONTENT_LLM_BASE_URL");
    expect(example).toContain("CONTENT_LLM_MODEL");
    expect(example).toContain("CONTENT_LLM_API_KEY");
    expect(example).not.toContain("NEXT_PUBLIC_CONTENT_LLM");
  });
});
```

`readFileSync` is already imported in this test file from Task 3. Do not import it twice.

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run tests/content-brief.test.ts -t "content page selection"`

Expected: FAIL. `@/lib/content/view` cannot be resolved. The env assertion also fails until `.env.example` names the three LLM variables.

- [ ] **Step 3: Write the view helpers, the actions, the nav, the page, and the example env lines**

Create `src/lib/content/view.ts`:

```ts
export function selectBrief<T extends { id: string }>(briefs: T[], briefId: string | undefined): T | null {
  if (briefId) {
    const match = briefs.find((brief) => brief.id === briefId);
    if (match) return match;
  }
  return briefs[0] ?? null;
}

export function schemaLine(suggestion: "FAQPage" | "none"): string {
  return suggestion === "FAQPage" ? "Suggest FAQPage schema for the questions below." : "No FAQ schema. Fewer than two questions.";
}

export function stuffingNote(term: string): string {
  return `Stuffing warning for ${term}.`;
}
```

Create `src/app/actions/content.ts`:

```ts
"use server";

import { revalidatePath } from "next/cache";
import { contentConfigError, generateContentBrief } from "@/lib/content/brief";
import { KEYWORD_ERROR, MARKET_ERROR, PROJECT_NOT_FOUND, PROSPECTS_REFUSAL } from "@/lib/content/copy";
import { saveDraftScore } from "@/lib/content/score";
import { collapseKeyword } from "@/lib/content/text";
import { parseMarket } from "@/lib/markets";
import { getRuntime, isUuid } from "@/server/runtime";

export type GenerateState = { error: string | null; briefId: string | null; serpNote: string | null };
export type ScoreState = { error: string | null; scoreId: string | null };

export async function generateContentBriefAction(_prev: GenerateState, formData: FormData): Promise<GenerateState> {
  const projectId = String(formData.get("projectId") ?? "");
  if (!isUuid(projectId)) return { error: PROJECT_NOT_FOUND, briefId: null, serpNote: null };
  const runtime = getRuntime();
  const project = await runtime.stores.projects.get(projectId);
  if (!project) return { error: PROJECT_NOT_FOUND, briefId: null, serpNote: null };
  if (project.systemKey !== null) return { error: PROSPECTS_REFUSAL, briefId: null, serpNote: null };
  const configError = contentConfigError(runtime.config);
  if (configError) return { error: configError, briefId: null, serpNote: null };
  const keyword = collapseKeyword(String(formData.get("keyword") ?? ""));
  if (keyword.length < 2 || keyword.length > 80) return { error: KEYWORD_ERROR, briefId: null, serpNote: null };
  const market = parseMarket(String(formData.get("market") ?? ""));
  if (!market) return { error: MARKET_ERROR, briefId: null, serpNote: null };
  const result = await generateContentBrief(
    { stores: runtime.stores, client: runtime.client, budgetSource: runtime.budgetSource },
    { projectId: project.id, keyword, market, refresh: formData.get("refresh") === "on" },
  );
  revalidatePath(`/projects/${project.id}/content`);
  return result;
}

export async function scoreContentDraftAction(_prev: ScoreState, formData: FormData): Promise<ScoreState> {
  const projectId = String(formData.get("projectId") ?? "");
  if (!isUuid(projectId)) return { error: PROJECT_NOT_FOUND, scoreId: null };
  const runtime = getRuntime();
  const project = await runtime.stores.projects.get(projectId);
  if (!project) return { error: PROJECT_NOT_FOUND, scoreId: null };
  if (project.systemKey !== null) return { error: PROSPECTS_REFUSAL, scoreId: null };
  const result = await saveDraftScore(runtime.stores, {
    projectId: project.id,
    briefId: String(formData.get("briefId") ?? ""),
    title: String(formData.get("title") ?? ""),
    meta: String(formData.get("meta") ?? ""),
    body: String(formData.get("body") ?? ""),
  });
  revalidatePath(`/projects/${project.id}/content`);
  return result;
}
```

`scoreContentDraftAction` does not call `getRuntime().client`, `runCachedQuery`, or `contentConfigError`. A misconfigured DataForSEO mode does not block scoring.

In `src/components/project-nav.tsx`, add `{ href: "/content", label: "Content" }` after Competitors. Include `` pathname === `${base}/content` `` in the `research` boolean so the Content page keeps the Research subtabs.

Create `src/app/projects/[projectId]/content/page.tsx`:

```tsx
import { notFound } from "next/navigation";
import { domainMarket } from "@/app/actions/domain";
import { ContentBriefWorkspace } from "@/components/content-brief";
import { selectBrief } from "@/lib/content/view";
import { marketKey } from "@/lib/markets";
import { loadProject } from "@/server/loaders";
import { getRuntime, isUuid } from "@/server/runtime";

export const metadata = { title: "Content" };
export const maxDuration = 60;

export default async function ContentPage({
  params,
  searchParams,
}: {
  params: Promise<{ projectId: string }>;
  searchParams: Promise<{ brief?: string }>;
}) {
  const { projectId } = await params;
  const query = await searchParams;
  if (!isUuid(projectId)) notFound();
  const project = await loadProject(projectId);
  if (!project) notFound();
  const runtime = getRuntime();
  const briefs = await runtime.stores.content.listBriefs(project.id, 20);
  const selected = selectBrief(briefs, query.brief);
  const scores = selected ? await runtime.stores.content.listScores(project.id, selected.id, 10) : [];
  const market = await domainMarket(project);
  return (
    <ContentBriefWorkspace
      projectId={project.id}
      marketKey={marketKey(market)}
      briefs={briefs.map((brief) => ({
        id: brief.id,
        keyword: brief.keyword,
        locationCode: brief.locationCode,
        languageCode: brief.languageCode,
        status: brief.status,
        createdAt: brief.createdAt.toISOString(),
      }))}
      selected={selected ? { ...selected, createdAt: selected.createdAt.toISOString() } : null}
      scores={scores.map((score) => ({ ...score, createdAt: score.createdAt.toISOString() }))}
    />
  );
}
```

Create `src/components/content-brief.tsx` as a client component. Two sections. Generate: keyword input `name="keyword"`, hidden `projectId`, `MarketFields` with `initialMarket={marketKey}` (that control already posts `market` and `refresh`), and `RunButton` labeled `Generate`. Errors use `alert alert-error`. `serpNote` uses `alert alert-note`. Neither replaces the brief list.

Saved briefs: up to the twenty rows passed in. Each row is a link to `?brief=` that shows the keyword, `marketLabel(locationCode, languageCode)`, a `badge badge-ok` or `badge badge-neutral` for complete or incomplete, and `formatTimestamp(createdAt)`. The selected id uses `aria-current="page"`. The open brief shows related terms as `badge` elements, both targets, the outline as a nested list, PAA, entities, the FAQ, `schemaLine(schemaSuggestion)`, the title tip, the meta tip, and one `card` per rival. A failed rival card includes the text `Not fetched`. When `selected` is null, render `<p className="empty">A brief appears here after Generate.</p>`. When `selected.status === "incomplete"`, render `<p className="alert alert-note">This brief is incomplete. Targets and outline may be the skeleton.</p>`.

Paste score: inputs `title`, `meta`, and `body`, hidden `projectId` and `briefId`. The submit button is disabled when `pending` is true or `selected` is null. The newest score, `scores[0]`, shows the overall integer, a `meter` whose inner `span` width is `` `${overall}%` `` as an inline style, the SEO integer, the Readability integer, `stuffingNote(stuffingTerm)` inside `alert alert-note` when `stuffing` is true, covered and missing terms, draft Flesch versus the target, draft words versus the target, and the six checks as the text `Pass` or `Fail`. Under that, a `data-table` of the scores with columns Overall, SEO, Readability, and Time. Do not put `is-over` on the meter.

Append these lines to `.env.example`. Do not edit the `DATAFORSEO_MODE=mock` line or any other existing line.

```text
# Content brief LLM. Server-side only. Never prefix with NEXT_PUBLIC_.
# Mock mode does not read the key and does not call the host.
# CONTENT_LLM_BASE_URL=https://api.openai.com/v1
# CONTENT_LLM_MODEL=gpt-4.1-mini
# CONTENT_LLM_API_KEY=
```

Create `src/components/content-brief.tsx` with this component. Dates are ISO strings. Do not add a project title. The layout header is already on the page.

```tsx
"use client";

import { useActionState } from "react";
import { generateContentBriefAction, scoreContentDraftAction, type GenerateState, type ScoreState } from "@/app/actions/content";
import { MarketFields, RunButton } from "@/components/market-fields";
import { EMPTY_BRIEFS, INCOMPLETE_NOTE, NOT_FETCHED } from "@/lib/content/copy";
import { schemaLine, stuffingNote } from "@/lib/content/view";
import type { ContentFaqItem, ContentOutlineItem, ContentRivalCard, ContentScoreBreakdown } from "@/lib/content/types";
import { formatTimestamp } from "@/lib/format";
import { marketLabel } from "@/lib/markets";

type BriefRow = { id: string; keyword: string; locationCode: number; languageCode: string; status: "complete" | "incomplete"; createdAt: string };
type OpenBrief = BriefRow & {
  wordCountTarget: number;
  fleschTarget: number;
  relatedKeywords: string[];
  outline: ContentOutlineItem[];
  paa: string[];
  entities: string[];
  faq: ContentFaqItem[];
  schemaSuggestion: "FAQPage" | "none";
  rivals: ContentRivalCard[];
  titleTip: string;
  metaTip: string;
};
type ScoreRow = {
  id: string;
  overall: number;
  seoScore: number;
  readabilityScore: number;
  stuffing: boolean;
  stuffingTerm: string | null;
  breakdown: ContentScoreBreakdown;
  createdAt: string;
};

const emptyGenerate: GenerateState = { error: null, briefId: null, serpNote: null };
const emptyScore: ScoreState = { error: null, scoreId: null };

function checkLabel(ok: boolean): string {
  return ok ? "Pass" : "Fail";
}

export function ContentBriefWorkspace({
  projectId,
  marketKey,
  briefs,
  selected,
  scores,
}: {
  projectId: string;
  marketKey: string;
  briefs: BriefRow[];
  selected: OpenBrief | null;
  scores: ScoreRow[];
}) {
  const [generated, generate, generating] = useActionState(generateContentBriefAction, emptyGenerate);
  const [scored, score, scoring] = useActionState(scoreContentDraftAction, emptyScore);
  const latest = scores[0] ?? null;
  return (
    <div className="space-y-8">
      <form action={generate} className="space-y-3">
        <h2 className="section-title">Generate</h2>
        <input type="hidden" name="projectId" value={projectId} />
        <label className="block text-sm">
          <span className="label">Keyword</span>
          <input name="keyword" className="input max-w-md" placeholder="apple pie" />
        </label>
        <MarketFields initialMarket={marketKey} />
        <RunButton pending={generating} label="Generate" />
        {generated.error ? <p role="alert" className="alert alert-error">{generated.error}</p> : null}
        {generated.serpNote ? <p className="alert alert-note">{generated.serpNote}</p> : null}
      </form>

      <section className="space-y-4">
        <h2 className="section-title">Saved briefs</h2>
        {briefs.length === 0 ? <p className="empty">{EMPTY_BRIEFS}</p> : null}
        <ul className="space-y-2">
          {briefs.map((brief) => (
            <li key={brief.id}>
              <a href={`/projects/${projectId}/content?brief=${brief.id}`} className="link" aria-current={brief.id === selected?.id ? "page" : undefined}>
                {brief.keyword}
              </a>{" "}
              <span>{marketLabel(brief.locationCode, brief.languageCode)}</span>{" "}
              <span className={brief.status === "complete" ? "badge badge-ok" : "badge badge-neutral"}>{brief.status}</span>{" "}
              <span>{formatTimestamp(brief.createdAt)}</span>
            </li>
          ))}
        </ul>
        {selected ? (
          <div className="space-y-4">
            {selected.status === "incomplete" ? <p className="alert alert-note">{INCOMPLETE_NOTE}</p> : null}
            <p>{selected.relatedKeywords.map((term) => <span key={term} className="badge">{term}</span>)}</p>
            <p>Word-count target {selected.wordCountTarget}. Flesch target {selected.fleschTarget}.</p>
            <ol>
              {selected.outline.map((item) => (
                <li key={item.h2}>
                  {item.h2}
                  {item.h3s.length > 0 ? <ul>{item.h3s.map((h3) => <li key={h3}>{h3}</li>)}</ul> : null}
                </li>
              ))}
            </ol>
            <p>{selected.paa.join(" ")}</p>
            <p>{selected.entities.join(", ")}</p>
            <p>{schemaLine(selected.schemaSuggestion)}</p>
            <ul>
              {selected.faq.map((item) => (
                <li key={item.question}>{item.question} {item.answerAngle ?? ""}</li>
              ))}
            </ul>
            <p>{selected.titleTip}</p>
            <p>{selected.metaTip}</p>
            <div className="grid gap-3 md:grid-cols-2">
              {selected.rivals.map((rival) => (
                <article key={rival.url} className="card">
                  <h3>{rival.title ?? rival.url}</h3>
                  <p className="font-mono text-xs">{rival.url}</p>
                  <p>{rival.fetchStatus === "failed" ? NOT_FETCHED : `${rival.wordCount ?? "—"} words`}</p>
                  <p>{rival.fetchStatus}</p>
                </article>
              ))}
            </div>
          </div>
        ) : null}
      </section>

      <form action={score} className="space-y-3">
        <h2 className="section-title">Paste score</h2>
        <input type="hidden" name="projectId" value={projectId} />
        <input type="hidden" name="briefId" value={selected?.id ?? ""} />
        <label className="block text-sm"><span className="label">Title</span><input name="title" className="input max-w-xl" /></label>
        <label className="block text-sm"><span className="label">Meta</span><input name="meta" className="input max-w-xl" /></label>
        <label className="block text-sm"><span className="label">Draft</span><textarea name="body" className="input min-h-40" /></label>
        <button type="submit" className="btn btn-primary" disabled={scoring || !selected}>{scoring ? "Running…" : "Score draft"}</button>
        {scored.error ? <p role="alert" className="alert alert-error">{scored.error}</p> : null}
        {latest ? (
          <div className="space-y-3">
            <p>{latest.overall}</p>
            <div className="meter"><span style={{ width: `${latest.overall}%` }} /></div>
            <p>SEO {latest.seoScore}. Readability {latest.readabilityScore}.</p>
            {latest.stuffing && latest.stuffingTerm ? <p className="alert alert-note">{stuffingNote(latest.stuffingTerm)}</p> : null}
            <p>Covered {latest.breakdown.covered.join(", ")}. Missing {latest.breakdown.missing.join(", ")}.</p>
            <p>Flesch {latest.breakdown.draftFlesch ?? "—"} versus {selected?.fleschTarget}. Words {latest.breakdown.draftWords} versus {selected?.wordCountTarget}.</p>
            <ul>
              <li>Title present: {checkLabel(latest.breakdown.checks.titlePresent)}</li>
              <li>Title keyword: {checkLabel(latest.breakdown.checks.titleHasKeyword)}</li>
              <li>Title length: {checkLabel(latest.breakdown.checks.titleLengthInRange)}</li>
              <li>Meta present: {checkLabel(latest.breakdown.checks.metaPresent)}</li>
              <li>Meta length: {checkLabel(latest.breakdown.checks.metaLengthInRange)}</li>
              <li>Meta keyword: {checkLabel(latest.breakdown.checks.metaHasKeyword)}</li>
            </ul>
          </div>
        ) : null}
        <table className="data-table">
          <thead><tr><th>Overall</th><th>SEO</th><th>Readability</th><th>Time</th></tr></thead>
          <tbody>
            {scores.map((scoreRow) => (
              <tr key={scoreRow.id}>
                <td>{scoreRow.overall}</td>
                <td>{scoreRow.seoScore}</td>
                <td>{scoreRow.readabilityScore}</td>
                <td>{formatTimestamp(scoreRow.createdAt)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </form>
    </div>
  );
}
```

`badge-ok` and `badge-neutral` already exist. Do not add CSS for them. Do not add `is-over` to the meter.

- [ ] **Step 4: Run the test to verify it passes**

Run: `npx vitest run tests/content-brief.test.ts -t "content page selection"`

Expected: PASS. 2 tests.

Run: `npx tsc --noEmit --pretty false`

Expected: exit 0. If `searchParams` is not a `Promise` in the installed Next types, match the type the App Router guide in `node_modules/next/dist/docs/` shows, and keep the `await`.

- [ ] **Step 5: Commit**

```bash
git add src/lib/content/view.ts src/app/actions/content.ts src/components/content-brief.tsx src/components/project-nav.tsx src/app/projects/[projectId]/content/page.tsx .env.example tests/content-brief.test.ts
git commit -m "feat: add the Research Content page"
```

---

### Task 10: Lock the monthly plan and run the full check

**Files:**
- Modify: `tests/schedule.test.ts`
- Test: `tests/content-brief.test.ts` (no new production code)

**Interfaces:**
- Consumes: `planProjectRefresh` from `src/lib/schedule/plan.ts`. This task does not change that function.

- [ ] **Step 1: Extend the monthly-plan assertion**

In `tests/schedule.test.ts`, inside the existing test `"keeps the monthly snapshot on the five Labs endpoints and does not send a position filter"`, add:

```ts
expect(plan.some((query) => query.endpoint === "serp.content_top10")).toBe(false);
```

Leave the five-id equality assertion as it is. Do not edit `src/lib/schedule/plan.ts`. Do not add a schedule route.

- [ ] **Step 2: Run that assertion**

Run: `npx vitest run tests/schedule.test.ts -t "five Labs endpoints"`

Expected: PASS. FAIL means an earlier task added `serp.content_top10` to `planProjectRefresh`. Remove that addition. Do not change the expected five ids.

- [ ] **Step 3: Run the full verification**

Run: `npm test && npm run typecheck && npm run build`

Expected: all three exit 0. Postgres tests stay skipped when `postgres://seo:seo@localhost:5432/seo_test` is down. When it is up, the content brief round-trip passes and the migrator applies `drizzle/0006_content_briefs.sql` to that local database only.

Do not change `DATAFORSEO_MODE` or `AUDIT_MODE`. Do not run a migration against Neon. Do not edit `src/lib/audits/`, `serpOrganic`, `estimateSerp`, `resolveDataForSeoConfig`, or `src/app/globals.css`.

- [ ] **Step 4: Manual mock smoke, after deploy, with `DATAFORSEO_MODE` still `mock`**

These checks are not part of `npm test`. Run them against the deployed mock environment before calling the feature done:

1. Open a client project, Research → Content. Generate `apple pie` for United States · English. The brief is complete. Related terms are `pie crust`, `apple filling`, `baking time`, and `pie spice`. Targets are 300 and 80. Six H2s. Four PAA questions. Ten rival cards with word counts.
2. Paste the coverage draft from the spec (title length 43, meta length 152, base sentence plus the filler sentence twenty times). Overall is 88. Paste the stuffing draft (`apple pie` ten times, empty title and meta). Overall is 13 and the stuffing note names `apple pie`.
3. Generate again with refresh checked. A second brief row appears. The first row's scores stay on the first brief.
4. Open Audit for that project and confirm the page is unchanged. Spend may show a mock `Content SERP` line at `$0.002` or `$0` on the second cached generate. It shows nothing for the score.

- [ ] **Step 5: Commit**

```bash
git add tests/schedule.test.ts
git commit -m "test: lock the monthly plan against the content SERP"
```

---

## Spec coverage

The implementer does not need to extend this list. It is the check used when the plan was written.

| Spec requirement | Task |
| --- | --- |
| Words, sentences, syllables, Flesch, apple-pie recipe 50 / 87 | Task 1 |
| `serp.content_top10`, 7-day TTL, label `Content SERP`, guard `0.002` | Task 2 |
| Labs ids split out of `PATHS`, `post`, and `buildMockPayload` | Task 2 |
| Depth 10 content task, depth 100 `serpOrganic`, mock cost `0.002` | Task 2 |
| Apple-pie top 10, four PAA questions, other keywords swap the phrase | Task 2 |
| Missing organic list is zero rows, not a throw | Task 2 |
| Rival fetcher, fixture HTML, pinned word and Flesch table | Task 3 |
| SSRF ranges, 8 second chain, 3 redirects, 4 in flight, 500_000 bytes, content-type rule | Task 3 |
| No audit crawler, Playwright, or `AUDIT_USER_AGENT` import | Task 3 |
| Related terms `pie crust`, `apple filling`, `baking time`, `pie spice` | Task 4 |
| Targets 300 and 80, defaults 1200 and 60 below three samples | Task 4 |
| Skeleton H2s, empty entities, FAQ with null angles, skeleton tips | Task 4 |
| Mock overlay H3s, entities, FAQ angle, tips, no host call in mock | Task 5 |
| Section validation and `LLM response failed validation.` | Task 5 |
| `LLM HTTP {status}` without the body, empty key error | Task 5 |
| `content_briefs` and `content_draft_scores`, migration `0006`, no snapshot | Task 6 |
| Draft text cut at 20,000 UTF-16 code units | Tasks 6 and 8 |
| Memory and Postgres stores, project delete removes rows | Task 6 |
| Complete apple-pie brief, cache hit `$0`, second insert | Task 7 |
| Throwing completer saves `llm_failed` and the skeleton | Task 7 |
| All fetches failed: `thin_sources` 1200 / 60, and `llm_failed_and_thin_sources` | Task 7 |
| SERP throw with no cache inserts nothing; with cache sets `serpNote` | Task 7 |
| Budget block with cache sets the budget `serpNote` | Task 7 |
| Zero organic rows skip the LLM and save `thin_sources` | Task 7 |
| Prospects and unknown project write nothing | Tasks 7 and 9 |
| Coverage draft overall 88, stuffing draft overall 13 | Task 8 |
| Score does not call fetch or write `api_spend` when mode is live | Task 8 |
| 80_001 characters insert nothing; empty body is `Paste a draft.` | Task 8 |
| Content route, `maxDuration = 60`, Research subtab, existing classes | Task 9 |
| `.env.example` LLM names, `DATAFORSEO_MODE=mock` unchanged | Task 9 |
| `planProjectRefresh` stays the five Labs endpoints | Task 10 |
| `npm test`, `npm run typecheck`, `npm run build` | Task 10 |

## Placeholder scan

No step depends on a later task's unnamed type. `ContentScoreBreakdown` is defined in Task 6 and returned by `scoreDraft` in Task 8. `GenerateState` and `ScoreState` are defined in Task 9. The copy constants are defined in Task 7 and imported by Tasks 8 and 9.

## Type consistency

`contentSerpTask` returns `keyword` lowercased. `generateContentBrief` stores `collapseKeyword` before that lowercasing. `FetchedRival.title` is the page title. The stored rival title is `fetched.title ?? organic.title ?? null`. `saveDraftScore` passes the full trimmed body as `body`. Both stores persist `body.slice(0, 20_000)`. `selectBrief` is the only selector the page uses. `schemaLine` and `stuffingNote` are the only sources of those two sentences.
