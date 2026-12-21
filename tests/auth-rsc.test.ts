import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const calls = vi.hoisted(() => ({ get: 0, list: 0, rollup: 0 }));
const headerBag = vi.hoisted(() => ({ current: new Headers() }));

const SECRET = {
  id: "3b23eaca-6b2e-4cdf-a2d7-9308f02a9905",
  name: "Riverbend Secret",
  primaryDomain: "secret.example",
  competitorDomains: [],
  monthlyApiBudgetUsd: 999,
  crawlPageCap: 50,
  cmsProvider: null,
  locationCode: 2840,
  languageCode: "en",
  devices: ["desktop"],
  rankCompetitorDomains: [],
  systemKey: null,
  gscProperty: null,
  seedKeywords: ["secret keyword"],
  businessSummary: "secret spend",
  createdAt: new Date(0),
  updatedAt: new Date(0),
};

vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => (name === "bmp_session" ? { value: "x" } : undefined),
  }),
  headers: async () => headerBag.current,
}));

vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`REDIRECT:${url}`);
  },
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
  unstable_rethrow: (error: unknown) => {
    if (error instanceof Error && error.message.startsWith("REDIRECT:")) throw error;
  },
}));

vi.mock("@/server/runtime", () => ({
  getRuntime: () => ({
    stores: {
      projects: {
        get: async () => {
          calls.get += 1;
          return SECRET;
        },
        list: async () => {
          calls.list += 1;
          return [SECRET];
        },
      },
      spend: {
        summarizeByProject: async () => {
          calls.rollup += 1;
          return new Map([[SECRET.id, { liveSpendUsd: 999, reservedUsd: 0, mockSpendUsd: 0, cacheHits: 0, vendorCalls: 0, avoidedSpendUsd: 0 }]]);
        },
        list: async () => [],
      },
      audits: {
        latestCompleted: async () => null,
        listIssues: async () => [],
      },
    },
    client: {},
    config: { mode: "mock", reason: "explicit" },
    budgetSource: "mock",
  }),
  isUuid: (value: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value),
}));

import { canonicalHostRedirect } from "@/lib/auth/policy";
import { getWorkspaceRuntime, loadMonthRollup, loadProject } from "@/server/loaders";
import { createMemoryAuthStore, setAuthStore } from "@/lib/auth/store";
import { applyTestAuthEnv, clearTestAuth } from "./support/auth";

const PROJECT_PATH = "/projects/3b23eaca-6b2e-4cdf-a2d7-9308f02a9905";

function rscRequest(pathname: string) {
  return new Request(`https://seo.example.com${pathname}`, {
    headers: {
      cookie: "bmp_session=x",
      RSC: "1",
      Accept: "text/x-component",
      "Next-Url": pathname,
      "x-bmp-pathname": pathname,
    },
  });
}

describe("forged session on an RSC navigation", () => {
  beforeEach(() => {
    calls.get = 0;
    calls.list = 0;
    calls.rollup = 0;
    applyTestAuthEnv();
    setAuthStore(createMemoryAuthStore());
    headerBag.current = new Headers({
      host: "seo.example.com",
      "x-forwarded-host": "seo.example.com",
      "x-forwarded-proto": "https",
      "x-bmp-pathname": PROJECT_PATH,
      RSC: "1",
      Accept: "text/x-component",
      "Next-Url": PROJECT_PATH,
      cookie: "bmp_session=x",
    });
  });

  afterEach(() => {
    clearTestAuth();
  });

  it("returns no project data for a forged cookie", async () => {
    const request = rscRequest(PROJECT_PATH);
    expect(request.headers.get("cookie")).toBe("bmp_session=x");
    expect(request.headers.get("RSC")).toBe("1");

    const loaded = await capture(() => loadProject(SECRET.id));
    const rollup = await capture(() => loadMonthRollup());
    const runtime = await capture(() => getWorkspaceRuntime());

    for (const result of [loaded, rollup, runtime]) {
      expect(result).toBe("REDIRECT:/sign-in");
      expect(result).not.toContain("Riverbend");
      expect(result).not.toContain("secret.example");
      expect(result).not.toContain("secret keyword");
    }
    expect(calls).toEqual({ get: 0, list: 0, rollup: 0 });
  });

  it("sends a workspace request on another host to the same path on AUTH_URL before reading data", async () => {
    headerBag.current = new Headers({
      host: "preview.vercel.app",
      "x-forwarded-host": "preview.vercel.app",
      "x-forwarded-proto": "https",
      "x-bmp-pathname": "/spend?range=month",
      cookie: "bmp_session=x",
      RSC: "1",
    });
    expect(canonicalHostRedirect({
      pathname: "/spend",
      search: "?range=month",
      host: "preview.vercel.app",
      authUrl: "https://seo.example.com",
    })).toBe("https://seo.example.com/spend?range=month");
    const result = await capture(() => loadProject(SECRET.id));
    expect(result).toBe("REDIRECT:https://seo.example.com/spend?range=month");
    expect(calls.get).toBe(0);
  });
});

async function capture(run: () => Promise<unknown>): Promise<string> {
  try {
    const value = await run();
    return JSON.stringify(value);
  } catch (error) {
    return error instanceof Error ? error.message.replace(/^REDIRECT:/, "REDIRECT:") : String(error);
  }
}
