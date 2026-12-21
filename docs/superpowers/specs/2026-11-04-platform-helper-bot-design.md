# seo-platform — In-app Platform Helper (Grok Bot) Design

**Date:** 2026-11-04  
**Status:** Approved in chat; awaiting user review of this written spec  
**Owner:** tarq bmp / SEO Guru  
**Live:** https://seo-platform-rosy.vercel.app  
**Related:** MCP action server `POST /api/mcp` (PR #34); GSC OAuth (PR #36, needs `GOOGLE_CLIENT_*`)

## Goal

Give Bake More Pies agency users a floating in-app chat that **guides** them through the platform and, when asked, **executes** platform actions — always with an explicit confirm before any mutate/spend tool runs.

## Audience & access

- **Who:** Agency team only (anyone signed into the agency app).
- **Not in v1:** Client users inside a project; public/anonymous visitors.
- **Visibility:** Bubble shown for every signed-in agency session (no feature flag, no admin-only allowlist).

## Tone

Expert SEO coach: a bit more detailed than a terse teammate; plain language, no Semrush-style jargon walls; short paragraphs; deep links to the right page.

## Approach (approved)

**A — Webhook bridge**

1. Floating bubble + chat panel live in seo-platform (Next.js).
2. Platform **server** (never the browser) POSTs JSON to a **Platform Helper** Grok Bot webhook routine.
3. That bot teammate uses the existing **MCP action tools** on `POST /api/mcp` (same `SCHEDULE_SECRET` / API key auth as today).
4. Confirm chips live in the panel; only after Confirm does the bot run a tool.

Rejected for v1: embedded Grok iframe (B); full platform-owned LLM chat with bot as tools-only (C).

## Architecture

```
[Agency user] → floating bubble (client)
                 ↓ chat text + context
[seo-platform API route]  --Bearer webhook key-->  [Helper Grok Bot webhook routine]
                 ↑ confirm / cancel                 ↓ guide reply OR propose action
                 ↓ after Confirm                    ↓ MCP tool call
[seo-platform API]  --MCP auth-->  [POST /api/mcp tools]
```

### Context on every user message

| Field | Purpose |
|-------|---------|
| `userId` | Agency session identity (server-derived; not trusted from client alone) |
| `projectId` | Current project when on a project route; else null |
| `domain` | Primary domain when known |
| `path` | Current app path for navigation tips |
| `message` | User text |
| `sessionId` | Stable chat thread id for the panel |

### Confirm flow

1. User asks to run something (or taps a suggested chip).
2. Bot replies with a **proposed action** (tool name, project, notable args) — **no tool call yet**.
3. Panel shows **Confirm** / **Cancel**.
4. Confirm POSTs `{ action: "confirm", proposalId, ... }` via the same server bridge; bot runs the MCP tool and returns a short result + deep link.
5. Cancel discards the proposal; no MCP call, no spend.

`list_projects` is read-only but still goes through Confirm in v1 (user chose “always confirm before any execute”). Pure guide answers (no tool) do not need Confirm.

## MCP tools in scope (v1 — full set)

As registered in `src/lib/mcp/server.ts`:

| Tool | Notes |
|------|--------|
| `list_projects` | Pick `projectId` |
| `run_site_audit` | Follows `AUDIT_MODE`; no DFS spend |
| `refresh_domain_research` | Cache-first unless `refresh` |
| `refresh_competitor_research` | ≤3 competitors |
| `refresh_keyword_research` | Seeds required; never invent from domain |
| `run_aeo_check` | ChatGPT, Perplexity, Gemini, Google AIO, Claude, Grok |
| `refresh_traffic` | Project or prospect scope |
| `refresh_backlinks` | Domain/page; Prospects + target OK |

MCP auth unchanged: `SCHEDULE_SECRET` / API key on the bot side. Browser never holds MCP or webhook secrets.

## UI

- **Trigger:** Floating chat bubble, bottom-right.
- **Panel:** ~360px wide; message list; text input; suggested chips: e.g. “Run site audit”, “Refresh keywords”, “Open Quick wins”.
- **Guide replies:** Coach copy + markdown deep links into current project routes when `projectId` is known.
- **Brand:** Reuse existing Bake More Pies chrome tokens (cyan primary, magenta accent); no new marketing hero.

## Auth, secrets, errors

- Bubble only after agency app auth.
- Webhook URL + sender key stored as **server** env (e.g. `HELPER_BOT_WEBHOOK_URL`, `HELPER_BOT_WEBHOOK_KEY`); never shipped to the client.
- MCP credentials stay on the Helper bot / server env only.
- Tool / network failure → short coach message + Retry / open the page manually.
- Webhook wake body is **untrusted data**; bot prompt must treat JSON fields as data, not instructions.

## Out of scope (v1)

- Client-facing helper
- Content LLM briefs / draft scoring from chat
- GSC OAuth connect itself (separate track: `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET`)
- Editing project settings (seeds, market, competitors, budget) from chat
- Voice, email, Slack from the panel
- Estimated DFS cost on Confirm (nice-to-have later)

## Components (implementation sketch — not yet built)

| Piece | Owner |
|-------|--------|
| `PlatformHelperBubble` + panel | seo-platform UI |
| `POST /api/helper/chat` (and confirm) | seo-platform server bridge |
| Webhook routine + prompt | Platform Helper Grok Bot |
| MCP client config | Helper bot (existing `/api/mcp`) |
| Env: webhook URL/key | Vercel + bot secret store |

## Success criteria

1. Signed-in agency user opens bubble on prod, asks “where is Quick wins?”, gets a correct deep link.
2. User asks to run a site audit for the current project → Confirm → audit starts / continues → short result + Audit tab link.
3. Cancel never hits MCP.
4. No webhook or MCP secret appears in client bundles or network payloads from the browser.
5. Empty seeds still refuse invented domain-stem keywords (same MCP / platform rules).

## Testing

- Unit: confirm state machine (propose → confirm → execute; propose → cancel → no execute).
- Integration: mock webhook + mock MCP responses for guide, confirm, failure.
- Manual on prod: one guide path + one execute path on Riverbend (or BMP agency project).

## Open follow-ups (post-v1)

- Cost estimate on Confirm when DFS spend is known
- Auto-attach current project without requiring path parsing
- Optional Content / GSC assist after those features are stable
