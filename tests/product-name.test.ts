import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { Shell } from "@/components/shell";

vi.mock("next/navigation", () => ({
  usePathname: () => "/",
  useRouter: () => ({ push: () => undefined }),
}));

describe("Bake More SEO product name", () => {
  it("uses Bake More SEO in the header and helper bubble", () => {
    const html = renderToStaticMarkup(
      createElement(Shell, {
        config: { mode: "mock", reason: "explicit" },
        projects: [],
        children: null,
      }),
    );
    expect(html).toContain("Bake More SEO");
    expect(html).toContain('aria-label="Bake More SEO, projects"');
    expect(html).toContain('aria-label="Open Bake More SEO helper"');
    expect(html).not.toContain("Bake More Pies");
    expect(html).not.toContain("SEO Platform");
  });

  it("sets the document title, description, and Open Graph name", () => {
    const layout = readFileSync("src/app/layout.tsx", "utf8");
    expect(layout).toContain('const productName = "Bake More SEO"');
    expect(layout).toContain("template: `%s · ${productName}`");
    expect(layout).toContain("Bake More SEO for the Bake More Pies agency: projects, research, audits, and spend.");
    expect(layout).toContain("openGraph:");
    expect(layout).not.toContain("Bake More Pies internal");
    expect(layout).not.toContain("%s · Bake More Pies");
  });

  it("names the manifest and the README headline", () => {
    const manifest = readFileSync("public/manifest.webmanifest", "utf8");
    const readme = readFileSync("README.md", "utf8");
    const layout = readFileSync("src/app/layout.tsx", "utf8");
    expect(manifest).toContain('"name": "Bake More SEO"');
    expect(manifest).toContain('"short_name": "Bake More SEO"');
    expect(manifest).toContain("Bake More Pies agency");
    expect(layout).toContain('manifest: "/manifest.webmanifest"');
    expect(readme.startsWith("# Bake More SEO\n")).toBe(true);
  });
});
