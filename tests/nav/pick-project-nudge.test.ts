import { existsSync, readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const search = vi.hoisted(() => ({ value: "1" as string | null }));

vi.mock("next/navigation", () => ({
  useSearchParams: () => ({ get: (key: string) => (key === "needProject" ? search.value : null) }),
  useRouter: () => ({ replace: () => undefined }),
  usePathname: () => "/",
}));

describe("project layout without ProjectNav", () => {
  it("keeps the header and budget meter and drops the tab nav", () => {
    const layout = readFileSync("src/app/(workspace)/projects/[projectId]/layout.tsx", "utf8");
    expect(layout).not.toContain("ProjectNav");
    expect(layout).not.toContain("project-nav");
    expect(layout).toContain("<ProjectPageHeader");
    expect(layout).toContain("<BudgetMeter");
    expect(layout).toContain("{children}");
    expect(existsSync("src/components/project-nav.tsx")).toBe(false);
  });
});

describe("PickProjectNudge", () => {
  beforeEach(() => {
    search.value = "1";
  });

  it("shows the pick-a-project copy and Dismiss when needProject=1", async () => {
    const mod = await import("@/components/pick-project-nudge").catch(() => null);
    expect(mod?.PickProjectNudge).toBeTypeOf("function");
    const html = renderToStaticMarkup(createElement(mod!.PickProjectNudge));
    expect(html).toContain("Pick a project to open that tool.");
    expect(html).toContain("Dismiss");
    expect(html).toContain('role="status"');
  });

  it("renders nothing when the query flag is absent", async () => {
    search.value = null;
    const mod = await import("@/components/pick-project-nudge").catch(() => null);
    expect(mod?.PickProjectNudge).toBeTypeOf("function");
    const html = renderToStaticMarkup(createElement(mod!.PickProjectNudge));
    expect(html).toBe("");
  });

  it("is mounted on the projects home above the page header", () => {
    const page = readFileSync("src/app/(workspace)/page.tsx", "utf8");
    const nudgeAt = page.indexOf("<PickProjectNudge");
    const headerAt = page.indexOf("<PageHeader");
    expect(nudgeAt).toBeGreaterThan(-1);
    expect(headerAt).toBeGreaterThan(nudgeAt);
    expect(page).toContain("<Suspense");
  });
});
