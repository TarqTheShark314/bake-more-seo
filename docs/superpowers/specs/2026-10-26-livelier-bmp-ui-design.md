# Bake More Pies SEO Platform — Livelier UI Design

**Date:** 2026-10-26  
**Status:** Approved for implementation (pending user review of this written spec)  
**Owner:** tarq bmp / SEO Guru  
**Base:** Merged Bake More Pies branded UI (PR #4) on `main`  
**Live:** https://seo-platform-bmp16.vercel.app  

## Goal

Make the SEO ops dashboard feel more alive and on-brand: darker Bake More Pies chrome, a clearly visible BMP logo, clearer hierarchy, KPI cards, warmer empty states, and subtle motion — without turning the product into a marketing site or changing research, audit, report, spend, cache, budget, or n8n behavior.

## Direction (combined)

1. **Dashboard lift** — KPI strip, denser hierarchy, soft card depth, subtle motion.  
2. **Marketing-adjacent shell** — dark ink header + sidebar closer to bakemorepies.com; brand in chrome, not hero copy.  
3. **Polish pass** — clearer type hierarchy, less sparse empties, blush/cyan accents for status and actions.

## Non-goals

- No Coolvetica / Caveat (marketing-only fonts).  
- No giant hero gradients or landing-page layouts inside product routes.  
- No changes to API routes, DataForSEO/mock modes, crawl logic, n8n schedules, or schema.  
- Gold remains win/positive only (not warnings).  

## Shell & brand chrome (approved)

- **Top bar (56px):** deep ink (`#0a1418` / `#0f1a1f`) background.  
- **Logo lockup (required, prominent):** color BMP mark at **32–40px** + white Poppins 600 “Bake More Pies” (optional ® at 0.65em). Mark must be unmistakable on first glance — not a tiny favicon-only treatment.  
- Keep mock badge (cyan) and light/dark toggle on the right.  
- **Sidebar:** deep ink/charcoal; active item = blush wash + magenta pip + thin cyan left edge.  
- **Main canvas:** light muted (`#f7f7f7`) for dense tables (default). Dark theme deepens both shell and surfaces for long sessions.  
- **Page headers:** title + short subtitle on a soft blush→white fade strip (not a full marketing hero).  

## Hierarchy, KPIs, empties & motion (approved)

### KPI strip

Show on **Projects**, **Reports**, and **Spend** (and project Overview when data exists):

| Card | Source idea |
|------|-------------|
| Projects count | `projects` length / filtered count |
| Spend vs budget | month spend / sum of project budgets |
| Open audit issues | open/unresolved issue count (0 OK) |
| Cache hit % | cache hits vs lookups when available; hide or show “—” if N/A |

Card pattern: white (or dark-card) surface, soft shadow (`--shadow-md`), big mono number, small muted label, optional cyan/magenta/gold delta. One primary CTA per page remains cyan.

### Layout order

1. Blush header strip  
2. KPI strip (gap 16–24)  
3. Filters / search  
4. Table or content in a soft bordered card  

Reduce large empty vertical gaps between these blocks.

### Empty states

Centered card: **64px color BMP mark**, one short sentence, one cyan primary CTA (e.g. Create a project). Replace sparse dashed boxes.

### Tables

Soft card chrome, sticky header, blush row hover (~35%), compact rows (~36–40px), mono for spend/budget/ranks. Truncate URLs with title tooltip.

### Motion

- 150–200ms fade/slide on page enter and sidebar active change.  
- Ease on row hover.  
- Honor `prefers-reduced-motion: reduce` (disable non-essential motion).  

## Tokens

Reuse `/workspace/bmp-brand` kit already wired in PR #4 (`theme.css` / globals):

- Cyan `#078dd5` primary interactive  
- Magenta `#bf138b` brand / active  
- Gold `#fbb70d` wins only  
- Blush `#ffd6e8` hover / soft selected  
- Ink / Deep for dark chrome  

Primary buttons: cyan fill with **ink** text for WCAG AA (as in PR #4).

## Delivery

- Implement on a branch from latest `main`, open a PR, then **merge to `main` immediately** so Vercel production updates (standing preference).  
- Verify: logo visible in header, dark shell, KPIs render (including empty/zero states), empty state with mark, reduced-motion respected, `npm test` / `typecheck` / `build` pass.  
- No route or data-behavior regressions.

## Out of scope for this pass

- New features (backlinks, Semrush import, live DataForSEO credentials).  
- Art-bot full rebrand kit rewrite (use existing BMP assets).  
