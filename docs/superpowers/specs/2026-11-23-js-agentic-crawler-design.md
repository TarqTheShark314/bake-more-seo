# JS renderer and bounded agentic crawl

**Date:** 2026-11-23
**Status:** Approved by the owner on 2026-11-23 at 8:36 AM EST. Decisions are in the last section. Flags stay off until the owner sets them.
**Owner:** Bake More Pies SEO platform
**Source:** Owner approval on 2026-11-23 to split the Node fetch/Cheerio audit crawler from a headless-browser renderer, and to add bounded agentic navigation for AEO metrics.

This document is the contract for a later implementation. It does not add code, dependencies, environment variables, secrets, billing, or a running host.

## Goal

Keep the owned site audit as a polite HTTP crawl that parses HTML with Cheerio. Move browser execution behind a renderer port that the audit calls only when a flag is on. Add a bounded agentic navigation pass, with a stored trace and a source-grounded check, as its own metric.

Four measurements stay separate. Each one publishes its denominator and the counts for unknown, error, and partial:

1. Simulated AI user-agent probes. These measure whether a bot-like request was answered. They are access proxies.
2. Readiness. This is term and structure coverage from the existing eight audit codes. It is not an answer-quality grade.
3. Agentic retrieval. This is whether a bounded navigator came back with a quote that is actually in the captured page.
4. Real external citations. These stay the monthly AEO engine rows already stored on `aeo_results`.

## Non-goals

- Shipping a renderer, turning a flag on, or pointing production at a browser host.
- Installing Playwright, Chromium, `@sparticuz/chromium`, or `@vercel/sandbox`.
- Setting `VERCEL_SUPPORT_LARGE_FUNCTIONS`, `AUDIT_PLAYWRIGHT`, `DATAFORSEO_MODE`, or any other environment variable.
- Creating a Vercel Sandbox, a container, a Blob store, or a second Vercel project.
- Paid calls: DataForSEO live, AI Gateway, or any other metered model.
- Merging this work. The next step is owner review of this draft.
- Changing readiness math, citation math, or the checkpoint resume format that already ships.
- Treating a bot user-agent status, a readiness score, an agent trace, and an engine citation as one number.

## What the crawl does today

The live audit runs in the Next.js Node function at `src/app/api/schedule/audits/route.ts` and `src/app/projects/[projectId]/audit/page.tsx`. Both set `maxDuration = 300`. `AUDIT_FUNCTION_MAX_DURATION_SECONDS` in `src/lib/audits/constants.ts` documents that 300 seconds is the Hobby Fluid ceiling and that a higher `maxDuration` is rejected.

`crawlSite` in `src/lib/audits/crawl.ts` fetches with `createHttpFetcher` (`src/lib/audits/fetch.ts`) and parses with Cheerio. The optional renderer is `createPlaywrightRenderer` in `src/lib/audits/playwright.ts`. It returns `null` unless `AUDIT_PLAYWRIGHT === "1"`. When the flag is on it dynamically imports `playwright` and calls `chromium.launch()`. A shell page whose render returns `null` becomes `jsRenderFailed` and the rule `js_render_required`.

Caps that already exist, and how visible they are:

| Cap | Where | What the operator sees today |
| --- | --- | --- |
| 25 sitemap documents, index included | `MAX_SITEMAP_FILES` | The crawl stops reading further sitemap URLs and stores no remainder. |
| 400 same-site links per page | `extractLinks` in `crawl.ts` | Extra anchors are dropped. Nothing records the drop. |
| Page cap 50 by default, clamped to 1–1,500 | `DEFAULT_CRAWL_PAGE_CAP`, `MAX_CRAWL_PAGE_CAP`, `clampPageCap` | `audit_runs.page_cap` and `pages_crawled`. Hitting the cap with an empty queue is `coverage = complete`. |
| 300s function limit, stop 90s early, 20s response reserve | `AUDIT_FUNCTION_MAX_DURATION_SECONDS`, `AUDIT_CRAWL_STOP_BUFFER_SECONDS`, `AUDIT_RESPONSE_RESERVE_SECONDS` | `coverage = partial`, a prose note on the run, and a version-1 checkpoint. Resume works for 30 days, at most 20 passes in one sweep. |
| 1,000,000 byte response slice | `MAX_BODY` in `fetch.ts` | The body is sliced. The hit does not say it was sliced. |

