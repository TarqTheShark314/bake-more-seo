# Genuine Grok and prompt-level Google AI Overview — Design Spec

**Date:** 2026-11-09
**Status:** Approved 2026-11-23 by the owner, including the route rule in Grok route step 2. This approval does not turn flags on, apply the ledger migration, or authorize a live call.
**Owner:** Bake More Pies SEO platform
**Supersedes, for live mode only:** the Grok mock hasher and the rank-keyword Google AI Overview shortcut in `docs/superpowers/specs/2026-10-28-aeo-m9-design.md`. That October spec stays in the repo as history. This file does not delete it.
**Canonical code:** main `693af97c68824fa93b99dcb0398e5b374efd94b5`.

## Goal

For each saved active prompt, store a real Grok answer that used web search, and a real Google AI Overview taken from an organic SERP whose keyword is that prompt. Keep the existing ChatGPT, Perplexity, Gemini, and Claude DataForSEO adapters. A failure in one engine, or in the optional mention index, does not drop answers and citations that were already obtained.

Live mode never stores a mock Grok answer or a rank-keyword AI Overview as if it were this prompt's overview. Mock mode may still store fixtures, and those rows stay labeled mock. Fixtures do not accept the feature as live.

## Six engines, and what this unit does not complete

The six tracked engines stay `chatgpt`, `perplexity`, `gemini`, `google_aio`, `claude`, and `grok`.

This unit fills live `grok` and live prompt-level `google_aio`. It does not add an engine id. Google AI Mode is a later required surface. It is not stored as `google_aio`, and a successful AI Mode result is not a seventh success in the six-engine coverage count. This unit does not call `POST https://api.dataforseo.com/v3/serp/google/ai_mode/live/advanced`.

Also later, and still required, not in this unit:

- Mention trends, using DataForSEO LLM Mentions historical or timeseries routes.
- Indexed mention volume beyond the calls that already exist. Those existing calls, and the published docs, name platforms `chat_gpt` and `google` only. This unit does not invent index volume for Perplexity, Gemini, Claude, or Grok.
- AI keyword volume at `POST https://api.dataforseo.com/v3/ai_optimization/ai_keyword_data/keywords_search_volume/live`.

Reports, PDF, client links, and audit diffs are out of scope.

## Current behavior this unit changes

`src/lib/aeo/run.ts` asks DataForSEO LLM Responses for ChatGPT, Perplexity, Gemini, and Claude. In live mode it writes a Grok error and sends no Grok request. In mock mode it writes the hasher. Google AI Overview is copied from a completed rank row only when the tracked keyword equals the prompt. LLM Mentions run inside `buildRows` before `insertResults`. If mentions throw, the outer catch marks the check failed and does not insert the prompt rows.

`src/lib/aeo/request.ts` sends `web_search_country_iso_code` for ChatGPT, Perplexity, and Claude when the project market has an ISO code Claude allows. Gemini sends `web_search: true` and does not send that country field. The project market is still the market of the check. The stored Gemini row must say the country field was not sent. It must not say Gemini was localized to the United States, or to any country, because of that omission.

Those four adapters stay. Their live model names and schemas are not accepted by this spec. Docs and fixtures are not live acceptance.

## Activation

Credential presence does not turn a new billable path on. Two flags default off. Only the exact string `1` enables a flag. Unset, empty, `true`, and `0` are off.

| Flag | Off, including when a credential exists | On |
| --- | --- | --- |
| `AEO_GROK_ENABLED` | Zero Grok HTTP. Row origin `error`. Excerpt `Grok web search is disabled. No request was sent.` | Route selection below, then at most one request. |
| `AEO_PROMPT_AIO_ENABLED` | Zero extra organic SERP HTTP. Do not read the rank-keyword shortcut. Row origin `error`. Excerpt `Prompt-level Google AI Overview is disabled. No request was sent.` | One organic advanced task per active prompt. |

`DATAFORSEO_MODE=live` does not imply either flag. The monthly schedule uses the same runner and the same flags. This spec does not change environment values, secrets, or runtime configuration.

Mock mode (`DATAFORSEO_MODE=mock`, or a non-production process with no DataForSEO credentials) does not call these new live routes. It may store hasher rows for Grok and Google AI Overview with origin `mock`. The UI keeps the mock label.

## Grok route

When `AEO_GROK_ENABLED=1`, choose the route before any request. A missing gateway model is not a request. After a request is sent, an error, a timeout, an empty body, or a missing cost does not start the other route. There is no second billable attempt.

