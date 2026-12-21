# Semrush Replacement SEO Platform — Design Spec

**Date:** 2026-10-26  
**Status:** Draft for review  
**Owner:** tarq bmp / SEO Guru  

## Goal

Replace a ~$1,200/mo incomplete Semrush subscription with a cheaper, long-term-efficient internal platform that covers keyword research, competitor research, traffic estimates, and owned site audits (technical, on-page, AEO) for ~80 client projects (own brands + client sites).

**Non-goal (v1):** full Semrush UI parity, DIY web-scale backlink index, DIY search-volume database, rank tracking product.

## Strategy: phased ownership

Cheapest efficient long-term path:

1. **Own** audits/crawls, project workflows, caching, reporting, and site-fix delivery.
2. **Rent** hard-to-build indexes via pay-as-you-go APIs: keyword metrics, competitor organic data, traffic estimates.
3. **Defer** backlinks from v1; later add Common Crawl for cheap domain-level prospecting and/or a small rented live-backlink budget when needed.
4. **Expand ownership** only for line items that stay expensive for 3+ months (e.g. tracked SERPs for a fixed keyword set).

Do **not** attempt to own keyword volume/KD or a live page-level backlink graph in v1 — those are usually more expensive to DIY than to rent once engineering time is counted.

## Users and scale

- Agency operators managing own brands (e.g. Riverbend, Homeschool Hive) plus client sites.
- Target: ~80 projects (one primary domain per project, optional competitor domains).
- Success: daily keyword, competitor, and audit work runs in this app without opening Semrush.

## Architecture

Four layers:

1. **Ingest (rented)** — DataForSEO (or equivalent PAYG) for keywords, competitor organic data, traffic estimates. All responses cached.
2. **Crawl (owned)** — Internal crawler for technical / on-page / AEO audits; writes issues to the database.
3. **App (owned)** — Next.js dashboard + Postgres: projects, research views, audit results, spend visibility.
4. **Ops (owned)** — n8n schedules monthly/periodic refreshes; Asana for fix tasks; WordPress / Shopify / Webflow connectors apply approved changes.

```text
[n8n schedules] ──► [App API]
                       │
         ┌─────────────┼─────────────┐
         ▼             ▼             ▼
   [Cache/DB]    [DataForSEO]   [Audit crawler]
         │             │             │
         └─────────────┴─────────────┘
                       ▼
              [Dashboard / reports]
                       ▼
         [Asana] [WP / Shopify / Webflow]
```

## v1 modules

Build order:

1. **Projects & cache** — CRUD for clients/domains/competitors; API response cache keyed by endpoint + params + TTL.
2. **Keyword research** — volume/KD/ideas and “keywords this domain ranks for.”
3. **Competitor research** — organic overlap, gap keywords, side-by-side traffic estimates.
4. **Site audit (owned)** — crawl → issue list (technical, on-page, AEO) → prioritized fixes → optional export to Asana → optional apply via CMS connectors.
5. **Reporting** — per-client views in the dashboard; scheduled refresh via n8n.
6. **Cost controls** — per-project API budget, account-level spend view, cache hit metrics.

**Explicitly out of v1**

- Backlinks (rented or Common Crawl) — deferred by product decision.
- Rank tracking product / continuous SERP farm.
- DIY search-volume index.
- Polished marketing-site UI; internal ops dashboard is enough.

## Stack

| Concern | Choice | Why |
|--------|--------|-----|
| Dashboard | Next.js app | Real UI in v1 (required) |
| Database | Postgres (Neon/Vercel-class) | Projects, cache, audit issues |
| Data vendor | DataForSEO PAYG | Keywords, competitors, traffic; no seat/project caps |
| Orchestration | Existing n8n | Schedules without new infra |
| Crawler | Owned workers (HTTP + HTML parse; Playwright where JS required) | Audits stay cheap at 80 sites |
| Tasking | Asana (already connected) | Fix workflow |
| CMS apply | WordPress / Shopify / Webflow connectors | Delivery for approved fixes |
| Docs/export | Google Sheets/Docs as optional export, not primary UI | Dashboard is source of truth |

## Data flow

1. Operator creates a project (domain + optional competitors).
2. On demand or on schedule, jobs request keyword/competitor/traffic data.
3. App checks cache; on miss, calls DataForSEO, stores raw + normalized rows with TTL and cost.
4. Audit job crawls the client site, scores issues, stores them.
5. Dashboard shows research + audit; operator exports fixes to Asana and/or applies approved changes via CMS.
6. Cost dashboard shows spend per project and cache savings.

### Suggested cache TTLs (v1 defaults)

- Keyword metrics (volume/KD): 30 days  
- Domain organic keyword snapshots: 14 days  
- Competitor comparison snapshots: 7–14 days  
- Traffic estimates: 14 days  
- Audit crawl results: until next scheduled crawl (or manual re-run)

## Cost model (targets)

Relative to ~$1,200/mo Semrush:

- **Steady-state target (lean–typical):** ~$300–700/mo data APIs + ~$50–200/mo app/crawler infra.
- **Heavy research months:** data can spike toward ~$800–1,500; cache and budgets must prevent this becoming the default.
- Cancel Semrush when modules 2–4 cover daily work (after Phase B).

Primary cost drivers: rows pulled per client per refresh, re-run frequency, live SERP use (avoid in v1).

## Rollout

**Phase A (weeks 1–2)**  
Scaffold Next.js + Postgres; projects CRUD; DataForSEO client + cache; keyword + competitor dashboard views.

**Phase B (weeks 2–4)**  
Owned crawler + audit UI (technical / on-page / AEO); Asana export; CMS apply paths for approved fixes.

**Phase C (week 4+)**  
n8n schedules for ~80 clients; report pages; API spend dashboard. Cancel Semrush when A+B are trusted in daily use.

**Phase D (later)**  
Common Crawl domain-level backlink prospecting; optional tracked-SERP ownership; drop rented endpoints that usage shows are worth owning.

## Error handling and safety

- Data vendor failures: show last good cache + error; do not infinite-retry paid calls.
- Budget guardrails: hard stop or warn when a project exceeds monthly API budget.
- CMS writes: only apply fixes the operator explicitly approves; draft/preview before publish where the connector allows.
- Secrets: DataForSEO credentials in env/secret store only; never in client-side code.
- Multi-tenant isolation: every query scoped by project/org; no cross-client data leakage in UI or exports.

## Testing

- Unit: cache keying/TTL, cost accounting, audit rule evaluations.
- Integration: DataForSEO client against sandbox/fixture responses; crawler against fixture HTML sites.
- Manual: one own brand + one client site end-to-end (research → audit → Asana → one approved CMS fix).
- Load: simulate 80-project monthly refresh and verify spend stays in target band with caches warm.

## Open decisions (resolved in this spec)

- Approach: PAYG data + owned audits (not full DIY indexes, not thin Semrush wrapper).  
- Ownership path: phased.  
- Audience: own brands + clients (~80).  
- v1 UI: real app dashboard (not Sheets-only).  
- Backlinks: out of v1.  
- Rank tracking: out of v1.

## Future work (not v1)

- Backlink module (Common Crawl and/or rented live API).  
- Rank tracking for selected keywords.  
- AEO-specific monitoring (AI answer citations) beyond on-page schema/content checks.  
- Client-facing read-only portals if needed later.
