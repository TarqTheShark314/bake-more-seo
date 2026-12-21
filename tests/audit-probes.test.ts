import { describe, expect, it } from "vitest";
import { probeAccessRate, runAiProbes } from "@/lib/audits/probes";

describe("AI user-agent probes", () => {
  it("reports five unknowns when the flag is off", async () => {
    const results = await runAiProbes({
      url: "https://shop.example/",
      enabled: false,
      lookup: async () => [{ address: "8.8.8.8" }],
      fetch: async () => {
        throw new Error("probe must not fetch");
      },
    });
    expect(results).toHaveLength(5);
    expect(results.every((item) => item.outcome === "unknown")).toBe(true);
    expect(probeAccessRate(results).rate).toBeNull();
  });

  it("uses allowed over allowed plus blocked, and leaves errors out", async () => {
    const statuses = [200, 403, 429, 200, 503];
    let index = 0;
    const results = await runAiProbes({
      url: "https://shop.example/",
      enabled: true,
      lookup: async () => [{ address: "8.8.8.8" }],
      fetch: async () => ({ status: statuses[index++] ?? 500 }),
    });
    const rate = probeAccessRate(results);
    expect(rate.allowed).toBe(2);
    expect(rate.blocked).toBe(1);
    expect(rate.error).toBe(2);
    expect(rate.rate).toBe(2 / 3);
    expect(rate.unknown).toBe(0);
    expect(rate.partial).toBe(false);
  });
});
