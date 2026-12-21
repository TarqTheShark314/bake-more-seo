import { describe, expect, it } from "vitest";
import { rankQueueEnabled } from "@/lib/ranks/queue";

describe("scheduled rank queue", () => {
  it("stays on the live endpoint unless RANK_SCHEDULE_QUEUE is standard", () => {
    expect(rankQueueEnabled({})).toBe(false);
    expect(rankQueueEnabled({ RANK_SCHEDULE_QUEUE: "live" })).toBe(false);
    expect(rankQueueEnabled({ RANK_SCHEDULE_QUEUE: "standard" })).toBe(true);
  });
});
