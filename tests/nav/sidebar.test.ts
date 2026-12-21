import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { NAV_ICONS, NavIcon, isNavIconName } from "@/components/nav-icons";
import { PROSPECT_NAV } from "@/components/prospects-nav";
import { SIDEBAR_SECTIONS, projectShowsLocal, resolveSidebarHref, visibleSidebarSections, type SidebarLink } from "@/lib/nav/sidebar";
import { validateProjectInput } from "@/lib/projects/validation";
import { createMemoryStores } from "@/lib/store/memory";

describe("sidebar config", () => {
  it("includes required section titles", () => {
    const titles = SIDEBAR_SECTIONS.map((section) => section.title);
    expect(titles).toEqual([
      "Workspace",
      "Domain & traffic",
      "Reports",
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
      icon: "key",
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
      icon: "wallet",
    };
    expect(resolveSidebarHref(link, null)).toBe("/spend");
  });

  it("shows Local for a dealership or a physical location and groups the reports", () => {
    const closed = visibleSidebarSections(false).flatMap((section) => section.links.map((link) => link.label));
    const open = visibleSidebarSections(true).flatMap((section) => section.links.map((link) => link.label));
    const farm = visibleSidebarSections({ dealership: false, hasPhysicalLocation: true }).flatMap((section) => section.links.map((link) => link.label));
    expect(closed).not.toContain("Local");
    expect(open).toContain("Local");
    expect(farm).toContain("Local");
    expect(projectShowsLocal({ dealership: false })).toBe(false);
    expect(projectShowsLocal({ dealership: true, hasPhysicalLocation: false })).toBe(true);
    const reports = SIDEBAR_SECTIONS.find((section) => section.id === "client-reports");
    expect(reports?.links.map((link) => link.label)).toEqual(["Report", "Spend", "Monthly report"]);
    expect(SIDEBAR_SECTIONS.find((section) => section.id === "on-page")?.links.map((link) => link.label)).not.toContain("Report");
  });

  it("shows Local for a farm with a city even when it is not a dealership", async () => {
    const parsed = validateProjectInput({
      name: "Riverbend",
      primaryDomain: "riverbendcattlecompany.com",
      competitorDomainsRaw: "tracked-rival.com",
      monthlyApiBudgetRaw: "6",
      seedKeywordsRaw: "grass fed beef",
      businessSummaryRaw: "Cattle farm selling grass-fed beef.",
      physicalAddressRaw: "the farm",
      physicalCityRaw: "Floral City",
    });
    expect(parsed.physicalCity).toBe("Floral City");
    expect(parsed.hasPhysicalLocation).toBe(true);
    const stores = createMemoryStores();
    const project = await stores.projects.create(parsed);
    expect(projectShowsLocal({ dealership: false, hasPhysicalLocation: project.hasPhysicalLocation })).toBe(true);
    expect(visibleSidebarSections({ dealership: false, hasPhysicalLocation: project.hasPhysicalLocation }).flatMap((section) => section.links.map((link) => link.label))).toContain("Local");
  });

  it("gives every visible sidebar and prospects item a distinct icon", () => {
    for (const showLocal of [false, true]) {
      const icons = visibleSidebarSections(showLocal).flatMap((section) => section.links.map((link) => link.icon));
      expect(new Set(icons).size).toBe(icons.length);
      for (const icon of icons) expect(isNavIconName(icon)).toBe(true);
    }
    const prospectIcons = PROSPECT_NAV.map((link) => link.icon);
    expect(new Set(prospectIcons).size).toBe(prospectIcons.length);
    const drawings = Object.keys(NAV_ICONS).filter(isNavIconName).map((name) => renderToStaticMarkup(createElement(NavIcon, { name })));
    expect(new Set(drawings).size).toBe(drawings.length);
  });
});
