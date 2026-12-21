import { describe, expect, it, vi } from "vitest";
import { dedupePaid, paidDedupeSize, paidRequestKey, resetPaidDedupe, setPaidDedupeClock } from "@/lib/research/idempotency";

describe("paid request dedupe", () => {
  it("runs an identical project request once inside 10 seconds", async () => {
    resetPaidDedupe();
    let now = 1_000;
    setPaidDedupeClock(() => now);
    let calls = 0;
    const key = paidRequestKey("project-1", "labs.keyword_overview", { keywords: ["grass fed beef"] });
    const run = () =>
      dedupePaid(key, now, async () => {
        calls += 1;
        return calls;
      });
    const [first, second] = await Promise.all([run(), run()]);
    expect(first).toBe(1);
    expect(second).toBe(1);
    expect(calls).toBe(1);
    now = 12_000;
    const later = await dedupePaid(key, now, async () => {
      calls += 1;
      return calls;
    });
    expect(later).toBe(2);
    expect(calls).toBe(2);
  });

  it("does not share a request across projects", async () => {
    resetPaidDedupe();
    let calls = 0;
    const run = (projectId: string) =>
      dedupePaid(paidRequestKey(projectId, "domain-overview", { target: "riverbendcattlecompany.com" }), 5_000, async () => {
        calls += 1;
        return projectId;
      });
    expect(await run("a")).toBe("a");
    expect(await run("b")).toBe("b");
    expect(calls).toBe(2);
  });

  it("keeps a run that is still going after 10 seconds, then drops it 10 seconds after it settles", async () => {
    resetPaidDedupe();
    vi.useFakeTimers();
    let now = 0;
    setPaidDedupeClock(() => now);
    let calls = 0;
    let release: (value: number) => void = () => undefined;
    const key = paidRequestKey("project-1", "site-audit", { pageCap: 25 });
    const first = dedupePaid(key, now, () => {
      calls += 1;
      return new Promise<number>((resolve) => {
        release = resolve;
      });
    });
    now = 15_000;
    const during = dedupePaid(key, now, async () => {
      calls += 1;
      return 99;
    });
    expect(during).toBe(first);
    expect(calls).toBe(1);
    release(1);
    await expect(first).resolves.toBe(1);
    expect(paidDedupeSize(now)).toBe(1);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(paidDedupeSize()).toBe(0);
    vi.useRealTimers();
    resetPaidDedupe();
  });
});
