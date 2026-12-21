import { beforeEach, describe, expect, it, vi } from "vitest";
import { GET as sharePdf } from "@/app/api/share/reports/[token]/route";
import { monthPeriod } from "@/lib/reports/monthly";
import { saveMonthlyReport } from "@/lib/reports/schedule";
import { createMemoryStores } from "@/lib/store/memory";
import type { Stores } from "@/lib/store/types";

const auth = vi.hoisted(() => ({ signedIn: true }));
const bag = vi.hoisted(() => ({ stores: null as Stores | null }));

vi.mock("@/lib/auth/guard", () => ({
  requireUser: async () => {
    if (!auth.signedIn) throw new Error("sign-in required");
    return { id: "user", email: "ada@bakemorepies.com" };
  },
}));

vi.mock("next/cache", () => ({
  revalidatePath: () => undefined,
}));

vi.mock("@/server/runtime", () => ({
  isUuid: (value: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value),
  getRuntime: () => {
    if (!bag.stores) throw new Error("runtime missing");
    return { stores: bag.stores };
  },
}));

import { revokeMonthlyReportAction } from "@/app/actions/monthly-report";

function form(entries: Record<string, string>): FormData {
  const data = new FormData();
  for (const [key, value] of Object.entries(entries)) data.set(key, value);
  return data;
}

async function client(stores: Stores, name: string, domain: string) {
  return stores.projects.create({
    name,
    primaryDomain: domain,
    competitorDomains: [],
    monthlyApiBudgetUsd: 10,
    seedKeywords: ["pie"],
    businessSummary: "A shop that sells pies.",
  });
}

describe("revoke monthly report action", () => {
  let stores: Stores;

  beforeEach(() => {
    auth.signedIn = true;
    stores = createMemoryStores();
    bag.stores = stores;
  });

  it("requires a signed-in user before it reads a project", async () => {
    const shop = await client(stores, "Shop", "shop.example");
    const saved = await saveMonthlyReport(stores, shop, new Date());
    auth.signedIn = false;
    await expect(revokeMonthlyReportAction(form({ projectId: shop.id }))).rejects.toThrow(/sign-in required/);
    expect(await stores.monthlyReports.getByToken(saved.token)).not.toBeNull();
  });

  it("ignores a missing or invalid project id and a project that does not exist", async () => {
    const shop = await client(stores, "Shop", "shop.example");
    const saved = await saveMonthlyReport(stores, shop, new Date());
    await revokeMonthlyReportAction(form({}));
    await revokeMonthlyReportAction(form({ projectId: "not-a-uuid", token: saved.token }));
    await revokeMonthlyReportAction(form({ projectId: "11111111-1111-4111-8111-111111111111", token: saved.token }));
    expect(await stores.monthlyReports.getByToken(saved.token)).not.toBeNull();
  });

  it("refuses the prospects project", async () => {
    const prospects = await stores.projects.insertSystemProject({
      systemKey: "prospects",
      name: "Prospects",
      primaryDomain: "prospects.example",
      competitorDomains: [],
      monthlyApiBudgetUsd: 20,
      crawlPageCap: 1,
      gscProperty: null,
    });
    const saved = await saveMonthlyReport(stores, prospects, new Date());
    await revokeMonthlyReportAction(form({ projectId: prospects.id }));
    expect(await stores.monthlyReports.getByToken(saved.token)).not.toBeNull();
  });

  it("revokes only the posted project's current month, including an older token, and ignores a posted token", async () => {
    const now = new Date();
    const shop = await client(stores, "Shop", "shop.example");
    const other = await client(stores, "Other", "other.example");
    const first = await saveMonthlyReport(stores, shop, now);
    const second = await saveMonthlyReport(stores, shop, new Date(now.getTime() + 1000));
    const kept = await saveMonthlyReport(stores, other, now);
    expect(second.period).toBe(monthPeriod(now));
    await revokeMonthlyReportAction(form({ projectId: shop.id, token: kept.token }));
    expect(await stores.monthlyReports.getByToken(first.token, now)).toBeNull();
    expect(await stores.monthlyReports.getByToken(second.token, now)).toBeNull();
    expect(await stores.monthlyReports.getByToken(kept.token, now)).not.toBeNull();
    await revokeMonthlyReportAction(form({ projectId: other.id, token: second.token }));
    expect(await stores.monthlyReports.getByToken(kept.token, now)).toBeNull();
  });

  it("sends the share PDF with a private no-store header", async () => {
    const shop = await client(stores, "Shop", "shop.example");
    const saved = await saveMonthlyReport(stores, shop, new Date());
    const response = await sharePdf(new Request(`https://seo.example.com/api/share/reports/${saved.token}`), {
      params: Promise.resolve({ token: saved.token }),
    });
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("application/pdf");
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(response.headers.get("x-robots-tag")).toBe("noindex, nofollow");
  });
});
