import { describe, expect, it } from "vitest";
import {
  LAST_PROJECT_KEY,
  clearLastProjectId,
  readLastProjectId,
  resolveLastProjectId,
  writeLastProjectId,
} from "@/lib/nav/last-project";

function memoryStorage(seed: Record<string, string> = {}) {
  const map = new Map(Object.entries(seed));
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
    removeItem: (key: string) => {
      map.delete(key);
    },
  };
}

describe("last project", () => {
  it("round-trips an id", () => {
    const storage = memoryStorage();
    writeLastProjectId(storage, "abc");
    expect(readLastProjectId(storage)).toBe("abc");
    expect(storage.getItem(LAST_PROJECT_KEY)).toBe("abc");
  });

  it("clears stale ids not in known list", () => {
    const storage = memoryStorage({ [LAST_PROJECT_KEY]: "gone" });
    expect(resolveLastProjectId(storage, ["alive"])).toBeNull();
    expect(readLastProjectId(storage)).toBeNull();
  });

  it("keeps known ids", () => {
    const storage = memoryStorage({ [LAST_PROJECT_KEY]: "alive" });
    expect(resolveLastProjectId(storage, ["alive"])).toBe("alive");
  });

  it("clear removes the key", () => {
    const storage = memoryStorage({ [LAST_PROJECT_KEY]: "abc" });
    clearLastProjectId(storage);
    expect(readLastProjectId(storage)).toBeNull();
  });
});
