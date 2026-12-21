import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { LocalSeo } from "@/components/local-seo";
import { DataForSeoClient } from "@/lib/dataforseo/client";
import { citationStatus } from "@/lib/local/compare";
import { normalizeCitations, normalizeMapRank, runLocalCheck, type CitationRow, type GbpProfile, type MapRank } from "@/lib/local/run";
import { createMemoryStores } from "@/lib/store/memory";
import { paramsMatchLocation } from "@/lib/local/match";

const locationInput = {
  label: "Downtown",
  businessName: "Northside Ford",
  keyword: "ford dealer",
  address: "10 Main St, Birmingham, AL",
  phone: "555-0100",
  latitude: 33.5207,
  longitude: -86.8025,
};

describe("dealership local SEO", () => {
  it("keeps other clients off the view and checks a dealership without a network call", async () => {
    expect(citationStatus({ name: "Northside Ford", address: "10 Main St", phone: "555-0100" }, { source: "dir", name: "Northside Ford", address: "10 Main St", phone: "555-0100" })).toBe("consistent");
    expect(citationStatus({ name: "Northside Ford", address: "10 Main St", phone: "555-0100" }, { source: "dir", name: "Northside Ford", address: "1 Wrong Street", phone: "555-0100" })).toBe("mismatch");
    expect(citationStatus({ name: "Northside Ford", address: "10 Main St", phone: "555-0100" }, { source: "dir", name: null, address: null, phone: null })).toBe("missing");

    const stores = createMemoryStores();
    const project = await stores.projects.create({
      name: "Northside Ford",
      primaryDomain: "northsideford.example",
      competitorDomains: ["otherranch.com"],
      monthlyApiBudgetUsd: 6,
      seedKeywords: ["ford dealer"],
      businessSummary: "Sells new and used Ford vehicles to local households.",
    });
    expect(await stores.local.isDealership(project.id)).toBe(false);
    await stores.local.markDealership(project.id);
    const location = await stores.local.saveLocation({ projectId: project.id, ...locationInput });
    const fetchImpl = vi.fn(async () => {
      throw new Error("local checks must not call the network");
    });
    const client = new DataForSeoClient({ config: { mode: "mock", reason: "explicit" }, fetchImpl });
    const result = await runLocalCheck({ stores, client, budgetSource: "mock", now: new Date("2026-11-23T00:00:00.000Z") }, location);
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(result.gbp.budgetBlocked).toBe(false);
    const profile = result.gbp.rows[0] as GbpProfile;
    expect(profile.rating).toBe(4.6);
    expect(profile.reviewCount).toBe(12);
    const citations = result.citations.rows as CitationRow[];
    expect(citations.map((row) => row.status).sort()).toEqual(["consistent", "mismatch"]);
    expect((result.map.rows[0] as MapRank).rank).toBe(3);

    const quiet = await stores.local.saveLocation({ ...locationInput, projectId: project.id, label: "Quiet", keyword: "quiet dealer" });
    const quietResult = await runLocalCheck({ stores, client, budgetSource: "mock" }, quiet);
    expect((quietResult.gbp.rows[0] as GbpProfile).rating).toBeNull();
    expect((quietResult.gbp.rows[0] as GbpProfile).reviewCount).toBe(0);
    expect((quietResult.map.rows[0] as MapRank).rank).toBeNull();

    const tight = await stores.projects.create({
      name: "Tight Ford",
      primaryDomain: "tightford.example",
      competitorDomains: ["otherranch.com"],
      monthlyApiBudgetUsd: 0.001,
      seedKeywords: ["ford dealer"],
      businessSummary: "Sells new and used Ford vehicles to local households.",
    });
    await stores.local.markDealership(tight.id);
    const tightLocation = await stores.local.saveLocation({ projectId: tight.id, ...locationInput, label: "Lot" });
    const blocked = await runLocalCheck({ stores, client, budgetSource: "mock" }, tightLocation);
    expect(blocked.gbp.budgetBlocked).toBe(true);
    expect(blocked.map.rows).toEqual([]);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("renders a dash for an unranked map pack and zero reviews as zero", () => {
    const closed = renderToStaticMarkup(
      createElement(LocalSeo, {
        projectId: "00000000-0000-4000-8000-000000000001",
        dealership: false,
        locations: [],
        selected: null,
        gbp: null,
        citations: [],
        map: null,
        error: null,
      }),
    );
    expect(closed).toContain("dealership clients");
    expect(closed).not.toContain("Map pack");

    const farm = renderToStaticMarkup(
      createElement(LocalSeo, {
        projectId: "00000000-0000-4000-8000-000000000001",
        dealership: false,
        hasPhysicalLocation: true,
        locations: [],
        selected: null,
        gbp: null,
        citations: [],
        map: null,
        error: null,
      }),
    );
    expect(farm).toContain("Location label");
    expect(farm).not.toContain("Other projects stay off this view");

    const html = renderToStaticMarkup(
      createElement(LocalSeo, {
        projectId: "00000000-0000-4000-8000-000000000001",
        dealership: true,
        locations: [
          {
            id: "00000000-0000-4000-8000-000000000002",
            projectId: "00000000-0000-4000-8000-000000000001",
            ...locationInput,
            updatedAt: new Date("2026-11-23T00:00:00.000Z"),
          },
        ],
        selected: "00000000-0000-4000-8000-000000000002",
        gbp: { name: "Northside Ford", address: locationInput.address, phone: locationInput.phone, rating: null, reviewCount: 0 },
        citations: [{ source: "old-listing.example", name: "Northside Ford", address: "1 Wrong Street", phone: "555-0100", status: "mismatch" }],
        map: { keyword: "quiet dealer", rank: null },
        error: "Latitude is out of range.",
      }),
    );
    expect(html).toContain("Reviews 0");
    expect(html).toContain("Rating —");
    expect(html).toContain("quiet dealer: Not in top results");
    expect(html).toContain("mismatch");
    expect(html).toContain("Latitude is out of range.");
  });

  it("reads the client's own map rank and a business listing that has no top-level source", () => {
    const envelope = (items: unknown[]) => ({
      status_code: 20000,
      status_message: "Ok.",
      cost: 0.01,
      tasks: [{ status_code: 20000, status_message: "Ok.", cost: 0.01, result: [{ items }] }],
    });
    const expected = { name: "Northside Ford", address: "10 Main St, Birmingham, AL", phone: "555-0100" };
    const citations = normalizeCitations(
      envelope([
        {
          type: "business_listing",
          title: "Northside Ford",
          address: null,
          address_info: { address: "10 Main St", city: "Birmingham", region: "AL", zip: null },
          phone: null,
          domain: "www.northsideford.example",
          url: "https://www.northsideford.example/",
          contact_info: [{ type: "telephone", value: "555-0100", source: "google_business" }],
        },
        {
          type: "business_listing",
          title: "Northside Ford",
          address: "1 Wrong Street",
          phone: "555-0100",
          url: "https://old-listing.example/place",
        },
      ]),
      expected,
    );
    expect(citations.map((row) => row.source)).toEqual(["northsideford.example", "old-listing.example"]);
    expect(citations.map((row) => row.status)).toEqual(["consistent", "mismatch"]);
    expect(citations[0]?.phone).toBe("555-0100");

    const map = normalizeMapRank(
      envelope([
        { type: "local_pack", rank_group: 1, title: "Other Motors", phone: "(205) 555-0199", domain: "other.example" },
        { type: "local_pack", rank_group: 4, title: "Northside Ford of Birmingham", phone: "(205) 555-0198", domain: "dealer.example" },
        { type: "local_pack", rank_group: 7, title: "Unrelated", phone: "+1-205-555-0100", domain: "parts.example" },
      ]),
      "ford dealer",
      { name: "Northside Ford", phone: "555-0100", domain: "https://www.NorthsideFord.example/inventory" },
    );
    expect(map.rank).toBe(4);

    const byDomain = normalizeMapRank(
      envelope([{ type: "local_pack", rank_group: 2, title: "N. Ford", phone: "000", domain: "www.northsideford.example", url: "https://northsideford.example/" }]),
      "ford dealer",
      { name: "Totally Different", phone: "111-1111", domain: "northsideford.example" },
    );
    expect(byDomain.rank).toBe(2);

    const absent = normalizeMapRank(
      envelope([{ type: "local_pack", rank_group: 1, title: "Other Motors", phone: "555-0199", domain: "other.example" }]),
      "ford dealer",
      { name: "Northside Ford", phone: "555-0100", domain: "northsideford.example" },
    );
    expect(absent.rank).toBeNull();
  });

  it("stores results under the location so the page can show them", async () => {
    const stores = createMemoryStores();
    const project = await stores.projects.create({
      name: "Northside Ford",
      primaryDomain: "northsideford.example",
      competitorDomains: [],
      monthlyApiBudgetUsd: 6,
      seedKeywords: ["ford dealer"],
      businessSummary: "Sells Fords.",
    });
    await stores.local.markDealership(project.id);
    const location = await stores.local.saveLocation({ projectId: project.id, ...locationInput });
    const other = await stores.local.saveLocation({ ...locationInput, projectId: project.id, label: "Other", keyword: "other dealer" });
    const client = new DataForSeoClient({ config: { mode: "mock", reason: "explicit" }, fetchImpl: vi.fn() });
    const sent = vi.spyOn(client, "businessInfo");
    await runLocalCheck({ stores, client, budgetSource: "mock" }, location);
    expect(JSON.stringify(sent.mock.calls[0])).not.toContain("locationId");
    for (const endpoint of ["business.my_business_info", "business.listings", "serp.local_finder"] as const) {
      const entries = await stores.cache.list(project.id, endpoint, 20);
      expect(entries.length).toBeGreaterThan(0);
      expect(entries.every((entry) => paramsMatchLocation(entry.params, location))).toBe(true);
      expect(entries.some((entry) => paramsMatchLocation(entry.params, other))).toBe(false);
    }
    expect(paramsMatchLocation({ business_name: location.businessName, keyword: location.keyword }, location)).toBe(true);
  });
});
