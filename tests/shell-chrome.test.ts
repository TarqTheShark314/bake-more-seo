import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { Shell } from "@/components/shell";

vi.mock("next/navigation", () => ({
  usePathname: () => "/",
  useRouter: () => ({ push: () => undefined, refresh: () => undefined }),
}));

describe("workspace chrome", () => {
  it("keeps the live dot and drops the cache-first label and live banner", () => {
    const html = renderToStaticMarkup(
      createElement(Shell, {
        config: { mode: "live" },
        projects: [],
        children: null,
      }),
    );
    expect(html).toContain("live-pill is-live");
    expect(html).toContain(">Live<");
    expect(html).not.toContain("cache first");
    expect(html).not.toContain("Live mode.");
    expect(html).not.toContain("Cache miss");
    expect(html).not.toContain("Cache hit");
  });

  it("still explains mock and misconfigured modes", () => {
    const mock = renderToStaticMarkup(
      createElement(Shell, {
        config: { mode: "mock", reason: "explicit" },
        projects: [],
        children: null,
      }),
    );
    expect(mock).toContain("live-pill is-mock");
    expect(mock).toContain(">Simulated<");
    expect(mock).toContain("Mock mode.");

    const broken = renderToStaticMarkup(
      createElement(Shell, {
        config: { mode: "misconfigured", message: "DATAFORSEO_MODE must be mock or live." },
        projects: [],
        children: null,
      }),
    );
    expect(broken).toContain("live-pill is-misconfigured");
    expect(broken).toContain(">Config<");
    expect(broken).toContain("DATAFORSEO_MODE must be mock or live.");
  });
});