1. If `AI_GATEWAY_API_KEY` or `VERCEL_OIDC_TOKEN` is non-empty after trim, and `AEO_GROK_GATEWAY_MODEL` is non-empty after trim, use the Vercel AI Gateway native SpaceXAI web-search path: AI SDK `generateText` or `streamText`, model id equal to `AEO_GROK_GATEWAY_MODEL`, tool `xai.tools.webSearch({})`. Gateway request auth is that gateway key or the OIDC token. Do not also send `XAI_API_KEY` on that request.
2. Otherwise, if `XAI_API_KEY` is non-empty after trim, and `AEO_GROK_DIRECT_MODEL` is non-empty after trim, use one direct `POST https://api.x.ai/v1/responses` with tool type `web_search` and model id equal to `AEO_GROK_DIRECT_MODEL`. Do not call the gateway on this route. This step includes the case where gateway auth is present and `AEO_GROK_GATEWAY_MODEL` is empty.
3. Otherwise, zero HTTP. Origin `error`. Excerpt `Grok web search is not configured. No request was sent.` This covers missing auth and a gateway model that is empty when the direct model or direct auth is also missing. The code does not send a documentation example model id.

The code must not substitute a documentation example when the model variable is empty. Public docs have used `spacexai/grok-4.20-non-reasoning` and `grok-4.7` as examples. Those strings are not runtime-validated, and this spec does not call a model list or a provider. An operator may later paste an example into the matching variable. Pasting it does not make it catalog-validated.

`AI_GATEWAY_API_KEY`, `VERCEL_OIDC_TOKEN`, and `XAI_API_KEY` are names only. This spec does not read their values, does not add them, and does not assume either one exists or has credits. The Helper bot and `CONTENT_LLM_API_KEY` are not Grok credentials for this check.

Official descriptions used for the routes:

- Gateway native web search: https://vercel.com/docs/ai-gateway/models-and-providers/web-search
- Gateway auth: https://vercel.com/docs/ai-gateway/authentication-and-byok
- AI SDK xAI provider, including the statement that the gateway does not expose every `@ai-sdk/xai` API: https://ai-sdk.dev/providers/ai-sdk-providers/xai
- Direct Responses web search: https://docs.x.ai/developers/tools/web-search and https://docs.x.ai/developers/rest-api-reference/inference/responses

Gateway support for this native tool was not executed. If a later enabled call fails, the row is that failure. It is not retried on the other route.

Requesting `web_search` is not proof that Grok searched. A Grok row is proven web search only when the response includes provider metadata that records search use or search citations. For the gateway path that metadata is AI SDK `sources` or a tool result whose type is `web_search`. For the direct path it is the Responses `citations` list or server-side tool usage that names web search. The cited URL is the first http(s) URL in that metadata. `rankInAnswer` is the 1-based index of the primary-host URL in that ordered metadata. If the primary host is not in that ordered list, `rankInAnswer` is null. The UI label for a non-null value is `Citation order`, not a rank in the answer text.

An answer with text but without that metadata is stored, not discarded. Origin is `unverified`. `mentioned` follows the existing whole-word and citation rules on the text that was stored. Excerpt includes `Web search was not confirmed.` This row is not a proven web-search answer. It is outside the mention-rate denominator and does not increment engines covering the brand. `unverified` is a new origin string on the existing text column. It does not need a migration.

## Prompt-level Google AI Overview

When `AEO_PROMPT_AIO_ENABLED=1`, send one DataForSEO organic advanced task per active prompt:

`POST https://api.dataforseo.com/v3/serp/google/organic/live/advanced`

The keyword is the stored prompt text exactly. Location and language are the project `locationCode` and `languageCode`. The single task uses device `desktop` and depth `100`. There is no second task for mobile. Do not use a tracked rank keyword, and do not copy `rank_results` as this answer.

Parse `ai_overview` references. The existing `aeo_results.rank_in_answer` column is an integer or null. For LLM responses, `src/lib/aeo/normalize.ts` sets it to the 1-based index of the primary host in the ordered annotation URL list, and leaves it null when the primary host is absent. It is citation order, not a position in the prose. This unit uses that same contract for Google AI Overview and does not invent a position.

`mentioned` is true when the primary host appears in any reference, or when the overview text contains the brand token as a whole word. `citedUrl` is the URL of the first primary-host reference. Those two fields do not set `rankInAnswer`.

`rankInAnswer` is the 1-based index of that first primary-host reference in the ordered `references` array. The UI label is `Citation order`. If the payload shows the primary host but does not include an ordered reference list, `rankInAnswer` is null. A null order is unknown. It is not 1, and it is not the existing delta sentinel of 6. `rankInAnswerDelta` maps a null order to 6 for older rows. For `google_aio` and `grok` rows in this unit, the displayed delta is null when either side's `rankInAnswer` is null. The four existing adapters keep their current delta behavior.

