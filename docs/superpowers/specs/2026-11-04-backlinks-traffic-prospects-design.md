# Backlinks, Traffic, and Prospects (v1)

Bake More Pies · 4 November 2026

This is the on-demand Research slice that lets staff run Semrush-style domain checks inside seo-platform before cutoff QA. It does not clone Backlink Analytics, and it does not add a scheduled job.

## Shape

Prospect lookups stay on the seeded system project (`system_key = prospects`, shared monthly budget, hidden from the project directory and the project switcher). The workspace link is **Prospects** at `/prospects`. `/domain-overview` redirects there. The page has its own subnav: Domain, Traffic, Backlinks. Domain is the existing overview (history, top pages, top keywords).

Client projects gain two Research subtabs, **Traffic** and **Backlinks**, next to Domain, Keywords, Competitors, and Content. Both routes exist. Search Console stays off the project tabs. The monthly research plan is unchanged and does not call Backlinks.

## Traffic

One Labs call, `labs.bulk_traffic_estimation`, the same endpoint the Competitors panel already uses. A client run always includes the primary domain, and can include saved competitors and one typed domain. A Prospects run sends only typed domains. `prospects.example` is never a vendor target. Organic and paid estimates show together. Cache TTL stays 14 days. The Competitors panel still estimates the saved set and links to the Traffic page.

## Backlinks

Three DataForSEO Backlinks live calls, quoted together and run through `runParallelCached`:

| UI | Endpoint | What v1 keeps |
|---|---|---|
| Summary | `POST /v3/backlinks/summary/live` | Referring domains, backlinks, rank, spam score, broken links |
| Referring domains | `POST /v3/backlinks/referring_domains/live` | Top rows by rank. Default 25, max 100 |
| Linking pages | `POST /v3/backlinks/backlinks/live` | `mode=one_per_domain`, ordered by referring-domain rank |

Shared task fields: `backlinks_status_type=live`, `exclude_internal_backlinks=true`, `rank_scale=one_hundred`. A page target is an absolute URL and does not include subdomains. A domain target does. Rank in the UI is this 0–100 score, not Semrush Authority Score.

Each call is its own cache row (`backlinks.summary`, `backlinks.referring_domains`, `backlinks.backlinks`) with a 14-day TTL, a Bypass cache checkbox, and Simulated / Live badges. The pre-flight guard uses the published live rate of $0.024 per task plus $0.000036 per row. The ledger stores the response `cost`. Mock mode uses fixtures, including a pinned Riverbend profile, and does not touch the network.

No Neon migration. Endpoint ids are text on `api_cache` and `api_spend`.

## Out of scope

Backlink gap, anchor reports, new/lost time series, spam disavow, and the MCP action server.
