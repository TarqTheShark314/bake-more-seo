import { describe, expect, it } from "vitest";
import { helperDeepLink, helperInAppHref, parseProjectIdFromPath, prepareHelperReply } from "@/lib/helper/nav";

describe("helper nav", () => {
  it("parses project id", () => {
    expect(parseProjectIdFromPath("/projects/3b23eaca-6b2e-4cdf-a2d7-9308f02a9905/audit")).toBe(
      "3b23eaca-6b2e-4cdf-a2d7-9308f02a9905",
    );
    expect(parseProjectIdFromPath("/spend")).toBeNull();
  });

  it("builds deep links", () => {
    expect(helperDeepLink("abc", "quick-wins")).toBe("/projects/abc/quick-wins");
    expect(helperDeepLink("abc", "ranks")).toBe("/projects/abc/ranks");
    expect(helperDeepLink(null, "overview")).toBe("/");
  });

  it("turns project paths into links and fills the project id", () => {
    const id = "3b23eaca-6b2e-4cdf-a2d7-9308f02a9905";
    const text = prepareHelperReply(`Open /projects/{projectId}/backlinks or [Projects](/projects).`, id);
    expect(text).toContain(`[${`/projects/${id}/backlinks`}](/projects/${id}/backlinks)`);
    expect(text).toContain("[Projects](/)");
    expect(text).not.toContain("{projectId}");
    expect(text).not.toContain("](/projects)");
  });

  it("rewrites helper links onto the open project and leaves other sites external", () => {
    const projectId = "3b23eaca-6b2e-4cdf-a2d7-9308f02a9905";
    expect(helperInAppHref("/keywords", projectId)).toEqual({ href: `/projects/${projectId}/keywords`, external: false });
    expect(helperInAppHref(`https://seo-platform-rosy.vercel.app/projects/${projectId}/audit`, projectId)).toEqual({
      href: `/projects/${projectId}/audit`,
      external: false,
    });
    expect(helperInAppHref("https://seo-platform-git-cursor-cost-bmp16.vercel.app/keywords", projectId)).toEqual({
      href: `/projects/${projectId}/keywords`,
      external: false,
    });
    expect(helperInAppHref("https://seo-platform-bmp16.vercel.app/spend", projectId)).toEqual({ href: "/spend", external: false });
    expect(helperInAppHref("https://seo-platform-git-main-bmp16.vercel.app/", projectId)).toEqual({ href: "/", external: false });
    expect(helperInAppHref("/spend", projectId)).toEqual({ href: "/spend", external: false });
    expect(helperInAppHref("https://example.com/guide", projectId)).toEqual({ href: "https://example.com/guide", external: true });
    expect(helperInAppHref("https://google.com/", projectId)).toEqual({ href: "https://google.com/", external: true });
    expect(helperInAppHref("https://anysite.com/keywords", projectId)).toEqual({ href: "https://anysite.com/keywords", external: true });
  });

  it("skips a project placeholder when no project is open", () => {
    const text = prepareHelperReply("Open /projects/{projectId}/backlinks and [Backlinks](/projects/{projectId}/backlinks).", null);
    expect(text).not.toContain("/projects/");
    expect(text).not.toContain("{projectId}");
    expect(text).toContain("Backlinks");
  });

  it("leaves an existing project link intact, fills a placeholder link, and still linkifies a bare path", () => {
    const id = "3b23eaca-6b2e-4cdf-a2d7-9308f02a9905";
    const linked = `See [Backlinks](/projects/${id}/backlinks).`;
    expect(prepareHelperReply(linked, id)).toBe(linked);
    expect(prepareHelperReply("See [Backlinks](/projects/{projectId}/backlinks).", id)).toBe(
      `See [Backlinks](/projects/${id}/backlinks).`,
    );
    expect(prepareHelperReply("Open /projects/{projectId}/ranks.", id)).toBe(
      `Open [/projects/${id}/ranks](/projects/${id}/ranks).`,
    );
  });
});
