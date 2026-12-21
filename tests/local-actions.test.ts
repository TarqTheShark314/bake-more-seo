import { beforeEach, describe, expect, it, vi } from "vitest";
import { DataForSeoClient } from "@/lib/dataforseo/client";
import { createMemoryStores } from "@/lib/store/memory";
import type { Stores } from "@/lib/store/types";

const bag = vi.hoisted(() => ({
  runtime: null as {
    stores: Stores;
    client: DataForSeoClient;
    config: { mode: "mock"; reason: "explicit" } | { mode: "misconfigured"; message: string };
    budgetSource: "mock";
  } | null,
}));

vi.mock("@/lib/auth/guard", () => ({
  requireUser: async () => ({ email: "ada@bakemorepies.com" }),
}));

vi.mock("next/cache", () => ({
  revalidatePath: () => undefined,
}));

vi.mock("@/server/runtime", () => ({
  isUuid: (value: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value),
  getRuntime: () => {
    if (!bag.runtime) throw new Error("runtime missing");
    return bag.runtime;
  },
}));

import { markDealershipAction, runLocalCheckAction, deleteLocationAction, saveLocationAction } from "@/app/actions/local";

const quiet = { error: null };

function form(entries: Record<string, string>): FormData {
  const data = new FormData();
  for (const [key, value] of Object.entries(entries)) data.set(key, value);
  return data;
}

