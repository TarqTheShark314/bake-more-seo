import type { NavIconName } from "@/components/nav-icons";

export type SidebarLinkKind = "global" | "project" | "agency";

export type SidebarLink = {
  id: string;
  label: string;
  kind: SidebarLinkKind;
  href?: string;
  projectSuffix?: string;
  icon: NavIconName;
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
      { id: "projects", label: "Projects", kind: "global", href: "/", icon: "layout-grid" },
      { id: "prospects", label: "Prospects", kind: "global", href: "/prospects", icon: "target" },
      { id: "reports", label: "Reports", kind: "global", href: "/reports", icon: "file-bar-chart" },
      { id: "spend", label: "Spend", kind: "global", href: "/spend", icon: "wallet" },
      { id: "alerts", label: "Alerts", kind: "global", href: "/alerts", icon: "bell" },
    ],
  },
  {
    id: "domain-traffic",
    title: "Domain & traffic",
    links: [
      { id: "overview", label: "Overview", kind: "project", projectSuffix: "", icon: "layout-dashboard" },
      { id: "domain", label: "Domain", kind: "project", projectSuffix: "/domain", icon: "globe" },
      { id: "traffic", label: "Traffic", kind: "project", projectSuffix: "/traffic", icon: "activity" },
      { id: "backlinks", label: "Backlinks", kind: "project", projectSuffix: "/backlinks", icon: "link" },
      { id: "local", label: "Local", kind: "project", projectSuffix: "/local", icon: "map-pin" },
    ],
  },
  {
    id: "client-reports",
    title: "Reports",
    links: [
      { id: "report", label: "Report", kind: "project", projectSuffix: "/report", icon: "file-check" },
      { id: "project-spend", label: "Spend", kind: "project", projectSuffix: "/spend", icon: "dollar-sign" },
      { id: "monthly-report", label: "Monthly report", kind: "project", projectSuffix: "/report/monthly", icon: "calendar" },
    ],
  },
  {
    id: "keywords",
    title: "Keywords",
    links: [
      { id: "keywords", label: "Keywords", kind: "project", projectSuffix: "/keywords", icon: "key" },
      { id: "quick-wins", label: "Quick wins", kind: "project", projectSuffix: "/quick-wins", icon: "zap" },
      { id: "ranks", label: "Position tracking", kind: "project", projectSuffix: "/ranks", icon: "trending-up" },
    ],
  },
  {
    id: "competitive",
    title: "Competitive",
    links: [{ id: "competitors", label: "Competitors", kind: "project", projectSuffix: "/competitors", icon: "swords" }],
  },
  {
    id: "on-page",
    title: "On-page",
    links: [
      { id: "audit", label: "Audit", kind: "project", projectSuffix: "/audit", icon: "clipboard-check" },
      { id: "bot-logs", label: "Bot logs", kind: "project", projectSuffix: "/logs", icon: "bot" },
    ],
  },
  {
    id: "content",
    title: "Content",
    links: [
      { id: "content", label: "Content", kind: "project", projectSuffix: "/content", icon: "file-text" },
      { id: "mentions", label: "Mentions", kind: "project", projectSuffix: "/mentions", icon: "at-sign" },
    ],
  },
  {
    id: "aeo",
    title: "AEO",
    links: [{ id: "aeo", label: "AEO", kind: "project", projectSuffix: "/aeo", icon: "sparkles" }],
  },
  {
    id: "agency",
    title: "Agency",
    links: [
      { id: "new-project", label: "New project", kind: "agency", href: "/projects/new", icon: "plus" },
      { id: "import", label: "Import client pack", kind: "agency", href: "/projects/import", icon: "upload" },
    ],
  },
];

/** Project links follow the project in the URL. All projects does not keep the previous client's links. */
export function sidebarProjectIdForRoute(pathname: string, knownIds: readonly string[]): string | null {
  const match = pathname.match(/^\/projects\/([0-9a-f-]{36})(?:\/.*)?$/i);
  const id = match?.[1] ?? "";
  return knownIds.includes(id) ? id : null;
}

/** Local is for a dealership or any project that has a street address or city on file. */
export function projectShowsLocal(input: { dealership?: boolean; hasPhysicalLocation?: boolean }): boolean {
  return input.dealership === true || input.hasPhysicalLocation === true;
}

export function visibleSidebarSections(input: boolean | { dealership?: boolean; hasPhysicalLocation?: boolean }): SidebarSection[] {
  const showLocal = typeof input === "boolean" ? input : projectShowsLocal(input);
  return SIDEBAR_SECTIONS.map((section) => ({
    ...section,
    links: section.links.filter((link) => link.id !== "local" || showLocal),
  })).filter((section) => section.links.length > 0);
}

export function resolveSidebarHref(link: SidebarLink, lastProjectId: string | null): string {
  if (link.kind === "project") {
    if (!lastProjectId) return "/?needProject=1";
    return `/projects/${lastProjectId}${link.projectSuffix ?? ""}`;
  }
  return link.href ?? "/";
}
