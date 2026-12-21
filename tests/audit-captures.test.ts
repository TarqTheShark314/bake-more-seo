import { describe, expect, it } from "vitest";
import { MAX_BODY } from "@/lib/audits/fetch";
import { runSiteAudit } from "@/lib/audits/run";
import { createMemoryStores } from "@/lib/store/memory";

const shell = `<!doctype html><html><body><div id="root"></div></body></html>`;
const rendered = `<!doctype html><html><body><main><h1>Rendered home</h1><p>${"word ".repeat(80)}</p></main></body></html>`;

function fetcher(bodyFor: (url: string) => string) {
  return {
    async fetch(url: string) {
      if (/\/(robots\.txt|sitemap\.xml|llms\.txt)$/.test(url)) {
        return { url, status: 404, headers: { "content-type": "text/plain" }, body: "" };
      }
      return { url, status: 200, headers: { "content-type": "text/html" }, body: bodyFor(url) };
    },
  };
}

async function project() {
  const stores = createMemoryStores();
  const saved = await stores.projects.create({
    name: "Shop",
    primaryDomain: "shop.example",
    competitorDomains: [],
    monthlyApiBudgetUsd: null,
    crawlPageCap: 5,
  });
  return { stores, saved };
}

describe("page captures", () => {
  it("stores nothing when AUDIT_CAPTURE is off", async () => {
    const { stores, saved } = await project();
    const result = await runSiteAudit({
      project: saved,
      stores,
      env: { AUDIT_MODE: "live", AUDIT_PLAYWRIGHT: "0" },
      fetcher: fetcher(() => shell),
      renderer: async () => rendered,
    });
    expect(await stores.audits.listCaptures(saved.id, result.run.id)).toEqual([]);
  });

  it("stores the raw shell and the rendered body side by side", async () => {
    const { stores, saved } = await project();
    const result = await runSiteAudit({
      project: saved,
      stores,
      env: { AUDIT_MODE: "live", AUDIT_CAPTURE: "1", AUDIT_PLAYWRIGHT: "0" },
      fetcher: fetcher(() => shell),
      renderer: async () => rendered,
    });
    const rows = await stores.audits.listCaptures(saved.id, result.run.id);
    const raw = rows.find((row) => row.source === "raw");
    const next = rows.find((row) => row.source === "rendered");
    expect(raw?.documentKey).toBe(next?.documentKey);
    expect(raw?.body).toContain('id="root"');
    expect(next?.body).toContain("Rendered home");
    expect(next?.profile).toBe("desktop");
    expect(raw?.profile).toBe("");
  });

  it("keeps a 1 MB prefix and marks the capture truncated", async () => {
    const { stores, saved } = await project();
    const huge = `x`.repeat(MAX_BODY + 40);
    const result = await runSiteAudit({
      project: saved,
      stores,
      env: { AUDIT_MODE: "live", AUDIT_CAPTURE: "1" },
      fetcher: fetcher(() => huge),
      renderer: async () => null,
    });
    const [row] = await stores.audits.listCaptures(saved.id, result.run.id);
    expect(row?.source).toBe("raw");
    expect(row?.truncated).toBe(true);
    expect(row?.bodyBytes).toBe(MAX_BODY + 40);
    expect(row?.storedBytes).toBe(MAX_BODY);
    expect(row?.body.length).toBe(MAX_BODY);
  });
});
