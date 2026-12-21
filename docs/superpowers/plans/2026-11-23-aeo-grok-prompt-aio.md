# Genuine Grok and prompt-level AI Overview Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Store a real Grok web-search answer and a prompt-level Google AI Overview for each active prompt, without calling either path unless its flag is exactly `1`.

**Architecture:** Pure route, parse, and provenance functions decide the row before any I/O. `runProjectAeoCheck` inserts those rows before LLM Mentions. Grok HTTP goes through an injected transport; the default transport is the only place that can call xAI or the AI SDK. Tests pass the fake transport and a fake DataForSEO fetch.

**Tech Stack:** Next.js, Vitest, Drizzle, the existing DataForSEO client, `ai` and `@ai-sdk/xai` for the gateway path only.

## Global Constraints

- Flags `AEO_GROK_ENABLED` and `AEO_PROMPT_AIO_ENABLED` enable a path only when the value is exactly `1`.
- Gateway auth plus a non-empty `AEO_GROK_GATEWAY_MODEL` uses the gateway only. Otherwise a non-empty `XAI_API_KEY` plus `AEO_GROK_DIRECT_MODEL` uses one direct `POST https://api.x.ai/v1/responses`. Otherwise zero HTTP and excerpt `Grok web search is not configured. No request was sent.`
- After a request is sent, a failure does not start the other route.
- Do not send `grok-4.7` or `spacexai/grok-4.20-non-reasoning` unless that exact string is the configured model.
- Prompt AI Overview is one desktop organic task, depth 100, keyword equal to the stored prompt. Do not call the AI Mode URL. Do not copy a rank-check overview.
- `rankInAnswer` is citation order. A missing ordered list stays null. Null is not 1 and is not delta 6 for `grok` and `google_aio`.
- A successful answer is stored when the provider omits USD. The ledger row is `cost_state = unknown` and `cost_usd` null. The check total excludes it.
- `evaluateBudget` stays. Prompt AI Overview reserves `estimateContentSerp()` (0.002) per prompt. Grok reserves `AEO_GROK_RESERVE_USD` per prompt. A missing reserve sends no Grok request.
- No paid call, no env or secret change, no production migration, no flag turned on in deployment.
- AI Mode, mention trends, mention index platforms beyond the existing two, AI keyword volume, reports, and PDF stay later required work.

---

### Task 1: Route and parsers

**Files:**
- Create: `src/lib/aeo/grok-route.ts`
- Create: `src/lib/aeo/grok-answer.ts`
- Create: `src/lib/aeo/prompt-aio.ts`
- Create: `src/lib/aeo/provenance.ts`
- Test: `tests/aeo-grok-prompt-aio.test.ts`

- [ ] Write failing tests for route selection, citation order 3, missing position, direct fallback, and no-overview.
- [ ] Run `npx vitest run tests/aeo-grok-prompt-aio.test.ts` and confirm the new functions are missing.
- [ ] Implement the pure functions.
- [ ] Re-run the file and confirm it passes.

### Task 2: Ledger and runner

**Files:**
- Modify: `src/lib/aeo/run.ts`
- Modify: `src/lib/aeo/aggregate.ts`
- Modify: `src/lib/aeo/types.ts`
- Modify: `src/lib/cost/estimates.ts`
- Modify: `src/lib/cost/money.ts`
- Modify: `src/lib/store/types.ts`
- Modify: `src/lib/store/memory.ts`
- Modify: `src/db/schema.ts`
- Modify: `src/db/store.ts`
- Create: `drizzle/0013_api_spend_cost_state.sql`
- Modify: `drizzle/meta/_journal.json`
- Create: `src/lib/aeo/grok-transport.ts`

- [ ] Tests: mentions failure keeps both rows; missing cost keeps the answer; reserve missing sends no HTTP; gateway error does not call direct.
- [ ] Implement insert-before-mentions, the two new paths, and nullable unknown spend. Do not run the migration.
- [ ] Re-run `tests/aeo-grok-prompt-aio.test.ts` and `tests/aeo.test.ts`.

### Task 3: Labels

**Files:**
- Modify: `src/components/aeo-workspace.tsx`
- Modify: `src/app/projects/[projectId]/aeo/page.tsx`
- Modify: `src/lib/cache/ttl.ts`

- [ ] Show `Citation order N` for Grok and Google AI Overview, `—` when null, and `Index mention count` on a vendor Google snapshot.
- [ ] Coverage note says six engine names.
- [ ] Run `npx vitest run tests/aeo-grok-prompt-aio.test.ts tests/aeo.test.ts` and `npx tsc --noEmit`.

---
