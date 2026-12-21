# Livelier BMP UI Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the SEO ops dashboard feel more alive and on-brand with a darker Bake More Pies chrome, clearer hierarchy, KPI cards, warmer empty states, and subtle motion — without changing research, audit, report, spend, cache, budget, or n8n behavior.

**Architecture:** CSS-token and shell chrome updates in `globals.css` + `shell.tsx`, plus small presentational React components (`PageHeader`, `EmptyState`, enhanced `Stat`/`KpiStrip`) wired into existing pages. No new routes, stores, or API clients.

**Tech Stack:** Next.js App Router, React Server Components where pages already are, client components only for shell/theme (existing), Tailwind v4 + existing BMP CSS variables in `src/app/globals.css`, Poppins via `next/font`.

## Global Constraints

- Spec source of truth: `docs/superpowers/specs/2026-10-26-livelier-bmp-ui-design.md`
- Poppins only (no Coolvetica / Caveat)
- No giant hero gradients or landing-page layouts inside product routes
- No changes to API routes, DataForSEO/mock modes, crawl logic, n8n schedules, or schema
- Gold (`#fbb70d`) remains win/positive only (not warnings)
- Cyan `#078dd5` primary interactive; Magenta `#bf138b` brand/active; Blush `#ffd6e8` hover/soft selected; Ink `#0f1a1f` / Deep `#0a1418` for dark chrome
- Primary buttons: cyan fill with **ink** text for WCAG AA (already in PR #4 light mode)
- Standing delivery: open PR then merge to `main` for Vercel production
- Verify: `npm test`, `npm run typecheck`, `npm run build` all pass

## File map

| File | Responsibility |
|------|----------------|
| `src/app/globals.css` | Dark shell tokens for `.topbar`/`.sidebar`, page-header strip, empty-state, motion, table row height, active-nav cyan pip |
| `src/components/shell.tsx` | Ensure logo lockup 32–40px mark + white wordmark on dark topbar; nav active states use new classes |
| `src/components/page-header.tsx` | Create: blush→white header strip (title + lede + optional actions) |
| `src/components/empty-state.tsx` | Create: 64px BMP mark + sentence + cyan CTA |
| `src/components/stats.tsx` | Enhance Stat cards (shadow-md, bigger mono number); optional `KpiStrip` wrapper |
| `src/app/page.tsx` | Projects: PageHeader + KPI strip + EmptyState |
| `src/app/reports/page.tsx` | PageHeader + keep/enhance KPI Stat grid + EmptyState |
| `src/app/spend/page.tsx` | PageHeader + KPI polish |
| `src/app/projects/[projectId]/page.tsx` | Overview KPI strip when data exists; warmer empties |
| `src/components/project-directory.tsx` | No behavior change; rely on table CSS |
| `src/app/projects/new/page.tsx` (and other empties) | Swap `.empty` blocks to `EmptyState` where copy fits |
| `public/brand/bmp-mark-color.png` | Existing asset — reuse for empty states |

---

### Task 1: Shell chrome CSS (dark ink topbar + sidebar)

**Files:**
- Modify: `src/app/globals.css`
- Modify: `src/components/shell.tsx` (only if class names need a wrapper; prefer CSS)

**Interfaces:**
- Consumes: existing `.topbar`, `.sidebar`, `.lockup`, `.wordmark`, `.nav-link` classes
- Produces: dark-chrome shell that matches spec without breaking light/dark theme toggle for the main canvas

- [ ] **Step 1: Update shell surface tokens in CSS**

In `src/app/globals.css`, change `.topbar` and `.sidebar` so the chrome is deep ink by default (product chrome), while `main` canvas stays light muted:

```css
.topbar {
  position: sticky;
  top: 0;
  z-index: 20;
  display: flex;
  height: var(--header-height); /* 56px / 3.5rem already */
  align-items: center;
  gap: 0.75rem;
  border-bottom: 1px solid color-mix(in srgb, #ffffff 10%, transparent);
  background: var(--bmp-ink-deep); /* #0a1418 */
  padding: 0 1rem;
  color: #f7f7f7;
  backdrop-filter: none;
}

.topbar .wordmark {
  color: #ffffff;
  font-weight: 600;
}

.topbar .select,
.topbar .btn-ghost,
.topbar .mode-chip,
.topbar .theme-toggle {
  /* keep controls readable on dark chrome — light text / translucent borders */
  border-color: color-mix(in srgb, #ffffff 18%, transparent);
  background: color-mix(in srgb, #ffffff 6%, transparent);
  color: #f7f7f7;
}

.topbar .select option {
  color: var(--bmp-ink);
  background: #fff;
}

.sidebar {
  position: sticky;
  top: 0;
  display: flex;
  height: 100vh;
  width: var(--sidebar-width);
  flex-shrink: 0;
  flex-direction: column;
  border-right: 1px solid color-mix(in srgb, #ffffff 10%, transparent);
  background: var(--bmp-ink); /* #0f1a1f */
  color: #f7f7f7;
  transition: width 160ms ease;
}

.sidebar .kicker {
  color: color-mix(in srgb, #f7f7f7 55%, transparent);
}

.sidebar .nav-link {
  color: color-mix(in srgb, #f7f7f7 88%, transparent);
}

.sidebar .nav-link:hover {
  background: color-mix(in srgb, var(--bmp-blush) 18%, transparent);
  color: #fff;
}

.sidebar .nav-link[aria-current="page"],
.sidebar .nav-link[data-active="true"] {
  background: color-mix(in srgb, var(--bmp-blush) 22%, transparent);
  color: #fff;
  box-shadow: inset 3px 0 0 var(--bmp-cyan); /* cyan left edge per spec */
  position: relative;
}

/* Magenta pip on active — small dot after icon or via ::before */
.sidebar .nav-link[data-active="true"]::after {
  content: "";
  width: 6px;
  height: 6px;
  border-radius: 999px;
  background: var(--bmp-magenta);
  margin-left: auto;
}

.lockup img {
  width: 36px; /* within 32–40px */
  height: 36px;
  flex-shrink: 0;
}
```

Also ensure `.dark` mode deepens canvas as today; shell stays ink in both themes (approved darker professional shell).

- [ ] **Step 2: Visual sanity on shell.tsx**

Confirm logo uses `/brand/bmp-mark-color.png`, wordmark “Bake More Pies” with optional ®. Do not shrink mark below 32px. If theme toggle / mode chip need class tweaks for contrast on ink, add them in `shell.tsx` (e.g. `className="… topbar-control"`).

- [ ] **Step 3: Manual check**

Run `npm run dev` and confirm: unmistakable logo, dark header+sidebar, light main canvas, mock badge still visible.

- [ ] **Step 4: Commit**

```bash
git add src/app/globals.css src/components/shell.tsx
git commit -m "style: dark BMP ink shell with prominent logo lockup"
```

---

### Task 2: PageHeader, EmptyState, motion tokens

**Files:**
- Create: `src/components/page-header.tsx`
- Create: `src/components/empty-state.tsx`
- Modify: `src/app/globals.css`

**Interfaces:**
- Produces:
  - `PageHeader({ kicker?: string; title: string; description?: React.ReactNode; actions?: React.ReactNode })`
  - `EmptyState({ title: string; description?: string; action?: { href: string; label: string } })`

- [ ] **Step 1: Add CSS for page header, empty state, motion**

```css
.page-header {
  margin: -1.25rem -1rem 1rem;
  padding: 1.25rem 1rem 1.15rem;
  background: linear-gradient(180deg, color-mix(in srgb, var(--bmp-blush) 55%, #fff) 0%, var(--background) 100%);
  border-bottom: 1px solid var(--border);
}

@media (min-width: 768px) {
  .page-header {
    margin-left: -1.5rem;
    margin-right: -1.5rem;
    padding-left: 1.5rem;
    padding-right: 1.5rem;
  }
}

.dark .page-header {
  background: linear-gradient(180deg, color-mix(in srgb, var(--bmp-blush) 18%, var(--background)) 0%, var(--background) 100%);
}

.empty-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
  gap: 0.75rem;
  border: 1px solid var(--border);
  border-radius: var(--radius);
  background: var(--card);
  box-shadow: var(--bmp-shadow-md);
  padding: 2.5rem 1.5rem;
}

.empty-state img {
  width: 64px;
  height: 64px;
}

@keyframes bmp-fade-in {
  from { opacity: 0; transform: translateY(4px); }
  to { opacity: 1; transform: translateY(0); }
}

.main-enter {
  animation: bmp-fade-in 160ms ease-out;
}

@media (prefers-reduced-motion: reduce) {
  .main-enter,
  .sidebar,
  .nav-link,
  .data-table tbody tr {
    animation: none !important;
    transition: none !important;
  }
}
```

Tighten table rows toward 36–40px:

```css
.data-table th,
.data-table td {
  padding-top: 0.4rem;
  padding-bottom: 0.4rem;
}
```

- [ ] **Step 2: Implement components**

```tsx
// src/components/page-header.tsx
import type { ReactNode } from "react";

export function PageHeader({
  kicker,
  title,
  description,
  actions,
}: {
  kicker?: string;
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <header className="page-header">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          {kicker ? <p className="kicker">{kicker}</p> : null}
          <h1 className="page-title">{title}</h1>
          {description ? <div className="lede mt-1 max-w-2xl">{description}</div> : null}
        </div>
        {actions ? <div className="flex flex-wrap gap-2">{actions}</div> : null}
      </div>
    </header>
  );
}
```

```tsx
// src/components/empty-state.tsx
import Link from "next/link";

export function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description?: string;
  action?: { href: string; label: string };
}) {
  return (
    <div className="empty-state">
      <img src="/brand/bmp-mark-color.png" alt="" width={64} height={64} />
      <p className="section-title">{title}</p>
      {description ? <p className="lede max-w-md">{description}</p> : null}
      {action ? (
        <Link href={action.href} className="btn btn-primary mt-2">
          {action.label}
        </Link>
      ) : null}
    </div>
  );
}
```

- [ ] **Step 3: Wire `main-enter` on `<main>` in `shell.tsx`**

Add `className="… main-enter"` to the existing `<main id="main" …>` element.

- [ ] **Step 4: Commit**

```bash
git add src/components/page-header.tsx src/components/empty-state.tsx src/app/globals.css src/components/shell.tsx
git commit -m "feat: page header, mark empty states, and reduced-motion-aware enter animation"
```

---

### Task 3: KPI strip polish

**Files:**
- Modify: `src/components/stats.tsx`
- Modify: `src/app/page.tsx`
- Modify: `src/app/reports/page.tsx`
- Modify: `src/app/spend/page.tsx`
- Modify: `src/app/projects/[projectId]/page.tsx`

**Interfaces:**
- Consumes: existing loaders (`loadMonthRollup`, `loadPortfolio`, spend loaders, project spend/audit)
- Produces: `Stat` with stronger hierarchy; optional `KpiStrip` grid wrapper

- [ ] **Step 1: Enhance Stat**

```tsx
export function Stat({
  label,
  value,
  note,
  win,
}: {
  label: string;
  value: string;
  note?: string;
  win?: boolean;
}) {
  return (
    <div className="card p-4 shadow-[var(--bmp-shadow-md)]">
      <p className="kicker">
        {win ? <span className="win-dot" aria-hidden /> : null}
        {label}
      </p>
      <p className="mt-1 font-mono text-2xl font-semibold tabular-nums tracking-tight text-foreground">{value}</p>
      {note ? <p className="mt-1 text-xs text-muted-foreground">{note}</p> : null}
    </div>
  );
}

export function KpiStrip({ children }: { children: React.ReactNode }) {
  return <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">{children}</section>;
}
```

- [ ] **Step 2: Projects home KPIs**

In `src/app/page.tsx`, wrap title with `PageHeader`, replace dashed empty with `EmptyState`, and above the directory render:

- Projects count (filtered/list length)
- Spend vs budget (from `loadMonthRollup` + sum of budgets)
- Open audit issues if cheap to compute; else omit or show 0 from available data
- Cache hit % when available from rollup; else “—”

Reuse existing `loadMonthRollup` / portfolio helpers if already imported elsewhere — prefer one server loader call pattern already used on Reports. If open-audit aggregate is not available without a heavy query, show Projects + Spend + Budget utilization + Cache — and leave audit KPI to Reports (still satisfy “when data exists” spirit). Prefer matching the spec four cards when data is already loaded.

Layout order: PageHeader → KpiStrip → filters/search (ProjectDirectory) → table card.

- [ ] **Step 3: Reports + Spend**

Replace raw title blocks with `PageHeader`. Keep existing Stat grids but wrap in `KpiStrip`. Swap empty dashed boxes to `EmptyState` with Create project CTA (`href="/projects/new"`).

- [ ] **Step 4: Project Overview KPIs**

On `src/app/projects/[projectId]/page.tsx`, when spend/audit data exists, add a compact `KpiStrip` (simulated/live spend vs budget, cache hits from recent runs if trivial, open issues from latest audit). No new API calls beyond existing `Promise.all`.

- [ ] **Step 5: Commit**

```bash
git add src/components/stats.tsx src/app/page.tsx src/app/reports/page.tsx src/app/spend/page.tsx src/app/projects/[projectId]/page.tsx
git commit -m "feat: KPI strips and page headers on portfolio pages"
```

---

### Task 4: Sweep remaining empties + table polish

**Files:**
- Modify pages/components that still use `className="empty"` (search the repo)
- Modify: `src/app/globals.css` if table/card gaps need tightening (`space-y-4` preferred over `space-y-6` on portfolio pages)

- [ ] **Step 1: Find remaining empties**

```bash
rg -n 'className="empty"' src
```

Replace user-facing empty blocks with `EmptyState` (keep structure for any that are tiny inline hints).

- [ ] **Step 2: Reduce large vertical gaps**

On Projects/Reports/Spend root wrappers, prefer `space-y-4` between header, KPIs, and table.

- [ ] **Step 3: Commit**

```bash
git add -A src
git commit -m "style: warmer empty states and tighter portfolio spacing"
```

---

### Task 5: Verify and ship

**Files:** none new

- [ ] **Step 1: Run checks**

```bash
npm test
npm run typecheck
npm run build
```

Expected: all pass. Fix any type/CSS regressions without changing API behavior.

- [ ] **Step 2: Spec checklist**

- [ ] Logo 32–40px unmistakable on dark topbar
- [ ] Dark ink header + sidebar; light canvas
- [ ] Blush page headers
- [ ] KPIs on Projects / Reports / Spend (and Overview when data exists)
- [ ] Empty states use 64px mark + cyan CTA
- [ ] Motion 150–200ms; `prefers-reduced-motion` disables it
- [ ] No route/API/schema changes

- [ ] **Step 3: Open PR**

Title: `Livelier BMP UI: dark shell, KPIs, empties, motion`

Body: reference `docs/superpowers/specs/2026-10-26-livelier-bmp-ui-design.md` and this plan. Note visual-only; mock/live behavior unchanged.

- [ ] **Step 4: Merge to main**

Squash or merge per repo norm so Vercel production updates immediately.

---

## Spec coverage self-check

| Spec item | Task |
|-----------|------|
| Dark ink topbar 56px | Task 1 |
| Logo 32–40px + white wordmark | Task 1 |
| Dark sidebar + blush/magenta/cyan active | Task 1 |
| Light muted canvas | Task 1 (unchanged background) |
| Blush page headers | Task 2 |
| KPI strip Projects/Reports/Spend/Overview | Task 3 |
| Mark-forward empty states | Task 2 + 4 |
| Table soft card / blush hover / compact rows | Task 1–2 CSS (hover already exists) |
| Motion + reduced-motion | Task 2 |
| No API/schema changes | All tasks |
| Auto-merge to main | Task 5 |