describe("local form errors", () => {
  let stores: Stores;

  beforeEach(() => {
    stores = createMemoryStores();
    bag.runtime = {
      stores,
      client: new DataForSeoClient({ config: { mode: "mock", reason: "explicit" } }),
      config: { mode: "mock", reason: "explicit" },
      budgetSource: "mock",
    };
  });

  it("tells the user when a location cannot be saved or checked", async () => {
    const project = await stores.projects.create({
      name: "Northside Ford",
      primaryDomain: "northsideford.example",
      competitorDomains: [],
      monthlyApiBudgetUsd: 6,
      seedKeywords: ["ford dealer"],
      businessSummary: "Sells new and used Ford vehicles to local households.",
    });
    const unmarked = await saveLocationAction(
      quiet,
      form({
        projectId: project.id,
        label: "Downtown",
        businessName: "Northside Ford",
        keyword: "ford dealer",
        address: "10 Main St",
        phone: "555-0100",
        latitude: "33.5",
        longitude: "-86.8",
      }),
    );
    expect(unmarked.error).toMatch(/dealership or add a physical location/);
    expect(await stores.local.listLocations(project.id)).toEqual([]);
    const unmarkedRun = await runLocalCheckAction(
      quiet,
      form({ projectId: project.id, locationId: "00000000-0000-4000-8000-000000000099" }),
    );
    expect(unmarkedRun.error).toMatch(/dealership or add a physical location/);

    expect((await markDealershipAction(quiet, form({ projectId: "not-a-uuid" }))).error).toBe("Project not found.");
    expect((await markDealershipAction(quiet, form({ projectId: project.id }))).error).toBeNull();

    const badCoordinates = await saveLocationAction(
      quiet,
      form({
        projectId: project.id,
        label: "Downtown",
        businessName: "Northside Ford",
        keyword: "ford dealer",
        address: "10 Main St",
        phone: "555-0100",
        latitude: "nope",
        longitude: "-86.8",
      }),
    );
    expect(badCoordinates.error).toMatch(/latitude/i);

    const short = await saveLocationAction(
      quiet,
      form({
        projectId: project.id,
        label: "D",
        businessName: "Northside Ford",
        keyword: "ford dealer",
        address: "10 Main St",
        phone: "555-0100",
        latitude: "33.5",
        longitude: "-86.8",
      }),
    );
    expect(short.error).toMatch(/label, business name/);

    const saved = await saveLocationAction(
      quiet,
      form({
        projectId: project.id,
        label: "Downtown",
        businessName: "Northside Ford",
        keyword: "ford dealer",
        address: "10 Main St",
        phone: "555-0100",
        latitude: "33.5",
        longitude: "-86.8",
      }),
    );
    expect(saved.error).toBeNull();
    const [location] = await stores.local.listLocations(project.id);
    expect(location?.label).toBe("Downtown");

    if (!bag.runtime) throw new Error("runtime missing");
    const client = bag.runtime.client;
    bag.runtime = {
      stores,
      client,
      budgetSource: "mock",
      config: { mode: "misconfigured", message: "DataForSEO credentials are missing." },
    };
    const blocked = await runLocalCheckAction(quiet, form({ projectId: project.id, locationId: location!.id }));
    expect(blocked.error).toBe("DataForSEO credentials are missing.");

    bag.runtime = {
      stores,
      client,
      budgetSource: "mock",
      config: { mode: "mock", reason: "explicit" },
    };
    const missing = await runLocalCheckAction(quiet, form({ projectId: project.id, locationId: "00000000-0000-4000-8000-000000000099" }));
    expect(missing.error).toBe("Location not found.");
  });

  it("saves and runs a check for a physical location that is not a dealership", async () => {
    const project = await stores.projects.create({
      name: "Riverbend",
      primaryDomain: "riverbend.example",
      competitorDomains: [],
      monthlyApiBudgetUsd: 6,
      seedKeywords: ["grass fed beef"],
      businessSummary: "Raises grass-fed beef cattle in Floral City.",
      hasPhysicalLocation: true,
      physicalAddress: "100 Farm Road",
      physicalCity: "Floral City",
    });
    expect(await stores.local.isDealership(project.id)).toBe(false);

    const saved = await saveLocationAction(
      quiet,
      form({
        projectId: project.id,
        label: "Farm",
        businessName: "Riverbend",
        keyword: "grass fed beef",
        address: "100 Farm Road",
        phone: "555-0199",
        latitude: "28.7",
        longitude: "-82.3",
      }),
    );
    expect(saved.error).toBeNull();
    const [location] = await stores.local.listLocations(project.id);
    expect(location?.label).toBe("Farm");

    const ran = await runLocalCheckAction(quiet, form({ projectId: project.id, locationId: location!.id }));
    expect(ran.error).toBeNull();
  });

  it("refuses blank coordinates, edits a location by label, and removes it", async () => {
    const project = await stores.projects.create({
      name: "Hillside",
      primaryDomain: "hillside.example",
      competitorDomains: [],
      monthlyApiBudgetUsd: 6,
      seedKeywords: ["jeep dealer"],
      businessSummary: "Sells new and used Jeeps.",
    });
    await markDealershipAction(quiet, form({ projectId: project.id }));
    const fields = { projectId: project.id, label: "Birmingham", businessName: "Hillside", keyword: "jeep dealer", address: "100 Main Street", phone: "205-957-1313" };
    const blank = await saveLocationAction(quiet, form({ ...fields, latitude: "", longitude: "" }));
    expect(blank.error).toMatch(/latitude and longitude/);
    const zero = await saveLocationAction(quiet, form({ ...fields, latitude: "0", longitude: "0" }));
    expect(zero.error).toMatch(/latitude and longitude/);
    expect(await stores.local.listLocations(project.id)).toEqual([]);
    expect((await saveLocationAction(quiet, form({ ...fields, latitude: "33.5", longitude: "-86.6" }))).error).toBeNull();
    expect((await saveLocationAction(quiet, form({ ...fields, label: " birmingham ", latitude: "33.518873", longitude: "-86.661756" }))).error).toBeNull();
    const saved = await stores.local.listLocations(project.id);
    expect(saved).toHaveLength(1);
    expect(saved[0].latitude).toBeCloseTo(33.518873);
    expect((await deleteLocationAction(quiet, form({ projectId: project.id, locationId: saved[0].id }))).error).toBeNull();
    expect(await stores.local.listLocations(project.id)).toEqual([]);
    expect((await deleteLocationAction(quiet, form({ projectId: project.id, locationId: saved[0].id }))).error).toBe("Location not found.");
  });
});
