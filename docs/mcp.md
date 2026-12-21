# MCP action server

ChatGPT, Claude Desktop, and Grok can call the platform over a remote MCP endpoint. The server runs inside this Next.js app. It does not start a separate OAuth login for those products. Callers present the same shared secret the schedule routes already use.

## Endpoint

`POST https://<your-deployment>/api/mcp`

The transport is stateless Streamable HTTP. The response is a single JSON-RPC body. `GET` is rejected so a client does not hold a serverless function open for a notification stream. `DELETE` is accepted and does nothing beyond the protocol handshake.

There is no per-user session. Every request, including `initialize` and `tools/list`, must carry the secret.

## Auth

The secret is `SCHEDULE_SECRET`, the same value n8n sends to `/api/schedule/*`. Set it on Vercel. Do not prefix it with `NEXT_PUBLIC_`. An empty value disables the route with **503**. A missing or wrong credential is **401**. The handler does not log the header or the secret.

Send either header:

- `Authorization: Bearer <SCHEDULE_SECRET>`
- `x-api-key: <SCHEDULE_SECRET>`

If both are present they must be the same secret. Do not put the secret in the URL. Query strings land in access logs.

`DATAFORSEO_MODE`, `DATAFORSEO_LOGIN`, `DATAFORSEO_PASSWORD`, and `AUDIT_MODE` behave exactly as they do in the dashboard. Research tools are cache-first unless the tool argument `refresh` is true. A true refresh still stops at the project’s monthly budget. Audits never call DataForSEO.

## Tools

| Tool | What it runs |
| --- | --- |
| `list_projects` | Project ids, domains, seeds, market, and the Prospects system project. Read-only. |
| `run_site_audit` | Starts the Audit tab crawl for one `projectId` and returns immediately with `status: "started"` and `auditRunId`. Optional `pageCap`. A crawl already running returns that run with `status: "running"`. |
| `get_site_audit_status` | Reads one audit run. Optional `auditRunId`; otherwise the latest run for `projectId`. Returns status, timing, pages, issues, coverage, pass, note, and `needsAnotherPass`. Does not crawl. |
| `refresh_domain_research` | Domain tab: rank overview, history, top pages, ranked-keyword sample. |
| `refresh_competitor_research` | Competitors tab: overlap and keyword gap for 1–3 saved competitors. |
| `refresh_keyword_research` | Keywords tab: ranked keywords, plus ideas and overview from saved seeds. |
| `run_aeo_check` | Monthly AEO check: ChatGPT, Perplexity, Gemini, Google AI Overviews, Claude, and Grok. |
| `refresh_traffic` | Traffic estimates for the project, or a prospect domain. |
| `refresh_backlinks` | Backlink summary, referring domains, and links. |

Each tool returns JSON with `ok`, `status` (`ok`, `error`, `skipped`, `partial`, `started`, or `running`), `costUsd`, `error`, `summary`, and counts. `run_site_audit` returns before the crawl finishes. `get_site_audit_status` reports the audit run status (`running`, `completed`, or `failed`). Ideas and overview are skipped when seed keywords are empty. The domain name is not used as a keyword. `run_aeo_check` does not force a new pull when a check finished within 30 days.

`refresh_traffic` with `scope: "prospect"` and `refresh_backlinks` with a `target` are how you look up a domain on the Prospects project. Prospects itself (`prospects.example`) is not a site.

## Connect Claude Desktop

1. Open **Customize → Connectors → Add custom connector**.
2. Name it `Bake More SEO`. Server URL: `https://<your-deployment>/api/mcp`.
3. Authentication: **No sign-in**. Leave OAuth client id and secret empty.
4. Under **Request headers**, add `authorization` with the value `Bearer <SCHEDULE_SECRET>` (the word Bearer, a space, then the secret). Claude sends that value unchanged. Mark the header required.
5. You can use `x-api-key` instead, with the secret alone and no `Bearer` prefix.

If the dialog has no Request headers section, that account does not have the header beta yet. Use Claude Code instead:

```bash
claude mcp add --transport http seo-platform https://<your-deployment>/api/mcp \
  --header "Authorization: Bearer $SCHEDULE_SECRET"
```

Remote servers in `claude_desktop_config.json` are ignored. Use the connector dialog or Claude Code.

## Connect ChatGPT

ChatGPT’s custom MCP form (Plugins → Add custom MCP server, Developer mode) offers OAuth, no authentication, or a mix of the two. It does not have a field for this app’s bearer secret, and this server does not implement an OAuth login.

Use a ChatGPT or Codex client that can attach a header, and point it at `https://<your-deployment>/api/mcp`:

- Header `Authorization` with value `Bearer <SCHEDULE_SECRET>`, or
- Header `x-api-key` with the secret alone.

Do not choose the OAuth option. A connector saved as “No authentication” receives **401** and cannot call tools. Do not append the secret to the URL.

## Connect Grok

Grok’s connector can store a header. Leave OAuth blank.

In Grok, ask it to add a custom remote MCP server and confirm the card before it saves:

- Name: `Bake More SEO`
- URL: `https://<your-deployment>/api/mcp`
- Header `Authorization`: `Bearer <SCHEDULE_SECRET>`
- Or header `x-api-key`: the secret alone

From Grok Build:

```bash
grok mcp add --transport http seo-platform https://<your-deployment>/api/mcp \
  --header "Authorization: Bearer $SCHEDULE_SECRET"
```

In `~/.grok/config.toml`, prefer an env reference over a pasted secret:

```toml
[mcp_servers.seo-platform]
url = "https://<your-deployment>/api/mcp"
enabled = true
headers = { "Authorization" = "Bearer ${SCHEDULE_SECRET}" }
```

## Check from a shell

```bash
curl -s -X POST "https://<your-deployment>/api/mcp" \
  -H "Authorization: Bearer $SCHEDULE_SECRET" \
  -H "Content-Type: application/json" \
  -H "Accept: application/json, text/event-stream" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
```

A missing header is 401. An empty `SCHEDULE_SECRET` is 503.
