import { afterEach, describe, expect, it, vi } from "vitest";
import { capturesFromHits } from "@/lib/audits/captures";
import { runSiteAudit } from "@/lib/audits/run";
import { MAX_STORED_ERROR, storedErrorMessage, stripNullBytesDeep } from "@/lib/audits/stored-text";
import type { CrawlHit } from "@/lib/audits/types";
import { createMemoryStores } from "@/lib/store/memory";

const NUL = String.fromCharCode(0);
const page = `<!doctype html><html><body><main><h1>Home</h1><p>${"word ".repeat(80)}</p></main></body></html>`;

function hit(requestedUrl: string, finalUrl: string, body: string, extra: Partial<CrawlHit> = {}): CrawlHit {
  return { requestedUrl, finalUrl, status: 200, contentType: "text/html", body, offHost: false, fetchFailed: false, ...extra } as CrawlHit;
}

/** Same shape drizzle throws: the SQL and every bound value in the message, the Postgres error as the cause. */
function failedInsert(table: string): Error {
  const cause = Object.assign(new Error("duplicate key value"), { code: "23505", constraint_name: `${table}_slot` });
  return new Error(`Failed query: insert into "${table}" ("id", "body") values (default, $1)\nparams: https://shop.example/?token=secret,${page.repeat(20)}`, { cause });
}

const fetcher = {
  async fetch(url: string) {
    if (/\/(robots\.txt|sitemap\.xml|llms\.txt)$/.test(url)) return { url, status: 404, headers: { "content-type": "text/plain" }, body: "" };
    return { url, status: 200, headers: { "content-type": "text/html" }, body: page };
  },
};

async function project() {
  const stores = createMemoryStores();
  const saved = await stores.projects.create({ name: "Shop", primaryDomain: "shop.example", competitorDomains: [], monthlyApiBudgetUsd: null, crawlPageCap: 5 });
  return { stores, saved };
}

afterEach(() => vi.restoreAllMocks());

describe("capture rows", () => {
  it("keeps one row per slot when two URLs end on the same final URL", () => {
    const rows = capturesFromHits([
      hit("https://shop.example/old", "https://shop.example/new", "first"),
      hit("https://shop.example/older", "https://www.shop.example/new/", "second"),
      hit("https://shop.example/oldest", "https://shop.example/new?utm_source=x", "third", { jsRendered: true, renderProfile: "desktop", rawBody: "shell" }),
    ]);
    expect(rows.map((row) => [row.documentKey, row.source, row.profile, row.body])).toEqual([
      ["https://shop.example/new", "raw", "", "first"],
      ["https://shop.example/new", "rendered", "desktop", "third"],
    ]);
  });

  it("strips null bytes and measures the text that is stored", () => {
    const [row] = capturesFromHits([hit("https://shop.example/", "https://shop.example/", `<p>a${NUL}b</p>${NUL}`)]);
    expect(row?.body).toBe("<p>ab</p>");
    expect(row?.storedBytes).toBe(9);
    expect(row?.truncated).toBe(false);
  });

  it("does not add a slot twice when the same run saves again", async () => {
    const { stores, saved } = await project();
    const run = await stores.audits.createRun({ projectId: saved.id, mode: "live", pageCap: 5, startedAt: new Date() });
    const rows = capturesFromHits([hit("https://shop.example/", "https://shop.example/", "one")]);
    await stores.audits.saveCaptures(saved.id, run.id, rows);
    expect(await stores.audits.saveCaptures(saved.id, run.id, rows)).toEqual([]);
    expect(await stores.audits.listCaptures(saved.id, run.id)).toHaveLength(1);
  });
});

describe("audit save failures", () => {
  it("finishes the crawl when captures cannot be saved, and logs without page HTML", async () => {
    const { stores, saved } = await project();
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.spyOn(stores.audits, "saveCaptures").mockRejectedValue(failedInsert("audit_page_captures"));
    const result = await runSiteAudit({ project: saved, stores, env: { AUDIT_MODE: "live", AUDIT_CAPTURE: "1", AUDIT_PLAYWRIGHT: "0" } as unknown as NodeJS.ProcessEnv, fetcher, renderer: async () => null });
    expect(result.run.status).toBe("completed");
    expect(result.run.pagesCrawled).toBeGreaterThan(0);
    expect(log).toHaveBeenCalledWith("Audit page captures were not saved.", {
      runId: result.run.id,
      error: "Database insert into audit_page_captures failed (23505, audit_page_captures_slot).",
    });
  });

  it("stores a short error with no bound values when a required save fails", async () => {
    const { stores, saved } = await project();
    vi.spyOn(stores.audits, "saveRenderPages").mockRejectedValue(failedInsert("audit_render_pages"));
    await expect(
      runSiteAudit({ project: saved, stores, env: { AUDIT_MODE: "live", AUDIT_PLAYWRIGHT: "0" } as unknown as NodeJS.ProcessEnv, fetcher, renderer: async () => null }),
    ).rejects.toThrow("Database insert into audit_render_pages failed");
    const run = await stores.audits.latestRun(saved.id);
    expect(run?.status).toBe("failed");
    expect(run?.error).toBe("Database insert into audit_render_pages failed (23505, audit_render_pages_slot).");
  });

  it("caps other errors and removes HTML and URL query strings", () => {
    expect(storedErrorMessage(new Error("x".repeat(5_000)))).toHaveLength(MAX_STORED_ERROR);
    expect(storedErrorMessage(new Error(`Bad page ${page} at the end`))).toBe("Bad page at the end");
    expect(storedErrorMessage(new Error("Fetch of https://shop.example/a?token=secret failed"))).toBe("Fetch of https://shop.example/a failed");
    expect(storedErrorMessage(null)).toBe("Audit failed.");
    expect(storedErrorMessage(new Error("The crawl did not fetch any pages."))).toBe("The crawl did not fetch any pages.");
  });

  it("strips null bytes inside nested checkpoint data", () => {
    const at = new Date();
    expect(stripNullBytesDeep({ pages: [{ text: `a${NUL}b`, status: 200, note: null }], at })).toEqual({ pages: [{ text: "ab", status: 200, note: null }], at });
  });
});
