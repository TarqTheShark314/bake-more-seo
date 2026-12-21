import { describe, expect, it } from "vitest";
import { sidebarProjectIdForRoute } from "@/lib/nav/sidebar";
import { marketLabel } from "@/lib/markets";

const river = "11111111-1111-4111-8111-111111111111";

describe("all projects navigation", () => {
  it("does not keep the previous project in the sidebar on the portfolio", () => {
    expect(sidebarProjectIdForRoute("/", [river])).toBeNull();
    expect(sidebarProjectIdForRoute("/spend", [river])).toBeNull();
    expect(sidebarProjectIdForRoute(`/projects/${river}/ranks`, [river])).toBe(river);
  });
});

describe("market label", () => {
  it("names the United States instead of leaving the raw location code as the label", () => {
    expect(marketLabel(2840, "en").replace(" · ", ", ")).toBe("United States, English");
  });
});
