"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { PlatformHelperBubble } from "@/components/helper/PlatformHelperBubble";
import { NavIcon } from "@/components/nav-icons";
import type { DataForSeoConfig } from "@/lib/dataforseo/config";
import { writeLastProjectId } from "@/lib/nav/last-project";
import { projectShowsLocal, resolveSidebarHref, sidebarProjectIdForRoute, visibleSidebarSections } from "@/lib/nav/sidebar";

export type ShellProject = {
  id: string;
  name: string;
  primaryDomain: string;
  market: string;
  dealership?: boolean;
  /** Set when the project settings include a physical location. Absent until that field is stored. */
  hasPhysicalLocation?: boolean;
};

export type ShellSpend = {
  spent: string;
  budget: string | null;
  ratio: number | null;
  monthLabel: string;
};

const THEME_KEY = "bmp-theme";
const TILES = ["#078dd5", "#0672b0", "#bf138b", "#0f1a1f", "#b54708"];

export function Shell({
  config,
  projects,
  spend = null,
  accountEmail = "",
  children,
}: {
  config: DataForSeoConfig;
  projects: ShellProject[];
  spend?: ShellSpend | null;
  accountEmail?: string;
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [dark, setDark] = useState(false);
  useEffect(() => {
    setDark(document.documentElement.classList.contains("dark"));
  }, []);

  useEffect(() => {
    const match = pathname.match(/^\/projects\/([0-9a-f-]{36})(?:\/.*)?$/i);
    if (match?.[1]) writeLastProjectId(window.localStorage, match[1]);
  }, [pathname]);

  useEffect(() => {
    setMobileOpen(false);
  }, [pathname]);

  function setTheme(next: boolean) {
    document.documentElement.classList.toggle("dark", next);
    window.localStorage.setItem(THEME_KEY, next ? "dark" : "light");
    setDark(next);
  }

  const projectMatch = pathname.match(/^\/projects\/([0-9a-f-]{36})(\/.*)?$/i);
  const projectId = projectMatch?.[1] ?? "";
  const knownIds = projects.map((project) => project.id);
  const sidebarProjectId = sidebarProjectIdForRoute(pathname, knownIds);
  const current = projects.find((project) => project.id === projectId) ?? null;
  const sidebarProject = projects.find((project) => project.id === sidebarProjectId) ?? null;
  const showLocal = projectShowsLocal({
    dealership: sidebarProject?.dealership === true,
    hasPhysicalLocation: sidebarProject?.hasPhysicalLocation,
  });
  const sections = visibleSidebarSections(showLocal);

  function jumpToProject(id: string) {
    if (!id) {
      router.push("/");
      return;
    }
    const suffix = projectMatch?.[2] ?? "";
    router.push(`/projects/${id}${suffix}`);
  }

  const ratio = spend?.ratio;
  const bar = ratio === null || ratio === undefined ? 0 : Math.max(0, Math.min(100, Math.round(ratio * 100)));
  const over = ratio !== null && ratio !== undefined && ratio > 1;

  return (
    <div className="app-shell">
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-50 focus:rounded-md focus:bg-card focus:px-3 focus:py-2">
        Skip to content
      </a>
      {mobileOpen ? <button type="button" className="sidebar-backdrop" aria-label="Close navigation" onClick={() => setMobileOpen(false)} /> : null}
      <aside className={`sidebar ${mobileOpen ? "is-open" : ""}`}>
        <Link href="/" className="brand" aria-label="Bake More SEO, projects">
          <img src="/brand/bmp-mark-color.png" alt="" width={28} height={28} />
          <span>
            <b>Bake More SEO</b>
            <small>fresh-baked rankings</small>
          </span>
        </Link>
        <nav id="workspace-nav" aria-label="Workspace" className="nav">
          {sections.map((section) => (
            <div key={section.id} className="sidebar-section">
              <p className="grp">{section.title}</p>
              {section.links.map((link) => {
                const href = resolveSidebarHref(link, sidebarProjectId);
                const active = isLinkActive(pathname, href, link.id);
                return (
                  <Link
                    key={link.id}
                    href={href}
                    className="nav-link"
                    aria-current={active ? (pathname === href ? "page" : "true") : undefined}
                    data-active={active ? "true" : undefined}
                    title={link.label}
                  >
                    <NavIcon name={link.icon} />
                    <span className="nav-label">{link.label}</span>
                  </Link>
                );
              })}
            </div>
          ))}
        </nav>
        <div className="rail-foot">
          <span>{spend ? `${spend.monthLabel} budget` : "Budget"}</span>
          <span className={`rail-bar${over ? " is-over" : ""}`} aria-hidden>
            <i style={{ width: spend?.budget ? `${bar}%` : "0%" }} />
          </span>
          <span className="num">{spend ? spend.spent : "—"}</span>
        </div>
      </aside>
      <div className="app-main">
        <header className="topbar">
          <button type="button" className="btn btn-secondary btn-tiny menu-toggle md:hidden" aria-expanded={mobileOpen} aria-controls="workspace-nav" onClick={() => setMobileOpen((open) => !open)}>
            Menu
          </button>
          <ProjectSwitcher
            projects={projects}
            projectId={projectId}
            current={current}
            onChange={(id) => {
              if (id) writeLastProjectId(window.localStorage, id);
              jumpToProject(id);
            }}
          />
          <WorkspaceSearch projects={projects} sidebarProjectId={sidebarProjectId} dealership={showLocal} />
          <div className="top-tools">
            <ModeChip config={config} />
            <SpendMeter spend={spend} over={over} bar={bar} />
            <div className="theme-toggle" role="group" aria-label="Color theme">
              <button type="button" aria-pressed={!dark} aria-label="Light theme" onClick={() => setTheme(false)}>
                <SunIcon />
              </button>
              <button type="button" aria-pressed={dark} aria-label="Dark theme" onClick={() => setTheme(true)}>
                <MoonIcon />
              </button>
            </div>
            <Link href="/alerts" className="icon-btn" aria-label="Alerts">
              <BellIcon />
            </Link>
            <span className="avatar" title="Bake More SEO">
              <img src="/brand/bmp-mark-color.png" alt="" width={22} height={22} />
            </span>
            {accountEmail ? (
              <>
                <Link href="/account" className="account-email" title="Account">
                  {accountEmail}
                </Link>
                <form action="/auth/sign-out" method="post" className="sign-out">
                  <button type="submit" className="btn btn-ghost btn-tiny">
                    Sign out
                  </button>
                </form>
              </>
            ) : null}
          </div>
        </header>
        <ModeBanner config={config} />
        <main id="main" key={pathname} className="main-enter">
          {config.mode === "misconfigured" ? <SetupError message={config.message} /> : children}
        </main>
      </div>
      <PlatformHelperBubble projects={projects} />
    </div>
  );
}

function ProjectSwitcher({
  projects,
  projectId,
  current,
  onChange,
}: {
  projects: ShellProject[];
  projectId: string;
  current: ShellProject | null;
  onChange: (id: string) => void;
}) {
  const name = current?.name ?? "All projects";
  const detail = current ? `${current.primaryDomain} · ${current.market}` : `${projects.length} projects · agency workspace`;
  return (
    <div className="switcher">
      <span className="fav" style={{ background: tileColor(name) }} aria-hidden>
        {name.slice(0, 1).toUpperCase()}
      </span>
      <span className="switcher-copy">
        <b>{name}</b>
        <small>{detail}</small>
      </span>
      <span className="chev" aria-hidden>
        ▾
      </span>
      <label className="sr-only" htmlFor="project-switcher">
        Jump to project
      </label>
      <select
        id="project-switcher"
        className="switcher-select"
        value={projectId}
        onChange={(event) => onChange(event.target.value)}
      >
        <option value="">All projects</option>
        {projects.map((project) => (
          <option key={project.id} value={project.id}>
            {project.name} · {project.primaryDomain}
          </option>
        ))}
      </select>
    </div>
  );
}

function WorkspaceSearch({
  projects,
  sidebarProjectId,
  dealership,
}: {
  projects: ShellProject[];
  sidebarProjectId: string | null;
  dealership: boolean;
}) {
  const router = useRouter();
  const wrapRef = useRef<HTMLDivElement>(null);
  const openRef = useRef(false);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  openRef.current = open;

  useEffect(() => {
    if (!open) return;
    function onPointerDown(event: MouseEvent) {
      if (!wrapRef.current?.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", onPointerDown);
    return () => document.removeEventListener("mousedown", onPointerDown);
  }, [open]);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      const target = event.target;
      const typing = target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement;
      if (openRef.current && event.key === "Tab") {
        const root = wrapRef.current;
        if (!root) return;
        const focusable = [...root.querySelectorAll<HTMLElement>("input, button, a[href]")].filter((element) => !element.hasAttribute("disabled"));
        if (focusable.length === 0) return;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        const active = document.activeElement;
        if (event.shiftKey && (active === first || !root.contains(active))) {
          event.preventDefault();
          last?.focus();
        } else if (!event.shiftKey && (active === last || !root.contains(active))) {
          event.preventDefault();
          first?.focus();
        }
        return;
      }
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setOpen(true);
      } else if (event.key === "Escape") {
        setOpen(false);
      } else if (event.key === "/" && !typing && !event.metaKey && !event.ctrlKey) {
        event.preventDefault();
        setOpen(true);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const items = useMemo(() => {
    const links = visibleSidebarSections(dealership).flatMap((section) =>
      section.links
        .filter((link) => link.id !== "projects")
        .map((link) => ({
          key: link.id,
          label: link.label,
          hint: section.title,
          href: resolveSidebarHref(link, sidebarProjectId),
        })),
    );
    const rows = [
      { key: "all", label: "All projects", hint: "Workspace", href: "/" },
      ...projects.map((project) => ({
        key: project.id,
        label: project.name,
        hint: project.primaryDomain,
        href: `/projects/${project.id}`,
      })),
      ...links,
    ];
    const needle = query.trim().toLowerCase();
    const filtered = needle ? rows.filter((row) => `${row.label} ${row.hint}`.toLowerCase().includes(needle)) : rows;
    return filtered.slice(0, 8);
  }, [projects, query, sidebarProjectId, dealership]);

  function go(href: string) {
    setOpen(false);
    setQuery("");
    router.push(href);
  }

  return (
    <div className="search-wrap" ref={wrapRef}>
      <button type="button" className="search-launch" onClick={() => setOpen(true)}>
        <SearchIcon />
        <span>Search projects and pages</span>
        <kbd>⌘K</kbd>
      </button>
      {open ? (
        <div className="search-pop" role="dialog" aria-label="Search projects and pages">
          <form
            onSubmit={(event) => {
              event.preventDefault();
              const first = items[0];
              if (first) go(first.href);
            }}
          >
            <label className="sr-only" htmlFor="workspace-search">
              Search projects and pages
            </label>
            <input
              id="workspace-search"
              className="input"
              autoFocus
              value={query}
              placeholder="Search projects and pages"
              onChange={(event) => setQuery(event.target.value)}
            />
          </form>
          <ul>
            {items.length === 0 ? <li className="search-empty">No matching project or page</li> : null}
            {items.map((item) => (
              <li key={item.key}>
                <button type="button" onClick={() => go(item.href)}>
                  <b>{item.label}</b>
                  <small>{item.hint}</small>
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

function SpendMeter({ spend, over, bar }: { spend: ShellSpend | null; over: boolean; bar: number }) {
  if (!spend) {
    return (
      <div className="spend-meter">
        <span className="dash">—</span>
      </div>
    );
  }
  return (
    <div className="spend-meter" title={spend.budget ? "Client project spend against capped budgets this month" : "Client project spend this month. No capped budgets."}>
      <span>
        <b>{spend.spent}</b>
        {spend.budget ? ` of ${spend.budget} this month` : " · no cap"}
      </span>
      <span className={`bar${over ? " is-over" : ""}`} aria-hidden>
        <i style={{ width: spend.budget ? `${bar}%` : "0%" }} />
      </span>
    </div>
  );
}

function ModeChip({ config }: { config: DataForSeoConfig }) {
  const label = config.mode === "live" ? "Live" : config.mode === "mock" ? "Simulated" : "Config";
  return (
    <span className={`live-pill is-${config.mode}`} title={config.mode === "misconfigured" ? config.message : undefined}>
      <i aria-hidden />
      {label}
    </span>
  );
}

function ModeBanner({ config }: { config: DataForSeoConfig }) {
  if (config.mode === "misconfigured") {
    return (
      <div className="banner bad" role="alert">
        {config.message}
      </div>
    );
  }
  if (config.mode === "live") return null;
  if (config.reason === "missing-credentials") {
    return (
      <div className="banner bad" role="alert">
        Mock data only. DATAFORSEO_LOGIN and DATAFORSEO_PASSWORD are not set, so every research result on this screen is a local fixture. This environment is not calling DataForSEO.
      </div>
    );
  }
  return (
    <div className="banner warn" role="status">
      Mock mode. DATAFORSEO_MODE=mock is set, so results are local fixtures, cached in Postgres, and labeled as simulated spend.
    </div>
  );
}

function SetupError({ message }: { message: string }) {
  return (
    <section className="card mx-auto max-w-2xl space-y-3 p-5" role="alert">
      <h1 className="page-title">DataForSEO is not configured</h1>
      <p className="lede">{message}</p>
      <p className="text-sm text-muted-foreground">
        Set DATAFORSEO_LOGIN and DATAFORSEO_PASSWORD to call the live API. Set DATAFORSEO_MODE=mock when this environment should keep local fixtures. Research stays on this page until one of those is set.
      </p>
    </section>
  );
}

function isLinkActive(pathname: string, href: string, linkId: string): boolean {
  if (linkId === "projects") return pathname === "/";
  if (linkId === "prospects") return pathname === "/prospects" || pathname.startsWith("/prospects/");
  return pathname === href;
}

function tileColor(name: string): string {
  const sum = [...name].reduce((total, char) => total + char.charCodeAt(0), 0);
  return TILES[sum % TILES.length] ?? "#078dd5";
}

function SearchIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden>
      <circle cx="7" cy="7" r="4.2" />
      <path d="M10.4 10.4 13.5 13.5" />
    </svg>
  );
}

function BellIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden>
      <path d="M8 2.8a3.2 3.2 0 0 1 3.2 3.2v2.1l.9 1.6H3.9l.9-1.6V6A3.2 3.2 0 0 1 8 2.8z" />
      <path d="M6.6 12.2a1.5 1.5 0 0 0 2.8 0" />
    </svg>
  );
}

function SunIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden>
      <circle cx="8" cy="8" r="2.4" />
      <path d="M8 1.8v1.6M8 12.6v1.6M1.8 8h1.6M12.6 8h1.6M3.4 3.4l1.1 1.1M11.5 11.5l1.1 1.1M12.6 3.4l-1.1 1.1M4.5 11.5l-1.1 1.1" />
    </svg>
  );
}

function MoonIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden>
      <path d="M10.2 2.4A5.2 5.2 0 1 0 13.6 10 4 4 0 0 1 10.2 2.4z" />
    </svg>
  );
}
