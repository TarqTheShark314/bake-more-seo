import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const requestSlot = vi.hoisted(() => ({ id: 0 }));
const lookups = vi.hoisted(() => ({ n: 0 }));

vi.mock("react", async () => {
  const actual = await vi.importActual<typeof import("react")>("react");
  return {
    ...actual,
    cache<Args extends unknown[], Result>(fn: (...args: Args) => Result) {
      const results = new Map<string, Result>();
      return ((...args: Args) => {
        const key = `${requestSlot.id}:${JSON.stringify(args)}`;
        if (results.has(key)) return results.get(key) as Result;
        const value = fn(...args);
        results.set(key, value);
        return value;
      }) as typeof fn;
    },
  };
});

vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => (name === "bmp_session" ? { value: "session-token" } : undefined),
  }),
  headers: async () =>
    new Headers({
      host: "seo.example.com",
      "x-forwarded-host": "seo.example.com",
      "x-forwarded-proto": "https",
      "x-bmp-pathname": "/projects/3b23eaca-6b2e-4cdf-a2d7-9308f02a9905",
    }),
}));

vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`REDIRECT:${url}`);
  },
}));

vi.mock("@/server/runtime", () => ({
  getRuntime: () => ({
    stores: {
      projects: { get: async () => null },
      spend: { summarizeByProject: async () => new Map() },
    },
  }),
  isUuid: () => true,
}));

import { requireUser } from "@/lib/auth/guard";
import { getWorkspaceRuntime, loadMonthRollup, loadProject } from "@/server/loaders";
import { hashToken } from "@/lib/auth/crypto";
import { createMemoryAuthStore, setAuthStore, type AuthStore } from "@/lib/auth/store";
import { applyTestAuthEnv, clearTestAuth, TEST_AUTH_SECRET } from "./support/auth";

describe("session lookup per request", () => {
  beforeEach(async () => {
    requestSlot.id += 1;
    lookups.n = 0;
    applyTestAuthEnv();
    const store = createMemoryAuthStore();
    const readSession = store.readSession.bind(store);
    const wrapped: AuthStore = {
      ...store,
      readSession: async (tokenHash, now) => {
        lookups.n += 1;
        return readSession(tokenHash, now);
      },
    };
    setAuthStore(wrapped);
    const now = Date.now();
    const user = await store.upsertVerifiedUser("ada@bakemorepies.com", now);
    await store.insertSession({
      userId: user.id,
      tokenHash: hashToken("session-token", TEST_AUTH_SECRET),
      expiresAt: now + 60_000,
      now,
    });
  });

  afterEach(() => {
    clearTestAuth();
  });

  it("reads the session once when a project page checks it from every loader", async () => {
    const user = await requireUser();
    await Promise.all([
      requireUser(),
      requireUser(),
      getWorkspaceRuntime(),
      loadProject("3b23eaca-6b2e-4cdf-a2d7-9308f02a9905"),
      loadMonthRollup(),
      requireUser(),
    ]);
    expect(user.email).toBe("ada@bakemorepies.com");
    expect(lookups.n).toBe(1);
  });
});
