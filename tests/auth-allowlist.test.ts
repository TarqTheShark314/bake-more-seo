import { describe, expect, it } from "vitest";
import { agencyEmail } from "@/lib/auth/allowlist";

describe("agency email allowlist", () => {
  it("accepts both domains in any case", () => {
    expect(agencyEmail("ada@bakemorepies.com")).toBe("ada@bakemorepies.com");
    expect(agencyEmail("Ada@BakeMorePies.com")).toBe("ada@bakemorepies.com");
    expect(agencyEmail("  ADA@BAKEMOREPIES.COM  ")).toBe("ada@bakemorepies.com");
    expect(agencyEmail("ada@partneragency.com")).toBe("ada@partneragency.com");
    expect(agencyEmail("Ada@PartnerAgency.COM")).toBe("ada@partneragency.com");
    expect(agencyEmail("ada+seo@bakemorepies.com")).toBe("ada+seo@bakemorepies.com");
  });

  it("rejects lookalikes, subdomains, and other hosts", () => {
    const rejected = [
      "ada@evil-bakemorepies.com",
      "ada@bakemorepies.com.evil.io",
      "ada@sub.bakemorepies.com",
      "ada@mail.partneragency.com",
      "ada@bakemorepies.com.bakemorepies.com",
      "ada@notbakemorepies.com",
      "ada@bakemorepies.co",
      "ada@bakemorepies.com.",
      "ada@bakemorepies.com.evil.io",
      "ada@.bakemorepies.com",
      "ada@bakemorepies.com.evil.com",
      "@bakemorepies.com",
      "ada@",
      "ada@bakemorepies.com@bakemorepies.com",
      "ada @bakemorepies.com",
      "ada@bake morepies.com",
      "ada@xn--bakemorepies-123.com",
      "ada@bakemorepies.com:443",
      "https://bakemorepies.com",
      "",
    ];
    for (const email of rejected) expect(agencyEmail(email), email).toBeNull();
  });
});