`storedCrawlHit` drops `body` and `headers` before the checkpoint write. Raw HTML and rendered HTML are not stored side by side. There is one `body` string, and the render replaces it.

The live audit fetcher does not apply the private-address guard. That guard already exists for content-brief fetches in `isBlockedAddress` (`src/lib/content/fetch-rivals.ts`). It blocks `0.0.0.0/8`, `10.0.0.0/8`, `127.0.0.0/8`, `169.254.0.0/16`, `172.16.0.0/12`, `192.168.0.0/16`, `100.64.0.0/10`, IPv4-mapped IPv6, `::1`, `fc00::/7`, and `fe80::/10`, plus the names `localhost`, `.localhost`, and `.local`. DNS failure fails closed.

Readiness is `readinessFromIssues`: open codes among `AEO_READINESS_CODES` (eight codes) produce `score = 100 * passed / 8`. No completed audit leaves the score null. `robots_ai_bots` reads the `robots.txt` body the audit user-agent already fetched. It does not send `GPTBot` or the other bot user-agents.

External citations are `aeoKpis` in `src/lib/aeo/aggregate.ts`. `citationRatePct = 100 * cited / measured`, where `measured` drops rows whose `origin` is `error`, and `uncheckedSlots` counts those dropped rows. An empty measured set returns null rates.

## Hosting verdict

Checked on 2026-11-23 against public docs. No project settings were read and no service was created.

