# Expanded left-rail navigation (Semrush-style)

**Date:** 2026-11-04  
**Status:** Approved for implementation planning  
**Product:** seo-platform (Bake More Pies agency app)

## Problem

Getting to common tools takes 3–4 clicks today:

1. Left rail → Projects  
2. Open a project  
3. Project top tab (Research / …)  
4. Research subtab (Keywords, Traffic, …)

The left rail only lists Workspace items (Projects, Prospects, Reports, Spend). Project tools live in a second chrome layer (`ProjectNav` tabs + Research subtabs). That is unlike Semrush’s always-visible toolkit sidebar and feels slow for daily agency work.

## Goals

- Cut path-to-tool to **one click** once a project context exists.
- Put **every existing page** in an always-expanded left sidebar under fine Semrush-style section headers.
- Keep existing routes/URLs; move chrome only.
- Stay friendlier than Semrush jargon where copy already improved (Pass B/C), but match Semrush **density and discoverability**.

## Non-goals

- New pages or splitting Keywords into Ideas/Gap/etc.
- Redesigning Prospects URLs or merging Prospects into project Domain/Traffic/Backlinks.
- Visual rebrand beyond sidebar chrome.
- Changing MCP, helper bubble APIs, or research data behavior.
- Collapsible sections or a two-column icon+panel Semrush chrome (rejected for v1).

## Decisions (from design review)

| Topic | Decision |
|-------|----------|
| Where | Always-visible nested groups in the **left sidebar** |
| No project selected | Tool links jump to the **last-used project**’s matching page |
| Project top tabs / Research subtabs | **Remove** — left rail is the only project nav |
| Granularity | **One left-rail link per existing page** |
| Section expand/collapse | Always expanded (Approach A) |
| Prospects tools | Stay under Prospects (shared budget), separate from project Domain & traffic |

## Information architecture

Always-expanded left rail. Top bar keeps the project switcher.

### Workspace

- Projects → `/`
- Prospects → `/prospects`
- Reports → `/reports`
- Spend → `/spend`

### Domain & traffic (project-scoped)

- Overview → `/projects/{id}`
- Domain → `/projects/{id}/domain`
- Traffic → `/projects/{id}/traffic`
- Backlinks → `/projects/{id}/backlinks`

### Keywords (project-scoped)

- Keywords → `/projects/{id}/keywords`
- Quick wins → `/projects/{id}/quick-wins`
- Position tracking → `/projects/{id}/ranks`

### Competitive (project-scoped)

- Competitors → `/projects/{id}/competitors`

### On-page (project-scoped)

- Audit → `/projects/{id}/audit`
- Report → `/projects/{id}/report`

### Content (project-scoped)

- Content → `/projects/{id}/content`

### AEO (project-scoped)

- AEO → `/projects/{id}/aeo`

### Agency

- New project → `/projects/new`
- Import client pack → `/projects/import`

Prospects Domain / Traffic / Backlinks remain at `/prospects`, `/prospects/traffic`, `/prospects/backlinks` (unchanged). They may appear as nested links under **Prospects** in Workspace if helpful, but must not be confused with project Domain & traffic.

## Behavior

### Last-used project

- Persist `lastProjectId` in `localStorage` when:
  - the user is on any `/projects/{uuid}/…` route, or
  - the top-bar project switcher changes to a project.
- Project-scoped tool links resolve to `/projects/{lastProjectId}{suffix}`.
- If `lastProjectId` is missing or no longer in the projects list: navigate to `/` (Projects) and show a short **“Pick a project”** nudge (inline banner or toast — keep existing BMP patterns; no new toast library).
- Optional: when landing on `/` after a failed tool click, pass a query flag (e.g. `?needProject=1`) consumed once by the directory page.

### Active state

- Highlight the leaf link whose `href` matches the current pathname (exact match for tool pages; Projects active for `/` and `/projects/new` / import as appropriate).
- Project-scoped section headers are not themselves links.

### Collapse & mobile

- Desktop collapse control stays: icons-only rail; label on hover/focus/title.
- Mobile slide-over menu renders the same grouped tree.

### Helper / deep links

- Existing URLs stay stable so Platform Helper deep links and bookmarks keep working.
- Helper bubble (PR #38) mounts in Shell independently; nav redesign must not block or rewrite helper routes.

## UI / components

### Primary changes

1. **Nav config** — single source of truth (e.g. `src/lib/nav/sidebar.ts` or `src/components/sidebar-nav.tsx`) listing sections → links with `kind: "global" | "project" | "agency"`, path suffix, label, icon key.
2. **`Shell`** — render grouped sidebar from that config; resolve project hrefs with `lastProjectId`; write `lastProjectId` from pathname + switcher.
3. **`ProjectNav`** — remove from project layouts (or delete component once unused). Project pages keep `ProjectHeader` / page titles; lose tabs + Research subtabs.
4. **CSS** — extend sidebar styles for section kickers + nested `nav-link` indentation; reuse BMP tokens (cyan active, muted kickers). No new marketing fonts.

### Copy

- Section titles: **Workspace**, **Domain & traffic**, **Keywords**, **Competitive**, **On-page**, **Content**, **AEO**, **Agency**.
- Leaf labels match current page names (Domain, Keywords, Quick wins, Position tracking, etc.).

## Acceptance criteria

1. From a project context, Domain / Keywords / Traffic / Backlinks / Competitors / Content / AEO / Audit / Report / Quick wins / Position tracking / Overview are each **one click** from the left rail.
2. No Research top tab or Research subtab chrome remains on project pages.
3. With a stored last project, clicking Keywords from `/spend` lands on that project’s Keywords page.
4. With no last project, tool click lands on Projects with a pick nudge.
5. Collapsed desktop and mobile menus still expose every leaf.
6. Prospects Domain/Traffic/Backlinks still use Prospects budget routes.
7. `npm test` + `npm run typecheck` pass; no route path renames.

## Implementation notes (non-binding)

- Prefer a pure nav config + thin Shell wiring over rewriting every page.
- When removing `ProjectNav`, grep layouts under `src/app/projects/[projectId]` so no orphan imports remain.
- Coordinate with in-flight helper PR #38: rebase/merge order — nav can land on main after or beside helper; avoid editing the same Shell lines without coordination.
- Art bot spot-check optional after ship (Pass D nav density).

## Spec coverage

| Requirement | Covered |
|-------------|---------|
| Semrush-like expanded left nav | IA + Approach A |
| Always visible nested groups | Decisions |
| Last-used project | Behavior |
| Remove project tabs/subtabs | Decisions + UI |
| One link per existing page | IA |
| Prospects separate | IA + non-goals |
