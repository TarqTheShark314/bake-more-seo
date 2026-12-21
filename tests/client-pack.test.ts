import { describe, expect, it } from "vitest";
import { importClientPack, parseClientPack, summarizeClientPack } from "@/lib/projects/client-pack";
import { createMemoryStores } from "@/lib/store/memory";

const SUMMARY = "Sells grass-fed beef boxes to households.";

describe("client pack import", () => {
  it("reads CSV and JSON without turning the domain into a seed", () => {
    const csv = [
      "domain,name,business_summary,seed_keywords,competitors,market,notes",
      `riverbendcattlecompany.com,Riverbend Cattle,"${SUMMARY}","grass fed beef|beef boxes",rivalranch.com,2840:en,Call the ranch`,
    ].join("\n");
    expect(parseClientPack(csv)[0]).toMatchObject({
      domain: "riverbendcattlecompany.com",
      name: "Riverbend Cattle",
      businessSummary: SUMMARY,
      seedKeywords: ["grass fed beef", "beef boxes"],
      competitors: ["rivalranch.com"],
      locationCode: 2840,
      languageCode: "en",
      notes: "Call the ranch",
    });
    const json = JSON.stringify({
      clients: [{ domain: "https://www.RivalRanch.com/about", seed_keywords: ["beef boxes"], competitors: ["other-ranch.com"], business_summary: SUMMARY }],
    });
    expect(parseClientPack(json)[0]?.domain).toBe("rivalranch.com");
    expect(parseClientPack(json)[0]?.seedKeywords).toEqual(["beef boxes"]);
  });

  it("creates a project from the pack and updates the same domain without inventing seeds", async () => {
    const stores = createMemoryStores();
    const created = await importClientPack(
      stores,
      `domain,business_summary,seed_keywords,competitors\nriverbendcattlecompany.com,"${SUMMARY}",grass fed beef,rivalranch.com\n`,
    );
    expect(created[0]?.action).toBe("created");
    const project = (await stores.projects.list())[0];
    expect(project?.name).toBe("riverbendcattlecompany.com");
    expect(project?.seedKeywords).toEqual(["grass fed beef"]);
    expect(project?.seedKeywords.join(" ")).not.toMatch(/riverbend/);
    expect(project?.competitorDomains).toEqual(["rivalranch.com"]);
    expect(project?.locationCode).toBe(2840);

    const updated = await importClientPack(
      stores,
      JSON.stringify({ clients: [{ domain: "riverbendcattlecompany.com", seed_keywords: ["beef boxes"], notes: "kept off the project" }] }),
    );
    expect(updated[0]).toMatchObject({ action: "updated", notes: "kept off the project" });
    const again = (await stores.projects.list())[0];
    expect(again?.seedKeywords).toEqual(["beef boxes"]);
    expect(again?.businessSummary).toBe(SUMMARY);
    expect(again?.competitorDomains).toEqual(["rivalranch.com"]);
  });

  it("rejects a domain-only row and a placeholder competitor without writing a project", async () => {
    const stores = createMemoryStores();
    const rows = await importClientPack(
      stores,
      JSON.stringify({
        clients: [
          { domain: "only-domain.com" },
          { domain: "placeholder.com", business_summary: SUMMARY, seed_keywords: ["grass fed beef"], competitors: ["rival.example"] },
        ],
      }),
    );
    expect(rows.map((row) => row.action)).toEqual(["error", "error"]);
    expect(rows[0]?.message).toMatch(/seed keywords/);
    expect(rows[0]?.message).toMatch(/not taken from the domain/);
    expect(rows[1]?.message).toMatch(/placeholder/);
    expect(await stores.projects.list()).toEqual([]);
  });

  it("imports a 70-row Semrush-style file and keeps going after one bad row", async () => {
    const stores = createMemoryStores();
    const lines = ["Semrush projects", "Project,Root domain,Description,Keywords,Competitors,Location"];
    for (let index = 1; index <= 70; index += 1) {
      const keywords = index === 40 ? "" : "ford dealer,used trucks";
      const competitors = index === 40 ? "rival.example" : "otherranch.com";
      lines.push(`Dealer ${index},dealer-${index}.example,"Sells new and used vehicles to local households.","${keywords}","${competitors}",United States`);
    }
    const rows = await importClientPack(stores, lines.join("\n"));
    expect(rows).toHaveLength(70);
    expect(rows.filter((row) => row.action === "created")).toHaveLength(69);
    expect(rows.find((row) => row.domain === "dealer-40.example")?.action).toBe("error");
    expect(rows.find((row) => row.domain === "dealer-40.example")?.message).toMatch(/seed keywords/);
    expect(rows.find((row) => row.domain === "dealer-40.example")?.message).toMatch(/not taken from the domain/);
    const created = (await stores.projects.list()).find((item) => item.primaryDomain === "dealer-1.example");
    expect(created?.name).toBe("Dealer 1");
    expect(created?.seedKeywords).toEqual(["ford dealer", "used trucks"]);
    expect(created?.seedKeywords.join(" ")).not.toMatch(/dealer-1/);
    expect(created?.locationCode).toBe(2840);
    expect(created?.languageCode).toBe("en");
    expect(summarizeClientPack(rows)).toBe("69 created, 1 error");

    const previewStores = createMemoryStores();
    const preview = await importClientPack(previewStores, lines.join("\n"), { write: false });
    expect(preview.filter((row) => row.action === "preview")).toHaveLength(69);
    expect(await previewStores.projects.list()).toEqual([]);
    expect(summarizeClientPack(preview)).toBe("69 previewed, 1 error");
  });

  it("reports an unknown location without using it as a market", async () => {
    const stores = createMemoryStores();
    const rows = await importClientPack(
      stores,
      `domain,business_summary,keywords,competitors,location\nriverbendcattlecompany.com,"${SUMMARY}",grass fed beef,rivalranch.com,Birmingham\n`,
    );
    expect(rows[0]?.action).toBe("created");
    expect(rows[0]?.message).toMatch(/United States/);
    expect(rows[0]?.notes).toMatch(/Birmingham/);
    expect((await stores.projects.list())[0]?.locationCode).toBe(2840);
  });
});