**The current Playwright launch cannot run on the existing Vercel deployment.** `createPlaywrightRenderer` calls `playwright.chromium.launch()`. Playwright's browser install is a separate step from the npm package: `npx playwright install` downloads browser binaries, and `npx playwright install-deps` installs OS libraries ([Playwright browsers](https://playwright.dev/docs/browsers)). The same page's disk example shows a Chromium build at about 281 MB. The function bundle limit on this deployment is 250 MB uncompressed, Hobby memory tops out at 2 GB, and Hobby duration tops out at 300 seconds, which this audit already uses ([Vercel Functions limits](https://vercel.com/docs/functions/limitations)). The function image cannot run `apt-get`. A Playwright browser cache is not part of the Next.js deployment, and the launch returns null today for that reason.

**Vercel does document a different, narrower way to run headless Chromium inside a Function.** The same limits page, section "Running Puppeteer and headless Chromium", says the `puppeteer` package's Linux Chrome build is about 280 MB and therefore over the standard bundle limit. The documented pairing is `puppeteer-core` plus `@sparticuz/chromium`. That package's compressed binary still counts toward the 250 MB limit. Over the limit, an existing project has to opt in with `VERCEL_SUPPORT_LARGE_FUNCTIONS` (large functions, up to 5 GB, beta). The page says `@sparticuz/chromium` recommends 1,600 MB or more. Hobby can supply that memory (maximum 2 GB) and cannot supply more than 300 seconds. A Function response body is 4.5 MB unless the response is streamed. File descriptors are 1,024 shared across concurrent executions.

That in-function path is a single `page.goto` example. It is not the Playwright device registry, and it is not a place to install Playwright's system dependencies. Vercel's own Playwright CI job runs the browser in a separate `mcr.microsoft.com/playwright` container, not in the app function ([Running end-to-end tests in Vercel CI](https://vercel.com/docs/ci/guides/end-to-end-tests)).

**A separate renderer service is required for the browser this design describes.** The audit function keeps fetch and Cheerio. Browser work happens in another process, reached through the port below. The owner chose the sibling Function row on 2026-11-23. `VERCEL_SUPPORT_LARGE_FUNCTIONS` stays unset unless a later deploy exceeds 250 MB and the owner approves that variable in a separate step. This change does not set it, and it does not add the Chromium package to the deployment bundle.

| Host | What the docs support | Fit for this design |
| --- | --- | --- |
| Sibling Vercel Function, `puppeteer-core` + `@sparticuz/chromium` | Documented on the Functions limits page. Same Hobby project, separate invocation, still 300s, 2 GB, 250 MB unless the owner later sets `VERCEL_SUPPORT_LARGE_FUNCTIONS`. Response 4.5 MB unless streamed. | **Selected.** One `POST /api/render` invocation per page and profile. Device, subresource, and trace behavior live in that function. The binary is not installed in this change. |
| Vercel Sandbox | Firecracker microVM with its own kernel, root, and a network namespace. Default session timeout 5 minutes. Docs say it is not a 24/7 host; a permanent server should be a Function or a traditional VM ([Sandbox concepts](https://vercel.com/docs/sandbox/concepts)). Managed images are Node, Python, Ubuntu, Arch, and a universal image. Chromium is not in that list ([Sandbox images](https://vercel.com/docs/sandbox/concepts/images)). A custom image or a root install can add it. Creating one needs Sandbox credentials. | Fits Playwright, device profiles, and a subresource firewall, inside a short session. The audit would have to checkpoint around the session timeout. Not created here. |
| External Playwright container | The host class Vercel CI already uses (`mcr.microsoft.com/playwright`), where `playwright install --with-deps` is meaningful. | Fits the full port. It is a new bill and a new network allowlist. Not created here. |

Production stays on the disabled adapter until `AUDIT_RENDER=1`. With the flag on, the audit calls `POST /api/render` on this deployment. Tests bind a fixture adapter and never the network. The route's launcher is injectable. The default launcher loads `puppeteer-core` and `@sparticuz/chromium` only when the flag is on and those packages are installed. A missing package returns `outcome: "error"` and does not spawn a browser.

## Architecture

```text
audit function (existing, 300s, fetch + Cheerio)
    │
    ├─ HTTP crawl of the project host
    │     raw capture row, when capture is on
    │     truncation records, always
    │     checkpoint v1 resume, unchanged
    │
    ├─ render queue (only pages the shell heuristic marks)
    │     flag off → no call, outcome skipped
    │     flag on  → PageRenderer port
    │                   └─ disabled | fixture | later host
    │                 rendered capture row beside the raw row
    │
    ├─ AI user-agent probes (flag off)
    │     five GETs, homepage only, access outcomes
    │
    └─ agentic pass (flag off)
          Planner port, step and page limits, stored trace
          evaluator checks quotes against captured text

readiness score  ← audit issue codes only
citation rate    ← aeo_results only
```

The crawl loop does not launch a browser. When the renderer flag is off, `pageNeedsJsRender` still sets `jsRenderFailed` and `js_render_required` exactly as it does today, because the HTTP body is still a shell. The issue evidence says the renderer flag is off, which replaces the sentence that tells an operator to set `AUDIT_PLAYWRIGHT=1`.

`AUDIT_PLAYWRIGHT=1` must not call `chromium.launch()` once this design is implemented. The process has nowhere to put that binary on the current deployment. The flag stays unread by the launch path. Rendering goes through `PageRenderer` only.

A render call from inside the audit function still spends the 300 second budget. The crawl treats a render like a fetch that can defer: if the remaining time before the 90 second save buffer is less than the render timeout, the URL stays on a render queue in the checkpoint and this pass does not call the host. The next pass drains the queue. With the flag off the queue is empty and the pass timing matches today.

Agentic navigation is not part of the page loop and does not raise the page cap. It runs after the crawl, only when its flag is on, and it stops on its own step, page, and time limits. If the function deadline arrives first, the trace is saved as partial and the run checkpoints.

## Renderer interface

The port is the only thing the audit imports. Host adapters sit behind it.

```ts
type DeviceProfileId = "desktop" | "mobile";

type RenderRequest = {
  url: string;
  profile: DeviceProfileId;
  timeoutMs: number;
  allowedHost: string;
};

type RenderResult = {
  outcome: "rendered" | "error" | "blocked" | "skipped";
  profile: DeviceProfileId;
  requestedUrl: string;
  finalUrl: string;
  status: number | null;
  html: string;
  htmlBytes: number;
  storedBytes: number;
  truncated: boolean;
  truncations: TruncationRecord[];
  blockedRequests: Array<{ url: string; reason: string }>;
  error: string | null;
  durationMs: number;
};

interface PageRenderer {
  render(request: RenderRequest): Promise<RenderResult>;
}
```

`allowedHost` is the project domain, compared with `hostKey` (www-insensitive), the same way `sameSite` works today. After every redirect the document URL has to stay on that host. An off-host document is `outcome: "blocked"` and stores no HTML.

`html` is the UTF-8 text the audit is allowed to keep, already cut to the render byte cap. `htmlBytes` is the size before that cut. `storedBytes` is the size of `html`. A host that would otherwise return more than 4.5 MB in one Function response streams or caps first, then sets `truncated` and a `render_bytes` record. The audit never assumes the host returned the whole DOM.

The disabled adapter, used when the flag is off or no host URL is configured, resolves `outcome: "skipped"`, empty `html`, and does not open a socket. The fixture adapter used in tests returns canned HTML for a URL table and records the `profile` it was given.

Proposed render limits, for the owner to confirm:

| Limit | Proposed value | Record code |
| --- | --- | --- |
| Navigation timeout | 20,000 ms (the timeout already passed to `page.goto` in `playwright.ts`) | `agent_duration` is separate; a timed-out render is `outcome: "error"` |
| Stored rendered HTML | 1,000,000 bytes, same as `MAX_BODY` | `render_bytes` |
| Subresources observed per navigation | 40 | `subresources` |

## Device profiles

Two profiles. They match the `desktop | mobile` device already stored on rank rows. The renderer applies viewport, touch, scale, and user-agent. The HTTP crawl keeps `AUDIT_USER_AGENT` (`SEOPlatformAudit/1.0`). Probe user-agents stay on the probe path. A profile user-agent is never an AI bot token.

| Id | Viewport | Scale | Mobile / touch | User-agent |
| --- | --- | --- | --- | --- |
| `desktop` | 1366 × 768 | 1 | no / no | Pinned desktop Chrome string, checked in with the profile table. |
| `mobile` | 390 × 844 | 3 | yes / yes | Pinned Chrome-on-Android string, checked in with the profile table. |

When `AUDIT_RENDER=1`, every rendered URL is captured twice: once as `desktop` and once as `mobile`. Playwright's device list (`Desktop Chrome`, `Pixel 5`, and the rest, on the browsers page above) is a menu for the host adapter. This design uses only these two profiles.

The shell heuristic stays `pageNeedsJsRender`: visible text under 200 characters, and either a Next/root/app shell with under 80 characters or a "enable JavaScript" message under 160. Rendering a page that fails the heuristic is wasted budget. The flag gates the call, not the heuristic.

## Evidence side by side

Checkpoint version 1 stays the resume document. It still omits HTML. Readers of a version-1 payload keep working. New fields are optional on a version-2 payload: `truncations` and `renderQueue`. A resume of version 1 does not invent render work.

Captured bytes live in a new table, `audit_page_captures`, so a checkpoint rewrite cannot drop one side and keep the other.

| Column | Meaning |
| --- | --- |
| `project_id`, `run_id` | Cascade with the project and the run. |
| `document_key` | `documentKey` from `src/lib/audits/url.ts`. |
| `source` | `raw` or `rendered`. |
| `profile` | Empty for `raw`. `desktop` or `mobile` for `rendered`. |
| `requested_url`, `final_url`, `status`, `content_type` | What was asked and what came back. |
| `body` | Capped text. |
| `body_bytes`, `stored_bytes`, `truncated` | Size before the cap, size stored, whether the cap fired. |
| `sha256` | Hash of the stored bytes. |
| `blocked_requests` | Renderer subresource refusals. Empty for `raw`. |
| `created_at` | Write time. |

Unique key: `(run_id, document_key, source, profile)`.

A rendered page stores two rows with the same `document_key`. The raw row is the HTTP body. The rendered row is the renderer HTML. Rules that already parse a `CrawlHit` keep parsing the body the crawl used for the issue (rendered when a render succeeded, raw otherwise). The capture rows are the evidence. They are not a second parser.

`AUDIT_CAPTURE` defaults off. Off means no capture rows and the same checkpoint write as today. Truncation records still persist, because they are small and the silent caps are the bug this design fixes. On means the crawl writes the raw row before `releaseCrawlBodies`, and a successful render writes the rendered row. Bodies over the cap are cut. The owner confirmed the 1,000,000 byte cap. The tail is discarded. There is no Blob store.

## Truncation reporting

Every cap writes a `TruncationRecord`. The record is the operator-facing fact. `coverage` stays what it is: `complete` when the queue is empty or `pagesCrawled >= targetCap`, `partial` when the time budget stops the pass with work left.

```ts
type TruncationCode =
  | "sitemap_files"
  | "links_per_page"
  | "page_cap"
  | "duration"
  | "response_bytes"
  | "render_bytes"
  | "subresources"
  | "agent_steps"
  | "agent_pages"
  | "agent_duration";

type TruncationRecord = {
  code: TruncationCode;
  limit: number;
  seen: number;
  kept: number;
  dropped: number;
  scope: string;
};
```

`scope` is `crawl` or the page URL. `dropped = seen - kept`. A cap that did not fire is omitted, not stored as zeros.

Required records for the caps that exist today:

- `sitemap_files`. `limit` 25. `seen` is sitemap documents discovered, including ones left in the pending queue. `kept` is documents fetched. Child sitemaps that `loadSitemaps` never reads are `dropped`.
- `links_per_page`. `limit` 400. Count qualifying same-site links before the cut. `kept` is at most 400. One record per page that had more than 400.
- `page_cap`. `limit` is the clamped cap (default 50, max 1,500). `seen` is unique queued URLs. `kept` is pages fetched across resumed passes. `dropped` is the queue left when the cap stopped discovery. This record exists even when `coverage` is `complete`, because the cap is still a cut of the discovered set.
- `duration`. `limit` 300 seconds. `kept` is pages fetched this pass. `dropped` is the frontier length at the stop. Written when `stoppedEarly` is true. The 90 second save buffer and the 20 second response reserve stay the mechanism that makes the stop early enough to checkpoint. Resume age (30 days) and sweep passes (20) stay as they are.
- `response_bytes`. `limit` 1,000,000. `seen` is the byte length before the slice, or `Content-Length` when the connection ends early and the header is larger. One record per sliced response.

`render_bytes`, `subresources`, `agent_steps`, `agent_pages`, and `agent_duration` use the same shape when those paths run.

The run stores the crawl-level records on the checkpoint (version 2) and mirrors a short summary into the existing run note so a partial pass is visible without opening the payload. Page-level records hang off the capture row when capture is on, and off the checkpoint page entry when capture is off.

## SSRF protection

The live audit fetcher, the external-link probe, the AI user-agent probe, and the renderer share one guard. The content-brief helper is the starting block list. The shared guard adds the holes a browser navigation opens:

- Multicast `224.0.0.0/4` and reserved `240.0.0.0/4`.
- The name `metadata.google.internal` and any host that is an IP literal but is not a canonical `isIP` string. Integer, octal, and hex forms are blocked.
- Schemes other than `http:` and `https:`. That includes `file:`, `data:`, `javascript:`, `blob:`, `chrome:`, `about:`, and `ws:`.
- Every redirect, on the document and on a subresource. The guard resolves DNS immediately before connect, checks every answer, and pins the connect to an address that passed. A later answer for the same name is not trusted on that socket.
- DNS failure and an empty answer set fail closed, as the content-brief helper already does.

The renderer applies that guard to the document and to every subresource (script, stylesheet, image, XHR, fetch, iframe, websocket upgrade). A blocked subresource is aborted, listed on `blockedRequests`, and does not fail the whole render by itself. A blocked document URL, including a redirect off the project host or into a private address, is `outcome: "blocked"` and stores no body.

Public third-party subresources are allowed so a JavaScript shell can run. The owner confirmed that on 2026-11-23. Each one still passes the address guard. Their bodies are not page evidence. The subresource cap is 40. Further loads are aborted and recorded as `subresources`.

The renderer sends no cookies, no `Authorization` header, and no client certificate. It does not reuse an operator session.

Fixture tests inject a DNS map. They never call the network. Cases that must pass: `127.0.0.1`, `10.0.0.1`, `169.254.169.254`, `metadata.google.internal`, a name that maps to `192.168.0.8`, a redirect from a public host to `127.0.0.1`, and a `file:` subresource. A public address on the project host is allowed.

## Bounded agentic planner

The planner is a port. The default implementation returns `outcome: "skipped"` and does not call a model. Tests use a scripted planner that replays a fixed trace. The owner declined a live planner model. The only checker is the deterministic substring test below. This design makes no paid call.

```ts
type AgentAction = "open" | "click" | "back" | "stop";

type AgentStep = {
  index: number;
  action: AgentAction;
  targetUrl: string | null;
  observationExcerpt: string;
  source: { url: string; start: number; end: number } | null;
};

type AgentTrace = {
  question: string;
  outcome: "answered" | "partial" | "error" | "skipped";
  steps: AgentStep[];
  pages: string[];
  limits: { steps: number; pages: number; durationMs: number };
  truncations: TruncationRecord[];
  support: Array<{ claim: string; url: string; quote: string }>;
  unsupportedClaims: string[];
};

interface AgentPlanner {
  run(input: {
    question: string;
    startUrl: string;
    allowedHost: string;
    profile: DeviceProfileId;
    limits: AgentTrace["limits"];
  }): Promise<AgentTrace>;
}
```

Limits, confirmed by the owner: 8 steps, 5 pages, 60 seconds. Hitting a limit appends the matching truncation (`agent_steps`, `agent_pages`, `agent_duration`), stops the planner, and sets `outcome: "partial"`. The trace up to that point is stored. Pages the agent opens count against the agent page limit, not against the 50–1,500 audit page cap, and they still have to stay on `allowedHost` and pass the SSRF guard.

Questions come from the project's active AEO prompts, at most 5 per run. The pass does not create prompts. No prompts means the metric is unknown.

The evaluator is deterministic. A support row counts only when `quote` is an exact substring of the captured body for `url` in this trace (rendered body when that row exists, otherwise raw). A claim with no such quote is `unsupportedClaims`. The evaluator does not call a model and does not score prose quality.

Storage is `aeo_agent_runs`, separate from `audit_issues`, `aeo_results`, and `aeo_mention_snapshots`. One row per question: outcome, limits, truncations, steps, support, unsupported claims. Deleting the project deletes the rows.

## Metrics and denominators

These four numbers are stored and displayed separately. A UI that adds them together is out of spec.

### 1. Simulated AI user-agent probes

Access proxies. One HTTP GET of the homepage per token, `redirect: "manual"` plus the shared guard, same redirect cap as the crawl (6). Tokens are the existing list in `rules.ts`: `GPTBot`, `OAI-SearchBot`, `PerplexityBot`, `Google-Extended`, `ClaudeBot`. The probe user-agent is that token and nothing else.

`robots_ai_bots` stays a parse of `robots.txt`. A disallow in that file and a 403 on the probe are different facts and both can be true.

| Outcome | Rule |
| --- | --- |
| `allowed` | Final HTTP status 200–299 on the project host. |
| `blocked` | Final HTTP status 401 or 403. |
| `error` | Throw, SSRF refusal, HTTP 429 or 503, or any other status. |
| `unknown` | Not sent. Flag off, or the time budget ended before this token. |

`partial` is a property of the set: true when at least one token finished and at least one stayed `unknown` because the clock stopped. Access rate = `allowed / (allowed + blocked)`. Errors and unknowns are outside that denominator and are shown as their own counts. Planned count is 5.

### 2. Readiness

Term and structure coverage. The eight codes stay `schema_org`, `schema_faq`, `schema_product`, `schema_localbusiness`, `robots_ai_bots`, `llms_txt_missing`, `answer_first_heading`, and `entity_inconsistency`. `answer_first_heading` counts words and H2s. It does not grade the answer.

Score = `100 * passed / 8`, from `readinessFromIssues`. Denominator is 8.

| Bucket | When |
| --- | --- |
| unknown | No completed audit. Score stays null. The AEO page keeps the em dash. |
| error | The audit run failed. Readiness stays null. A failed run is not a score of zero. |
| partial | The latest completed run has `coverage = partial`. The score is shown with that label, because the codes ran on an incomplete crawl. |
| measured | Completed run, `coverage = complete`. |

Probe results, agent traces, and citation rows do not change this score.

### 3. Agentic retrieval

Retrieval rate = `answered / finished`, where `finished` is questions whose outcome is `answered` or `partial`, and `answered` means the outcome is `answered` and every support quote passed the substring check. A question the evaluator rejects moves to `error` (the trace is stored, the quote did not ground).

| Bucket | When |
| --- | --- |
| unknown | Flag off, or the project has no active prompts. Rate is null. Planned questions are the unknown count. |
| error | Planner, render, or fetch failed, or a quote failed the substring check. |
| partial | A step, page, or time limit stopped the trace. |
| measured | `answered` as defined above. |

`partial` and `error` are counts next to the rate. They are not inside `finished` except `partial`, which is in the denominator so a trace that hit the cap cannot raise the rate. Unknowns are not in the denominator.

### 4. Real external citations

Unchanged `aeoKpis`. Citation rate = `100 * cited / measured` on `aeo_results` for the check. `measured` is rows whose `origin` is not `error`. `uncheckedSlots` is the error count. No rows means null rates and is the unknown bucket. This design adds no engine call. Tests stay on `DATAFORSEO_MODE=mock`.

The label for this rate says it counts citations returned by the monthly engine check. It does not count pages the crawler fetched.

## Flags

All default off. Unset is off. The only on value is `1`.

| Flag | Off behavior |
| --- | --- |
| `AUDIT_CAPTURE` | No `audit_page_captures` rows. Truncation records still written. |
| `AUDIT_RENDER` | Disabled `PageRenderer`. No socket. Shell pages still raise `js_render_required`. On captures both `desktop` and `mobile`. |
| `AUDIT_AI_UA_PROBE` | No probe requests. Five unknowns. `robots_ai_bots` unchanged. |
| `AUDIT_AGENTIC` | Planner returns skipped. Retrieval rate null. |

This change does not write those variables into `.env`, Vercel, or the seed path. Seed and demo stay `AUDIT_PLAYWRIGHT=0` and `DATAFORSEO_MODE=mock`.

## Tests

Hermetic fixtures only. The test process does not open a listening socket, resolve public DNS, import Playwright, import `@vercel/sandbox`, or call DataForSEO. Each new test passes a fetcher, a DNS map, a `PageRenderer`, and an `AgentPlanner`.

Existing audit tests keep their fixture sites and their assertions. New cases:

1. Sitemap fixture with more than 25 documents. The record is `sitemap_files` with `kept = 25` and `dropped` equal to the unread remainder. Crawl result still lists the pages those 25 documents contained.
2. A page with 401 qualifying anchors. `links_per_page` has `limit = 400`, `seen = 401`, `dropped = 1`.
3. Page cap 2 against a fixture site with more URLs. `page_cap.dropped` equals the queue left. `coverage` follows the existing rule.
4. A clock that trips the duration budget. `duration` is present, `coverage` is `partial`, and a second `crawlSite` call with `resume` fetches the next URL and does not refetch the first.
5. A body longer than 1,000,000 bytes. `response_bytes.seen` is the full length and the stored raw capture, when the capture flag is on in that test, is the prefix.
6. Capture flag on. One shell URL produces a `raw` row and a `rendered` row with the same `document_key` and different bodies. Capture flag off produces neither row and still produces truncation records.
7. With `AUDIT_RENDER=1`, the renderer is called twice for a shell URL, once with `desktop` and once with `mobile`. With the flag off, the disabled renderer is the one selected and the fixture renderer is not invoked.
8. SSRF map cases listed in the SSRF section, including the redirect to loopback and the private subresource. The public project URL is fetched.
9. Scripted planner: two steps, a quote that occurs in the fixture body, and a second claim whose quote does not. The first is support. The second is an error outcome for that question. The trace is stored.
10. Planner that tries a ninth step. The trace has 8 steps, `agent_steps.dropped >= 1`, outcome `partial`.
11. All four metrics on one fixture project. Probe rate uses `allowed / (allowed + blocked)` and reports the error and unknown counts. Readiness denominator is 8. Retrieval denominator excludes unknowns. Citation rate still comes from `aeoKpis` and ignores the new tables.
12. `AUDIT_PLAYWRIGHT=1` with no renderer host does not call a launch function. The test injects a launch spy and expects zero calls.

## Implementation order, after approval

1. Truncation records on the existing crawl, plus the hermetic tests for caps and resume.
2. Shared SSRF guard on the live fetcher and the probe, with the DNS-map tests.
3. `audit_page_captures` and the capture flag, default off.
4. `PageRenderer`, the disabled adapter, and the fixture. Remove `chromium.launch()` from the production path.
5. Device profiles on the port.
6. Planner port, evaluator, `aeo_agent_runs`, flag off.
7. AI user-agent probes, flag off.
8. Sibling Function adapter at `POST /api/render`. It authorizes with the existing schedule bearer, launches only when `AUDIT_RENDER=1` and a launcher is available, and applies both device profiles plus the subresource guard. Packages stay out of this deploy.

## Owner decisions (2026-11-23, 8:36 AM EST)

1. **Host.** Sibling Vercel Function using `puppeteer-core` and `@sparticuz/chromium`. Sandbox and an external container are not the plan.
2. **Large functions.** `VERCEL_SUPPORT_LARGE_FUNCTIONS` is allowed only if a deploy needs it, and only after a separate explicit owner approval. This work does not set it.
3. **HTML cap.** 1,000,000 bytes. No Blob storage. The tail is dropped and recorded as `response_bytes` or `render_bytes`.
4. **Profiles.** Both `desktop` and `mobile` whenever rendering is on.
5. **Agent bounds.** 8 steps, 5 pages, 60 seconds, 5 prompts per run.
6. **Subresources.** Public third-party URLs are allowed. Private addresses are blocked. The cap is 40 per navigation.
7. **Planner.** No live model. The deterministic substring check is the evaluator.

Migrations for this work start at `drizzle/0013`, because open PRs 61 and 63 both already use `0012`. Nothing in this work is applied to production.
