# Expanded Left-Rail Navigation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace thin Workspace left rail + project top tabs/Research subtabs with an always-expanded Semrush-style left sidebar that exposes every existing page in one click (using last-used project for tool links).

**Architecture:** A pure nav config module owns the IA tree and last-project localStorage helpers. `Shell` renders that tree (global + project-scoped + agency links). Project layout drops `ProjectNav`. Existing routes/URLs stay unchanged so helper deep links keep working. Prospects Domain/Traffic/Backlinks remain under Prospects budget routes.

**Tech Stack:** Next.js App Router, React client components (`Shell` is already `"use client"`), Vitest, existing BMP CSS classes (`sidebar`, `nav-link`, `kicker`).

**Spec:** `docs/superpowers/specs/2026-11-04-expanded-left-nav-design.md` (merged via #39).

## Global Constraints

- Always-expanded nested groups in the left sidebar (no collapsible section bodies in v1).
- One left-rail link per **existing** page — do not invent new routes or split Keywords.
- Remove project top tabs and Research subtabs; left rail is the only project nav.
- Project-scoped tool links use `lastProjectId` from `localStorage`; if missing/stale → `/` with pick-project nudge (`?needProject=1`).
- Prospects Domain/Traffic/Backlinks stay at `/prospects*` — do not mix into project Domain & traffic.
- Keep all existing URL paths; chrome-only change.
- Do not block or rewrite Platform Helper (#38) APIs; if `Shell` also gains the helper bubble, rebase carefully and keep both mounts.
- Never invent niche/seed keywords from a domain name (unchanged product rule).
- Prefer small focused files; TDD for pure helpers; `npm test` + `npm run typecheck` green.

## File map

| Path | Responsibility |
|------|----------------|
| `src/lib/nav/sidebar.ts` | Section/link config + `resolveSidebarHref` + last-project key/helpers (pure where possible) |
| `src/lib/nav/last-project.ts` | `LAST_PROJECT_KEY`, read/write/clear last project id; validate against known ids |
| `tests/nav/sidebar.test.ts` | Config completeness + href resolution |
| `tests/nav/last-project.test.ts` | Persistence helpers (with fake storage) |
| `src/components/shell.tsx` | Render grouped sidebar; sync last project from pathname + switcher |
| `src/app/projects/[projectId]/layout.tsx` | Remove `<ProjectNav />` |
| `src/components/project-nav.tsx` | Delete once unused (or leave unused only if a test still imports — prefer delete) |
| `src/app/page.tsx` + small client banner OR `src/components/pick-project-nudge.tsx` | Show “Pick a project” when `?needProject=1` |
| `src/app/globals.css` (or existing sidebar CSS) | Section kicker + nested indent styles if missing |

---

### Task 1: Nav config + last-project helpers (pure)

**Files:**
- Create: `src/lib/nav/last-project.ts`
- Create: `src/lib/nav/sidebar.ts`
- Test: `tests/nav/last-project.test.ts`
- Test: `tests/nav/sidebar.test.ts`

**Interfaces:**
- Produces:
  - `export const LAST_PROJECT_KEY = "bmp-last-project-id"`
  - `export function readLastProjectId(storage: Pick<Storage, "getItem">): string | null`
  - `export function writeLastProjectId(storage: Pick<Storage, "setItem">, projectId: string): void`
  - `export function clearLastProjectId(storage: Pick<Storage, "removeItem">): void`
  - `export function resolveLastProjectId(storage: Pick<Storage, "getItem" | "removeItem">, knownIds: readonly string[]): string | null` — returns id if in `knownIds`, else clears stale and returns null
  - `export type SidebarLinkKind = "global" | "project" | "agency"`
  - `export type SidebarLink = { id: string; label: string; kind: SidebarLinkKind; href?: string; projectSuffix?: string; icon: string }`
  - `export type SidebarSection = { id: string; title: string; links: SidebarLink[] }`
  - `export const SIDEBAR_SECTIONS: SidebarSection[]` — exact IA from spec
  - `export function resolveSidebarHref(link: SidebarLink, lastProjectId: string | null): string` — project links → `/projects/{id}{suffix}` or `/?needProject=1`; global/agency use `href`

- [ ] **Step 1: Failing last-project tests**

```ts
import { describe, expect, it } from "vitest";
import {
  LAST_PROJECT_KEY,
  clearLastProjectId,
  readLastProjectId,
  resolveLastProjectId,
  writeLastProjectId,
} from "@/lib/nav/last-project";

function memoryStorage(seed: Record<string, string> = {}) {
  const map = new Map(Object.entries(seed));
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
    removeItem: (key: string) => {
      map.delete(key);
    },
  };
}

describe("last project", () => {
  it("round-trips an id", () => {
    const storage = memoryStorage();
    writeLastProjectId(storage, "abc");
    expect(readLastProjectId(storage)).toBe("abc");
    expect(storage.getItem(LAST_PROJECT_KEY)).toBe("abc");
  });

  it("clears stale ids not in known list", () => {
    const storage = memoryStorage({ [LAST_PROJECT_KEY]: "gone" });
    expect(resolveLastProjectId(storage, ["alive"])).toBeNull();
    expect(readLastProjectId(storage)).toBeNull();
  });

  it("keeps known ids", () => {
    const storage = memoryStorage({ [LAST_PROJECT_KEY]: "alive" });
    expect(resolveLastProjectId(storage, ["alive"])).toBe("alive");
  });

  it("clear removes the key", () => {
    const storage = memoryStorage({ [LAST_PROJECT_KEY]: "abc" });
    clearLastProjectId(storage);
    expect(readLastProjectId(storage)).toBeNull();
  });
});
```

- [ ] **Step 2: Run — expect FAIL**

Run: `npm test -- tests/nav/last-project.test.ts`
Expected: FAIL (module not found)

- [ ] **Step 3: Implement `last-project.ts`**

```ts
export const LAST_PROJECT_KEY = "bmp-last-project-id";

export function readLastProjectId(storage: Pick<Storage, "getItem">): string | null {
  const value = storage.getItem(LAST_PROJECT_KEY)?.trim() ?? "";
  return value.length > 0 ? value : null;
}

export function writeLastProjectId(storage: Pick<Storage, "setItem">, projectId: string): void {
  storage.setItem(LAST_PROJECT_KEY, projectId);
}

export function clearLastProjectId(storage: Pick<Storage, "removeItem">): void {
  storage.removeItem(LAST_PROJECT_KEY);
}

export function resolveLastProjectId(
  storage: Pick<Storage, "getItem" | "removeItem">,
  knownIds: readonly string[],
): string | null {
  const current = readLastProjectId(storage);
  if (!current) return null;
  if (knownIds.includes(current)) return current;
  clearLastProjectId(storage);
  return null;
}
```

- [ ] **Step 4: Failing sidebar tests**

```ts
import { describe, expect, it } from "vitest";
import { SIDEBAR_SECTIONS, resolveSidebarHref, type SidebarLink } from "@/lib/nav/sidebar";

describe("sidebar config", () => {
  it("includes required section titles", () => {
    const titles = SIDEBAR_SECTIONS.map((section) => section.title);
    expect(titles).toEqual([
      "Workspace",
      "Domain & traffic",
      "Keywords",
      "Competitive",
      "On-page",
      "Content",
      "AEO",
      "Agency",
    ]);
  });

  it("lists Keywords and Position tracking under Keywords", () => {
    const keywords = SIDEBAR_SECTIONS.find((section) => section.id === "keywords");
    const labels = keywords?.links.map((link) => link.label) ?? [];
    expect(labels).toContain("Keywords");
    expect(labels).toContain("Quick wins");
    expect(labels).toContain("Position tracking");
  });

  it("resolves project hrefs with last project", () => {
    const link: SidebarLink = {
      id: "keywords",
      label: "Keywords",
      kind: "project",
      projectSuffix: "/keywords",
      icon: "doc",
    };
    expect(resolveSidebarHref(link, "abc")).toBe("/projects/abc/keywords");
    expect(resolveSidebarHref(link, null)).toBe("/?needProject=1");
  });

  it("leaves global hrefs alone", () => {
    const link: SidebarLink = {
      id: "spend",
      label: "Spend",
      kind: "global",
      href: "/spend",
      icon: "bars",
    };
    expect(resolveSidebarHref(link, null)).toBe("/spend");
  });
});
```

- [ ] **Step 5: Implement `sidebar.ts` with exact IA**

```ts
export type SidebarLinkKind = "global" | "project" | "agency";

export type SidebarLink = {
  id: string;
  label: string;
  kind: SidebarLinkKind;
  href?: string;
  projectSuffix?: string;
  icon: string;
};

export type SidebarSection = {
  id: string;
  title: string;
  links: SidebarLink[];
};

export const SIDEBAR_SECTIONS: SidebarSection[] = [
  {
    id: "workspace",
    title: "Workspace",
    links: [
      { id: "projects", label: "Projects", kind: "global", href: "/", icon: "grid" },
      { id: "prospects", label: "Prospects", kind: "global", href: "/prospects", icon: "globe" },
      { id: "reports", label: "Reports", kind: "global", href: "/reports", icon: "doc" },
      { id: "spend", label: "Spend", kind: "global", href: "/spend", icon: "bars" },
    ],
  },
  {
    id: "domain-traffic",
    title: "Domain & traffic",
    links: [
      { id: "overview", label: "Overview", kind: "project", projectSuffix: "", icon: "grid" },
      { id: "domain", label: "Domain", kind: "project", projectSuffix: "/domain", icon: "globe" },
      { id: "traffic", label: "Traffic", kind: "project", projectSuffix: "/traffic", icon: "bars" },
      { id: "backlinks", label: "Backlinks", kind: "project", projectSuffix: "/backlinks", icon: "doc" },
    ],
  },
  {
    id: "keywords",
    title: "Keywords",
    links: [
      { id: "keywords", label: "Keywords", kind: "project", projectSuffix: "/keywords", icon: "doc" },
      { id: "quick-wins", label: "Quick wins", kind: "project", projectSuffix: "/quick-wins", icon: "doc" },
      { id: "ranks", label: "Position tracking", kind: "project", projectSuffix: "/ranks", icon: "bars" },
    ],
  },
  {
    id: "competitive",
    title: "Competitive",
    links: [{ id: "competitors", label: "Competitors", kind: "project", projectSuffix: "/competitors", icon: "globe" }],
  },
  {
    id: "on-page",
    title: "On-page",
    links: [
      { id: "audit", label: "Audit", kind: "project", projectSuffix: "/audit", icon: "doc" },
      { id: "report", label: "Report", kind: "project", projectSuffix: "/report", icon: "doc" },
    ],
  },
  {
    id: "content",
    title: "Content",
    links: [{ id: "content", label: "Content", kind: "project", projectSuffix: "/content", icon: "doc" }],
  },
  {
    id: "aeo",
    title: "AEO",
    links: [{ id: "aeo", label: "AEO", kind: "project", projectSuffix: "/aeo", icon: "doc" }],
  },
  {
    id: "agency",
    title: "Agency",
    links: [
      { id: "new-project", label: "New project", kind: "agency", href: "/projects/new", icon: "plus" },
      { id: "import", label: "Import client pack", kind: "agency", href: "/projects/import", icon: "doc" },
    ],
  },
];

export function resolveSidebarHref(link: SidebarLink, lastProjectId: string | null): string {
  if (link.kind === "project") {
    if (!lastProjectId) return "/?needProject=1";
    return `/projects/${lastProjectId}${link.projectSuffix ?? ""}`;
  }
  return link.href ?? "/";
}
```

Reuse existing `NavIcon` names already in `shell.tsx` (`grid`, `doc`, `bars`, `globe`, `plus`, …). Prefer remapping icons later over inventing new SVG in this task.

- [ ] **Step 6: Tests PASS**

Run: `npm test -- tests/nav && npm run typecheck`

- [ ] **Step 7: Commit**

```bash
git add src/lib/nav tests/nav
git commit -m "feat(nav): sidebar config and last-project helpers"
```

---

### Task 2: Wire Shell sidebar from config

**Files:**
- Modify: `src/components/shell.tsx`
- Optional CSS: `src/app/globals.css` (or wherever `.sidebar` / `.nav-link` live) for `.sidebar-section` / nested indent

**Interfaces:**
- Consumes: `SIDEBAR_SECTIONS`, `resolveSidebarHref`, `resolveLastProjectId`, `writeLastProjectId` from Task 1
- Produces: Grouped always-expanded left rail; last-project sync

- [ ] **Step 1: Replace the hard-coded `workspace` array in `Shell` with a map over `SIDEBAR_SECTIONS`**

Behavior to implement inside `Shell`:

1. `const knownIds = projects.map((p) => p.id)`
2. On mount / when `pathname` or `projects` change:
   - If pathname matches `/projects/{uuid}` → `writeLastProjectId(localStorage, uuid)`
   - `lastProjectId = resolveLastProjectId(localStorage, knownIds)` (store in state so hrefs refresh)
3. When project switcher changes to a non-empty id → `writeLastProjectId` then existing `jumpToProject`
4. For each section, render `<p className="kicker …">{section.title}</p>` then links:
   - `href={resolveSidebarHref(link, lastProjectId)}`
   - `aria-current` / `data-active` when pathname equals that href (special-case Projects: active for `/` only, not every `/projects/…` tool page)
5. Move **New project** / **Import** out of the old footer block into the Agency section from config (keep Collapse control in the footer)
6. Collapsed + mobile: same tree (existing `is-collapsed` / `is-open` classes)

Active-state helper (inline or small function in file):

```ts
function isLinkActive(pathname: string, href: string, linkId: string): boolean {
  if (linkId === "projects") return pathname === "/";
  if (linkId === "prospects") return pathname === "/prospects" || pathname.startsWith("/prospects/");
  return pathname === href;
}
```

Prospects: do **not** add Domain/Traffic/Backlinks children under Workspace in v1 unless already trivial — Prospects landing + existing `ProspectsNav` subtabs remain.

- [ ] **Step 2: Add minimal CSS if kickers inside sidebar need spacing**

Example:

```css
.sidebar-section {
  display: flex;
  flex-direction: column;
  gap: 0.15rem;
  padding-top: 0.5rem;
}
.sidebar-section .kicker {
  padding-inline: 0.75rem;
}
```

Use existing tokens; no new fonts.

- [ ] **Step 3: `npm run typecheck` PASS** (Shell is client; no new unit test required if Task 1 covers config)

- [ ] **Step 4: Commit**

```bash
git add src/components/shell.tsx src/app/globals.css
git commit -m "feat(nav): Semrush-style always-expanded left rail"
```

**Coordination:** If PR #38 already edits `shell.tsx` for the helper bubble, rebase onto main / that branch and keep `<PlatformHelperBubble />` mount from that work.

---

### Task 3: Remove ProjectNav + pick-project nudge

**Files:**
- Modify: `src/app/projects/[projectId]/layout.tsx` — remove `ProjectNav` import and JSX
- Delete: `src/components/project-nav.tsx` after confirming no other imports
- Create: `src/components/pick-project-nudge.tsx` (client)
- Modify: `src/app/page.tsx` — render nudge when search param present

**Interfaces:**
- Consumes: `?needProject=1` from Task 1 href fallback
- Produces: Visible coach-style banner on Projects home

- [ ] **Step 1: Strip ProjectNav from layout**

`layout.tsx` should keep `ProjectPageHeader`, `BudgetMeter`, and `{children}` only:

```tsx
return (
  <div className="space-y-4">
    <ProjectPageHeader projectId={project.id} name={project.name} domain={project.primaryDomain} />
    <BudgetMeter projectId={project.id} budgetUsd={project.monthlyApiBudgetUsd} summary={summary} activeSource={activeSource} />
    {children}
  </div>
);
```

- [ ] **Step 2: Grep and delete unused `project-nav.tsx`**

```bash
rg -n "project-nav|ProjectNav" --glob '!node_modules'
```

Expected: no remaining imports; then delete the file.

- [ ] **Step 3: Pick-project nudge**

```tsx
// src/components/pick-project-nudge.tsx
"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";

export function PickProjectNudge() {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  if (params.get("needProject") !== "1") return null;
  return (
    <div className="border-b border-border bg-muted px-4 py-2 text-[13px] text-foreground" role="status">
      Pick a project to open that tool.{" "}
      <button
        type="button"
        className="btn btn-ghost btn-tiny"
        onClick={() => router.replace(pathname)}
      >
        Dismiss
      </button>
    </div>
  );
}
```

On `src/app/page.tsx`, wrap with Suspense if required by Next for `useSearchParams`, or pass `searchParams` from the server page into a thin client child. Prefer:

```tsx
// in page.tsx
import { Suspense } from "react";
import { PickProjectNudge } from "@/components/pick-project-nudge";

// inside return, above PageHeader:
<Suspense fallback={null}>
  <PickProjectNudge />
</Suspense>
```

If the app already reads `searchParams` as a prop on the server page, an equivalent server banner is fine — keep copy identical: **“Pick a project to open that tool.”**

- [ ] **Step 4: `npm test && npm run typecheck`**

- [ ] **Step 5: Commit**

```bash
git add src/app/projects/[projectId]/layout.tsx src/components/pick-project-nudge.tsx src/app/page.tsx
git rm src/components/project-nav.tsx
git commit -m "feat(nav): drop project tabs; nudge when no last project"
```

---

### Task 4: Manual acceptance (prod/preview)

**Files:** none (checklist)

- [ ] **Step 1: Merge PR to main; confirm Vercel deploy**

- [ ] **Step 2: Click-path checks**
  1. Open a project → confirm `localStorage bmp-last-project-id` set.
  2. Go to Spend → click Keywords in left rail → lands on that project’s Keywords in one click.
  3. Clear `bmp-last-project-id` → click Domain → lands on `/?needProject=1` with nudge.
  4. Project pages show **no** Research / Position tracking / AEO / Audit / Report top tabs and **no** Research subtabs.
  5. Prospects still has its own Domain/Traffic/Backlinks subnav; spend still shared Prospects budget.
  6. Collapsed desktop + mobile menu still list every leaf.
  7. Helper bubble (if already on main) still mounts; deep links still resolve.

- [ ] **Step 3: Optional art bot Pass D density spot-check**

---

## Spec coverage self-check

| Spec requirement | Task |
|------------------|------|
| Always-expanded left groups | 1–2 |
| Exact IA sections + leaves | 1 |
| Last-used project | 1–2 |
| Remove project tabs/subtabs | 3 |
| Pick nudge when no project | 1, 3 |
| Prospects separate | 1–2 (config + no merge) |
| URLs stable / helper-safe | Global + Task 2 note |
| Collapse + mobile | 2 |
| Acceptance | 4 |

## Placeholder scan

No TBD/TODO left in task steps.

---

## Execution handoff

Plan complete and saved to `docs/superpowers/plans/2026-11-04-expanded-left-nav.md`. Two execution options:

**1. Subagent-Driven (recommended)** — fresh cloud agent per task (or one agent sequenced with review between tasks), fast iteration

**2. Inline Execution** — execute tasks in this session with executing-plans checkpoints

Which approach?