A reference whose host equals one rank competitor is not a brand mention. `competitorsNamed` contains that domain. Origin is `live` when the SERP completed.

A completed SERP with no `ai_overview` item is a checked non-answer. Origin `live`, `mentioned` false, `citedUrl` null, excerpt `This response had no AI Overview. No answer was fabricated.` It is in the mention-rate denominator and not in the engines-covering numerator.

A vendor error, timeout, or unreadable payload is origin `error` for that prompt only. It is not a no-overview row and not a mock row.

## Cost and budget

Writing this spec does not authorize spend, flag changes, or billing changes. `evaluateBudget` stays in front of every new billable call. Disabled paths add no call and add nothing to the reservation.

Prompt-level AI Overview reuses the existing one-call live-advanced SERP guard, `estimateContentSerp()` in `src/lib/cost/estimates.ts`, which returns `0.002`. That number is an estimate, not an invoice and not a measured cost. When the flag is `1`, the pre-call reservation adds `activePrompts * estimateContentSerp()` to the existing `estimateAeo` amount. The organic task's returned `cost` field, when it is a finite number, is the measured ledger amount for that call.

Grok native web search is not one cheap query. One request can run the search tool more than once, and this design cannot stop those tool calls after the request has started. There is no existing estimate that bounds that. The activation configuration is `AEO_GROK_RESERVE_USD`, a positive finite number the operator sets when they later enable Grok. It is a reservation cap for `evaluateBudget`, not a provider price and not a measured charge. When the flag is `1`, the reservation adds `activePrompts * AEO_GROK_RESERVE_USD`. If the flag is `1` and the reserve is missing or not a positive finite number, zero HTTP. Excerpt: `Grok web search is blocked because its reserve is not configured. No request was sent.` If the provider later returns a measured cost above the reserve, keep the answer, record that measured cost, and append `Grok cost exceeded the reservation.` to the check error. Do not retry.

`api_spend.cost_usd` is `NOT NULL` today (`src/db/schema.ts`). A missing provider cost cannot be stored there without pretending it was zero. This unit documents one additive migration and does not apply it:

- `api_spend.cost_usd` becomes nullable.
- Add `api_spend.cost_state text not null default 'measured'`.
- `measured` requires `cost_usd` not null. `unknown` requires `cost_usd` null.
- `estimated_cost_usd` stays not null and holds the reservation for that call.
- `monthSpend` sums measured `cost_usd` and, for `unknown` rows, `estimated_cost_usd`. An unknown charge does not count as zero against the budget.

A successful answer or citation is still inserted when the provider omits a numeric cost. The result row is not rewritten into a cost-only error. The ledger row for that call is `cost_state = unknown`, `cost_usd` null, `estimated_cost_usd` equal to the reservation, and `error` `Provider cost was not returned. This is not a measured zero.` The check `cost_usd` remains the sum of measured costs only. The check error also includes `Cost unknown for N calls. The check total excludes them.` That is not billing reconciliation and not live acceptance. Mock rows still record measured `$0` and stay origin `mock`.

No automatic retry. Choosing the direct route because the gateway model is empty happens before any HTTP call. After a request is sent, that failure does not start the other route.

## Persistence

Build every prompt result first, including successes, no-overview rows, engine errors, and unconfigured rows. Insert those `aeo_results`. Insert derived mention snapshots from those prompt rows. Then call LLM Mentions.

If mentions throw, the inserted result rows and derived snapshots stay. Do not delete them. Do not replace derived snapshots with vendor index numbers. Do not write a vendor snapshot for the failed index call. The check `error` text includes `LLM Mentions failed: ` plus the message. If at least one result has origin `live`, `mock`, or `unverified`, the check status is `completed`. The AEO page shows that error on a completed check. If every result row for the check is origin `error`, the status is `failed`, and the error rows remain stored. An `unverified` Grok row is a stored answer, not a failed check by itself.

When mentions return, the existing replacement of the ChatGPT and Google derived snapshots with vendor index counts may run. Those vendor numbers are index counts for platforms `chat_gpt` and `google`. The Google AI Overview engine card shows the prompt-row result as the prompt answer. If a vendor Google snapshot exists, the card labels it `Index mention count` and does not present it as the prompt's AI Overview. Derived snapshots count this check's prompt rows only. They are not trends.

An error, unconfigured, or disabled row is origin `error`. An unverified Grok row is origin `unverified`. Both are outside the mention-rate denominator and do not increment engines covering the brand. A no-overview row is not an error. The six-engine counter stays six names. AI Mode cannot increment it.

