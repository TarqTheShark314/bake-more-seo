import { describe } from "vitest";
import { createMemoryTurnStore } from "@/lib/helper/turns";
import { registerTurnStoreCases } from "./turn-store-suite";

describe("helper turn store", () => {
  registerTurnStoreCases(async () => {
    let now = 5_000;
    return {
      store: createMemoryTurnStore(new Map(), { now: () => now }),
      at(next: number) {
        now = next;
      },
    };
  });
});
