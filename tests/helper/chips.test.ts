import { describe, expect, it } from "vitest";
import { HELPER_SUGGESTIONS } from "@/components/helper/PlatformHelperBubble";

describe("helper suggestions", () => {
  it("includes audit and keywords chips", () => {
    const labels = HELPER_SUGGESTIONS.map((s) => s.label);
    expect(labels).toContain("Run site audit");
    expect(labels).toContain("Refresh keywords");
  });
});