## Provenance

Every stored live or error row for the four existing adapters and the two new paths records the project `locationCode` and `languageCode` in the excerpt, after the answer or status sentence:

- Country sent: `Project market {locationCode}/{languageCode}. Request country {ISO}.`
- Gemini: `Project market {locationCode}/{languageCode}. The Gemini request did not send web_search_country_iso_code.`
- No ISO for that location: `Project market {locationCode}/{languageCode}. No ISO country was sent.`
- Grok gateway or direct: `Project market {locationCode}/{languageCode}. Grok route {gateway|direct}. Country is not a request field on this route.`

Answer text is kept ahead of that sentence. The answer portion is truncated so the whole excerpt is at most 500 characters. The provenance sentence is kept whole.

## Non-paid acceptance

Tests are hermetic. They mock HTTP. They do not call DataForSEO, xAI, the AI Gateway, or a model list. They do not read secret values, change env in deployment, change the database, send messages, or run a workflow. Passing fixtures do not accept the feature as live.

Required cases:

- Prompt AI Overview cites the primary host as the third ordered reference: `mentioned` true, `citedUrl` that URL, `rankInAnswer` 3. It is not 1.
- Prompt AI Overview names the primary host but has no ordered reference list: `mentioned` true, `citedUrl` set, `rankInAnswer` null. The displayed delta is null, not 6.
- Prompt AI Overview cites a rank competitor and not the primary host: `mentioned` false, `competitorsNamed` contains that domain, `rankInAnswer` null.
- Completed SERP with no `ai_overview`: live, mentioned false, the no-overview sentence, not counted as a covering engine, counted in the mention-rate denominator.
- Vendor error on one prompt's overview: that row is `error`; other prompts and other engines remain.
- Grok fixture whose response includes the selected route's search-use or citation metadata: origin `live`, cited URL from that metadata, `rankInAnswer` from citation order or null when the primary host is absent from that list, no second route called.
- Grok fixture with answer text and no search-use or citation metadata: the text is stored, origin `unverified`, excerpt contains `Web search was not confirmed.`, and the row does not increment engines covering the brand.
- Neither gateway auth nor `XAI_API_KEY`: excerpt `Grok web search is not configured. No request was sent.`, zero HTTP.
- Flag off while a credential is present: the disabled sentence, zero HTTP.
- Flag on, gateway auth present, `AEO_GROK_GATEWAY_MODEL` empty, `XAI_API_KEY` and `AEO_GROK_DIRECT_MODEL` set: one direct request with that direct model id. The gateway is not called. A documentation example model id is not sent unless it is the configured direct model.
- Flag on, gateway auth present, `AEO_GROK_GATEWAY_MODEL` empty, and either `XAI_API_KEY` or `AEO_GROK_DIRECT_MODEL` empty: zero HTTP, excerpt `Grok web search is not configured. No request was sent.`, and no example model id is sent.
- Flag on, credential present, `AEO_GROK_RESERVE_USD` missing: the reserve sentence, zero HTTP.
- A completed Grok or overview answer whose payload omits cost: the answer row stays, the ledger row is `unknown` with null `cost_usd`, and the check total does not treat that call as `$0`.
- Gateway selected when gateway auth and `AEO_GROK_GATEWAY_MODEL` are present, even if `XAI_API_KEY` is also present. A gateway error does not call xAI.
- Direct selected when the gateway route is not usable and `XAI_API_KEY` plus `AEO_GROK_DIRECT_MODEL` are present. The gateway route is not usable when gateway auth is empty, and also when gateway auth is present but `AEO_GROK_GATEWAY_MODEL` is empty. A direct error does not call the gateway.
- Mentions throw after ChatGPT succeeded and Grok failed: both result rows are still stored, derived prompt snapshots are stored, no vendor index snapshot is stored, and the check error names the mentions failure.
- A new engine failure does not remove ChatGPT, Perplexity, Gemini, or Claude rows from that check.
- Gemini excerpt contains the omitted-country sentence and does not say the request was localized to a country. A ChatGPT or Perplexity row for a mapped market contains `Request country` and the ISO that was sent.
- Mock rows are origin `mock`. Error and unconfigured rows do not increase engines covering the brand. The coverage label still says six engine names exist, not that six were checked.

## Out of scope

Implementation code, an implementation plan, environment changes, applying the ledger migration, production data changes, live or paid calls, catalog probes, retries, billing changes, AI Mode, mention trends, new index platforms, AI keyword volume, reports, and PDF. The ledger migration is specified above and is not applied by this document.
