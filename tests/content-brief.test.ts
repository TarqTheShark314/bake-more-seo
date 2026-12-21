import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { createMemoryStores } from "@/lib/store/memory";
import { fetchRivalPages } from "@/lib/content/fetch-rivals";
import { APPLE_PIE_PAA } from "@/lib/content/fixtures";
import { generateContentBrief } from "@/lib/content/brief";
import { savedBriefOpenedNote } from "@/lib/content/saved-note";
import { saveDraftScore, scoreDraft } from "@/lib/content/score";
import { schemaLine, selectBrief, stuffingNote } from "@/lib/content/view";
import { PROSPECTS_REFUSAL, SERP_BUDGET_NOTE, SERP_STALE_NOTE } from "@/lib/content/copy";
import { CONTENT_LLM_SAVE_MARGIN_MS, CONTENT_LLM_TIMEOUT_MS, CONTENT_PAGE_BUDGET_MS, applyOverlay, completeContentBrief, contentLlmDeadline, mockOverlay } from "@/lib/content/llm";
import { canStartPaidCall } from "@/lib/aeo/call-window";
import { buildSkeleton, fleschTarget, schemaSuggestion, SKELETON_META_TIP, SKELETON_TITLE_TIP, wordCountTarget } from "@/lib/content/skeleton";
import { CACHE_TTL_MS, DAY_MS, endpointLabel } from "@/lib/cache/ttl";
import { buildMockContentSerp } from "@/lib/content/serp-mock";
import { collapseKeyword, countSentences, countSyllables, countWords, fleschReadingEase } from "@/lib/content/text";
import { estimateContentSerp, estimateSerp } from "@/lib/cost/estimates";
import { DataForSeoClient } from "@/lib/dataforseo/client";
import { normalizeContentSerp } from "@/lib/dataforseo/normalize";
import { contentSerpTask } from "@/lib/dataforseo/tasks";
import { DEFAULT_MARKET } from "@/lib/markets";
import { buildMockSerp } from "@/lib/ranks/mock-serp";

describe("content text metrics", () => {
  it("collapses the keyword the operator typed", () => {
    expect(collapseKeyword("  Apple   Pie \n ")).toBe("Apple Pie");
  });

  it("counts words, sentences, and syllables by the brief rules", () => {
    expect(countWords("  Apple, pie!\nCrust.")).toEqual(["Apple", "pie", "Crust"]);
    expect(countSentences("One. Two! Three?")).toBe(3);
    expect(countSentences("No punctuation here")).toBe(1);
    expect(countSyllables("apples")).toBe(2);
    expect(countSyllables("bake")).toBe(1);
    expect(countSyllables("pie")).toBe(1);
    expect(countSyllables("gold")).toBe(1);
    expect(countSyllables("2026")).toBe(1);
    expect(fleschReadingEase("   ")).toBeNull();
  });

  it("scores the apple pie recipe visible text at 50 words and Flesch 87", () => {
    const visible = [
      "Apple Pie Recipe",
      "Pie crust",
      "Apple filling",
      "Warm apples bake in a flaky crust until the filling sets and the top turns gold. Bakers rest the dough so the crust stays tender and the slices hold. A pinch of spice keeps the fruit bright without turning the pie too sweet.",
    ].join("\n");
    expect(countWords(visible)).toHaveLength(50);
    expect(fleschReadingEase(visible)).toBe(87);
  });
});

describe("content SERP", () => {
  it("pins the apple pie top 10, four PAA questions, and a 0.002 mock cost", () => {
    expect(CACHE_TTL_MS["serp.content_top10"]).toBe(7 * DAY_MS);
    expect(endpointLabel("serp.content_top10")).toBe("Content SERP");
    expect(estimateContentSerp()).toBe(0.002);
    expect(estimateSerp(1)).toBe(0.0006);

    const task = contentSerpTask({ keyword: "  Apple   Pie ", market: DEFAULT_MARKET });
    expect(task).toEqual({ keyword: "apple pie", location_code: 2840, language_code: "en", device: "desktop", depth: 10 });
    const normalized = normalizeContentSerp(buildMockContentSerp(task));
    expect(normalized.costUsd).toBe(0.002);
    expect(normalized.rows.map((row) => row.rank)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(normalized.rows.map((row) => row.url)).toEqual([
      "https://content.example/apple-pie-recipe",
      "https://content.example/best-apple-pie",
      "https://content.example/apple-pie-filling",
      "https://content.example/dutch-apple-pie",
      "https://content.example/apple-pie-spice",
      "https://content.example/how-to-make-apple-pie",
      "https://content.example/apple-pie-crust",
      "https://content.example/easy-apple-pie",
      "https://content.example/apple-pie-bars",
      "https://content.example/apple-pie-vs-pecan-pie",
    ]);
    expect(normalized.rows[0]).toMatchObject({ title: "Apple Pie Recipe", description: "Apple Pie Recipe." });
    expect(normalized.meta.paa).toEqual([
      "How long do you bake apple pie?",
      "What apples are best for apple pie?",
      "How do you keep apple pie from getting soggy?",
      "Can you freeze apple pie?",
    ]);
    expect(normalized.meta.totalCount).toBe(10);
    expect(normalized.meta.itemsCount).toBe(10);
  });

  it("keeps ten content.example URLs for any other keyword and does not return the rank mock", () => {
    const task = contentSerpTask({ keyword: "Pecan Pie", market: DEFAULT_MARKET });
    const raw = buildMockContentSerp(task);
    const normalized = normalizeContentSerp(raw);
    expect(normalized.rows).toHaveLength(10);
    expect(normalized.rows.every((row) => row.url.startsWith("https://content.example/"))).toBe(true);
    expect(normalized.rows[0]?.title).toBe("Pecan Pie Recipe");
    expect(normalized.meta.paa?.[0]).toBe("How long do you bake pecan pie?");
    const rank = buildMockSerp(
      { keyword: "pecan pie", location_code: 2840, language_code: "en", device: "desktop", depth: 100 },
      { domains: [], weekStamp: "2026-W44" },
    );
    expect(raw).not.toEqual(rank);
  });

  it("sends depth 10 for the content SERP and still sends depth 100 for serpOrganic", async () => {
    const bodies: unknown[] = [];
    const fetchImpl = async (_url: string, init?: RequestInit) => {
      bodies.push(JSON.parse(String(init?.body)));
      return new Response(JSON.stringify({ status_code: 20000, cost: 0.002, tasks: [{ status_code: 20000, cost: 0.002, result: [{}] }] }), { status: 200 });
    };
    const client = new DataForSeoClient({ config: { mode: "live" }, login: "login", password: "password", fetchImpl });
    await client.serpContentTop10(contentSerpTask({ keyword: "Apple Pie", market: DEFAULT_MARKET }));
    await client.serpOrganic({ keyword: "apple pie", location_code: 2840, language_code: "en", device: "desktop", depth: 100 });
    const wrapped = normalizeContentSerp({
      status_code: 20000,
      cost: 0.002,
      tasks: [{
        status_code: 20000,
        result: [{
          items: [{
            type: "organic",
            rank_group: 1,
            domain: "google.com",
            url: "https://google.com/goto",
            breadcrumb: "https://bakemorepies.com › pies",
            title: "Bake More Pies",
          }],
        }],
      }],
    });
    expect(wrapped.rows[0]).toMatchObject({ rank: 1, url: "https://bakemorepies.com/" });
    expect(bodies[0]).toEqual([{ keyword: "apple pie", location_code: 2840, language_code: "en", device: "desktop", os: "windows", depth: 10, resolve_goto_urls: true }]);
    expect(bodies[1]).toEqual([{ keyword: "apple pie", location_code: 2840, language_code: "en", device: "desktop", os: "windows", depth: 100 }]);
  });

  it("does not call fetch in mock mode", async () => {
    const client = new DataForSeoClient({
      config: { mode: "mock", reason: "explicit" },
      fetchImpl: async () => {
        throw new Error("mock must not fetch");
      },
    });
    const raw = await client.serpContentTop10(contentSerpTask({ keyword: "apple pie", market: DEFAULT_MARKET }));
    expect(normalizeContentSerp(raw).rows).toHaveLength(10);
  });

  it("normalizes a missing organic list to zero rows and an empty PAA list", () => {
    const normalized = normalizeContentSerp({
      status_code: 20000,
      cost: 0.002,
      tasks: [{ status_code: 20000, cost: 0.002, result: [{ items: [{ type: "people_also_ask", items: [{ title: "  " }, { title: "Real question?" }] }] }] }],
    });
    expect(normalized.rows).toEqual([]);
    expect(normalized.meta.paa).toEqual(["Real question?"]);
    const questionField = normalizeContentSerp({
      status_code: 20000,
      cost: 0.002,
      tasks: [{ status_code: 20000, cost: 0.002, result: [{ items: [{ type: "people_also_ask", items: [{ question: "Is grass fed beef different?" }] }] }] }],
    });
    expect(questionField.meta.paa).toEqual(["Is grass fed beef different?"]);
    expect(normalized.meta.totalCount).toBe(0);
  });
});

const APPLE_URLS = [
  "https://content.example/apple-pie-recipe",
  "https://content.example/best-apple-pie",
  "https://content.example/apple-pie-filling",
  "https://content.example/dutch-apple-pie",
  "https://content.example/apple-pie-spice",
  "https://content.example/how-to-make-apple-pie",
  "https://content.example/apple-pie-crust",
  "https://content.example/easy-apple-pie",
  "https://content.example/apple-pie-bars",
  "https://content.example/apple-pie-vs-pecan-pie",
];

describe("rival HTML", () => {
  it("pins apple pie word counts and Flesch from the fixture pages", async () => {
    let fetched = false;
    const pages = await fetchRivalPages(APPLE_URLS, {
      mode: "mock",
      keyword: "apple pie",
      fetchImpl: async () => {
        fetched = true;
        throw new Error("mock must not fetch");
      },
    });
    expect(fetched).toBe(false);
    expect(pages.map((page) => page.fetchStatus)).toEqual(Array(10).fill("ok"));
    expect(pages.map((page) => countWords(page.visibleText).length)).toEqual([50, 42, 37, 39, 40, 40, 42, 38, 37, 43]);
    expect(pages.map((page) => fleschReadingEase(page.visibleText))).toEqual([87, 88, 91, 92, 88, 94, 96, 85, 94, 92]);
    expect(pages[0]?.h2).toEqual(["Pie crust", "Apple filling"]);
    expect(pages[0]?.h3).toEqual([]);
    expect(pages[0]?.title).toBe("Apple Pie Recipe");
    const missed = await fetchRivalPages(["https://content.example/other"], { mode: "mock" });
    expect(missed[0]).toEqual({ url: "https://content.example/other", fetchStatus: "failed", title: null, h2: [], h3: [], visibleText: "" });
  });

  it("does not import the audit crawler", () => {
    const source = readFileSync("src/lib/content/fetch-rivals.ts", "utf8");
    expect(source.includes("src/lib/audits")).toBe(false);
    expect(source.includes("AUDIT_USER_AGENT")).toBe(false);
    expect(source.includes("playwright")).toBe(false);
    expect(source.includes("AUDIT_MODE")).toBe(false);
  });

  it("rejects private hosts and a DNS answer in a private range", async () => {
    const fetchImpl = async () => {
      throw new Error("blocked URL must not fetch");
    };
    const lookupImpl = async () => [{ address: "127.0.0.1" }];
    const urls = ["http://127.0.0.1/pie", "http://10.1.2.3/pie", "http://pie.local/x", "ftp://content.example/apple-pie-recipe", "https://content.example/apple-pie-recipe"];
    const pages = await fetchRivalPages(urls, { mode: "live", fetchImpl, lookupImpl });
    expect(pages.every((page) => page.fetchStatus === "failed")).toBe(true);
  });

  it("parses a public HTML response, caps the body, and keeps at most four fetches in flight", async () => {
    const html = `<!DOCTYPE html><html><head><title>Public Title</title></head><body><script>secret()</script><h1>Public H1</h1><h2>First</h2><p>Visible sentence.</p><nav>Skip</nav><p>${"Z".repeat(600_000)}VISIBLE_TAIL</p></body></html>`;
    let active = 0;
    let maxActive = 0;
    const signals: AbortSignal[] = [];
    const fetchImpl = async (_url: string, init?: RequestInit) => {
      active += 1;
      maxActive = Math.max(maxActive, active);
      signals.push(init?.signal as AbortSignal);
      await new Promise((resolve) => setTimeout(resolve, 15));
      active -= 1;
      const headers = new Headers(init?.headers);
      expect(headers.get("user-agent")).toBe("BakeMorePies-ContentBrief/1.0");
      return new Response(html + "Z".repeat(500_000), { status: 200, headers: { "content-type": "text/html; charset=utf-8" } });
    };
    const pages = await fetchRivalPages(
      Array.from({ length: 6 }, (_unused, index) => `https://public.example/page-${index}`),
      { mode: "live", fetchImpl, lookupImpl: async () => [{ address: "93.184.216.34" }] },
    );
    expect(maxActive).toBeLessThanOrEqual(4);
    expect(pages).toHaveLength(6);
    expect(pages[0]).toMatchObject({ fetchStatus: "ok", title: "Public Title", h2: ["First"] });
    expect(pages[0]?.visibleText.startsWith("Public H1\nFirst\nVisible sentence.")).toBe(true);
    expect(pages[0]?.visibleText.includes("secret")).toBe(false);
    expect(pages[0]?.visibleText.includes("Skip")).toBe(false);
    expect(pages[0]?.visibleText.includes("VISIBLE_TAIL")).toBe(false);
    expect(signals.length).toBe(6);
    expect(new Set(signals).size).toBe(6);
  });

  it("stops after three redirects and does not follow a private Location", async () => {
    const fetchImpl = async (url: string, _init?: RequestInit) => {
      if (url === "https://public.example/start") {
        return new Response(null, { status: 302, headers: { location: "https://public.example/next" } });
      }
      if (url === "https://public.example/next") {
        return new Response("<html><head><title>Landed</title></head><body><h1>Landed</h1><p>Ok.</p></body></html>", {
          status: 200,
          headers: { "content-type": "text/html" },
        });
      }
      if (url === "https://public.example/loop") {
        return new Response(null, { status: 302, headers: { location: "https://public.example/loop" } });
      }
      return new Response("no", { status: 200, headers: { "content-type": "text/plain" } });
    };
    const lookupImpl = async () => [{ address: "93.184.216.34" }];
    const [ok, plain, loop, sneaky] = await fetchRivalPages(
      ["https://public.example/start", "https://public.example/file.txt", "https://public.example/loop", "https://public.example/bad"],
      {
        mode: "live",
        lookupImpl,
        fetchImpl: async (url: string, init?: RequestInit) => {
          if (url === "https://public.example/bad") {
            return new Response(null, { status: 302, headers: { location: "http://127.0.0.1/secret" } });
          }
          return fetchImpl(url, init);
        },
      },
    );
    expect(ok).toMatchObject({ fetchStatus: "ok", title: "Landed" });
    expect(plain?.fetchStatus).toBe("failed");
    expect(loop?.fetchStatus).toBe("failed");
    expect(sneaky?.fetchStatus).toBe("failed");
  });
});

describe("content skeleton", () => {
  it("pins the apple pie related terms, targets, and H2s", async () => {
    const fetched = await fetchRivalPages(APPLE_URLS, { mode: "mock", keyword: "apple pie" });
    const wordCounts = fetched.map((page) => countWords(page.visibleText).length).filter((count) => count >= 1);
    const fleschScores = fetched.map((page) => fleschReadingEase(page.visibleText)).filter((score): score is number => score !== null);
    const skeleton = buildSkeleton({
      keyword: "apple pie",
      paa: [...APPLE_PIE_PAA],
      pages: fetched.map((page) => ({ title: page.title, h2: page.h2, h3: page.h3 })),
      wordCounts,
      fleschScores,
    });
    expect(skeleton.relatedKeywords).toEqual(["pie crust", "apple filling", "baking time", "pie spice"]);
    expect(skeleton.wordCountTarget).toBe(300);
    expect(skeleton.fleschTarget).toBe(80);
    expect(skeleton.outline.map((item) => item.h2)).toEqual([
      "How long do you bake apple pie",
      "What apples are best for apple pie",
      "How do you keep apple pie from getting soggy",
      "Can you freeze apple pie",
      "Pie crust",
      "Apple filling",
    ]);
    expect(skeleton.outline.every((item) => item.h3s.length === 0)).toBe(true);
    expect(skeleton.entities).toEqual([]);
    expect(skeleton.faq).toEqual(APPLE_PIE_PAA.map((question) => ({ question, answerAngle: null })));
    expect(skeleton.paa).toEqual([...APPLE_PIE_PAA]);
    expect(skeleton.titleTip).toBe("Use the target keyword near the start. Aim for 50–60 characters.");
    expect(skeleton.metaTip).toBe("Use the target keyword once in the first 120 characters. Aim for 140–160 characters.");
    expect(schemaSuggestion(skeleton.faq)).toBe("FAQPage");
  });

  it("uses the defaults below three samples and fills four H2s when the SERP is empty", () => {
    expect(wordCountTarget([37, 50])).toBe(1200);
    expect(fleschTarget([87, 88])).toBe(60);
    const skeleton = buildSkeleton({
      keyword: "pecan pie",
      paa: [],
      pages: [],
      wordCounts: [],
      fleschScores: [],
    });
    expect(skeleton.relatedKeywords).toEqual([]);
    expect(skeleton.wordCountTarget).toBe(1200);
    expect(skeleton.fleschTarget).toBe(60);
    expect(skeleton.outline.map((item) => item.h2)).toEqual([
      "What pecan pie means",
      "How to use pecan pie",
      "Common mistakes",
      "pecan pie FAQ",
    ]);
    expect(skeleton.faq).toEqual([]);
    expect(schemaSuggestion(skeleton.faq)).toBe("none");
  });

  it("keeps a capitalized name that is not the keyword and drops the keyword sequence", () => {
    const skeleton = buildSkeleton({
      keyword: "apple pie",
      paa: [],
      pages: [
        { title: "Best Granny Smith Apples", h2: [], h3: [] },
        { title: "Try Granny Smith Apples", h2: [], h3: [] },
        { title: "Best Apple Pie", h2: [], h3: [] },
        { title: "Easy Apple Pie", h2: [], h3: [] },
      ],
      wordCounts: [100, 100, 100],
      fleschScores: [70, 70, 70],
    });
    expect(skeleton.entities).toEqual(["Granny Smith", "Granny Smith Apples", "Smith Apples"]);
  });
});

describe("content LLM overlay", () => {
  it("builds the apple pie mock overlay on the skeleton", async () => {
    const fetched = await fetchRivalPages(APPLE_URLS, { mode: "mock", keyword: "apple pie" });
    const skeleton = buildSkeleton({
      keyword: "apple pie",
      paa: [...APPLE_PIE_PAA],
      pages: fetched.map((page) => ({ title: page.title, h2: page.h2, h3: page.h3 })),
      wordCounts: fetched.map((page) => countWords(page.visibleText).length),
      fleschScores: fetched.map((page) => fleschReadingEase(page.visibleText)).filter((score): score is number => score !== null),
    });
    const input = {
      keyword: "apple pie",
      paa: skeleton.paa,
      rivals: fetched.map((page) => ({ url: page.url, title: page.title, h2: page.h2, h3: page.h3 })),
      skeleton,
    };
    let called = false;
    const raw = await completeContentBrief(input, { DATAFORSEO_MODE: "mock", CONTENT_LLM_API_KEY: "secret" }, async () => {
      called = true;
      throw new Error("mock must not call the LLM host");
    });
    expect(called).toBe(false);
    expect(raw).toEqual(mockOverlay(input));
    const applied = applyOverlay("apple pie", skeleton, raw);
    expect(applied.applied).toBe(true);
    expect(applied.validationFailed).toBe(false);
    expect(applied.llmError).toBeNull();
    expect(applied.relatedKeywords).toEqual(["pie crust", "apple filling", "baking time", "pie spice"]);
    expect(applied.outline[0]?.h3s).toEqual(["Oven temperature", "Doneness"]);
    expect(applied.entities).toEqual(["Granny Smith", "Honeycrisp"]);
    expect(applied.faq).toHaveLength(4);
    expect(applied.faq[0]?.answerAngle).toBe("Answer in two sentences using the rival pages.");
    expect(applied.titleTip).toBe("Start the title with apple pie. Keep it between 50 and 60 characters.");
    expect(applied.metaTip).toBe("Mention apple pie once in the first 120 characters. Keep the description between 140 and 160 characters.");
    expect(applied.schemaSuggestion).toBe("FAQPage");
  });

  it("keeps a rejected related list without marking the brief incomplete", () => {
    const skeleton = buildSkeleton({ keyword: "apple pie", paa: [...APPLE_PIE_PAA], pages: [], wordCounts: [100, 100, 100], fleschScores: [70, 70, 70] });
    const applied = applyOverlay("apple pie", skeleton, {
      ...mockOverlay({ keyword: "apple pie", paa: skeleton.paa, rivals: [], skeleton }),
      relatedKeywords: ["apple pie"],
    });
    expect(applied.relatedKeywords).toEqual(skeleton.relatedKeywords);
    expect(applied.validationFailed).toBe(false);
    expect(applied.llmError).toBeNull();
    expect(applied.outline[0]?.h3s).toEqual(["Oven temperature", "Doneness"]);
  });

  it("keeps the skeleton section that fails validation", () => {
    const skeleton = buildSkeleton({ keyword: "apple pie", paa: [...APPLE_PIE_PAA], pages: [], wordCounts: [100, 100, 100], fleschScores: [70, 70, 70] });
    const applied = applyOverlay("apple pie", skeleton, { ...mockOverlay({ keyword: "apple pie", paa: skeleton.paa, rivals: [], skeleton }), outline: [] });
    expect(applied.outline.map((item) => item.h2)).toEqual(skeleton.outline.map((item) => item.h2));
    expect(applied.validationFailed).toBe(true);
    expect(applied.llmError).toBe("LLM response failed validation.");
    expect(applied.titleTip).toBe("Start the title with apple pie. Keep it between 50 and 60 characters.");
  });

  it("keeps skeleton FAQ when the model returns an empty list", () => {
    const skeleton = buildSkeleton({ keyword: "grass fed beef", paa: ["Is grass fed beef different?"], pages: [], wordCounts: [100, 100, 100], fleschScores: [70, 70, 70] });
    const applied = applyOverlay("grass fed beef", skeleton, {
      ...mockOverlay({ keyword: "grass fed beef", paa: skeleton.paa, rivals: [], skeleton }),
      faq: [],
    });
    expect(applied.validationFailed).toBe(false);
    expect(applied.faq.map((item) => item.question)).toEqual(["Is grass fed beef different?"]);
    const blank = applyOverlay("grass fed beef", { ...skeleton, faq: [], paa: [] }, { faq: [] });
    expect(blank.faq[0]?.question).toBe("What should a reader know about grass fed beef?");
  });

  it("discards a non-object and reports an HTTP failure without the body", async () => {
    const skeleton = buildSkeleton({ keyword: "pecan pie", paa: [], pages: [], wordCounts: [], fleschScores: [] });
    const discarded = applyOverlay("pecan pie", skeleton, "nope");
    expect(discarded.applied).toBe(false);
    expect(discarded.llmError).toBe("LLM response was not a JSON object.");
    expect(discarded.titleTip).toBe(SKELETON_TITLE_TIP);
    expect(discarded.metaTip).toBe(SKELETON_META_TIP);
    const input = { keyword: "pecan pie", paa: [], rivals: [], skeleton };
    await expect(completeContentBrief(input, { DATAFORSEO_MODE: "live", CONTENT_LLM_API_KEY: "" })).rejects.toThrow("CONTENT_LLM_API_KEY is empty.");
    await expect(
      completeContentBrief(input, { DATAFORSEO_MODE: "live", CONTENT_LLM_API_KEY: "secret" }, async () => new Response("secret body", { status: 503 })),
    ).rejects.toThrow("LLM HTTP 503");
  });

  it("calls Claude on the Messages API when the provider is Anthropic", async () => {
    const skeleton = buildSkeleton({ keyword: "pecan pie", paa: [], pages: [], wordCounts: [], fleschScores: [] });
    const input = { keyword: "pecan pie", paa: [], rivals: [], skeleton };
    const overlay = mockOverlay(input);
    const seen = { url: "", body: "", headers: new Headers() };
    const raw = await completeContentBrief(
      input,
      { DATAFORSEO_MODE: "live", CONTENT_LLM_PROVIDER: "anthropic", CONTENT_LLM_API_KEY: "sk-ant-test" },
      async (url, init) => {
        seen.url = String(url);
        seen.body = String(init?.body ?? "");
        seen.headers = new Headers(init?.headers);
        return new Response(JSON.stringify({ content: [{ type: "text", text: "```json\n" + JSON.stringify(overlay) + "\n```" }] }), { status: 200 });
      },
    );
    expect(raw).toEqual(overlay);
    expect(seen.url).toBe("https://api.anthropic.com/v1/messages");
    expect(seen.headers.get("x-api-key")).toBe("sk-ant-test");
    expect(seen.headers.get("anthropic-version")).toBe("2023-06-01");
    expect(seen.headers.get("authorization")).toBeNull();
    const body = JSON.parse(seen.body) as { model: string; max_tokens: number; system: string; messages: Array<{ role: string }> };
    expect(body.model).toBe("claude-sonnet-5-5");
    expect(body.max_tokens).toBe(1200);
    expect(body.system).toContain("JSON");
    expect(body.messages[0]?.role).toBe("user");
    expect(seen.body).not.toContain("sk-ant-test");
  });

  it("does not send a billed content model call when the remaining window is shorter than the timeout", async () => {
    const skeleton = buildSkeleton({ keyword: "pecan pie", paa: [], pages: [], wordCounts: [], fleschScores: [] });
    const input = { keyword: "pecan pie", paa: [], rivals: [], skeleton };
    let called = false;
    await expect(
      completeContentBrief(
        input,
        { DATAFORSEO_MODE: "live", CONTENT_LLM_API_KEY: "sk-openai" },
        async () => {
          called = true;
          return new Response("{}", { status: 200 });
        },
        { deadlineAt: Date.now() },
      ),
    ).rejects.toThrow("was not called");
    expect(called).toBe(false);
  });

  it("passes a content deadline that fits the 150s model abort inside the page limit", async () => {
    const startedAt = Date.now();
    const deadlineAt = contentLlmDeadline(startedAt);
    expect(CONTENT_LLM_TIMEOUT_MS).toBe(150_000);
    expect(CONTENT_LLM_TIMEOUT_MS + CONTENT_LLM_SAVE_MARGIN_MS).toBeLessThanOrEqual(CONTENT_PAGE_BUDGET_MS);
    expect(deadlineAt - startedAt - CONTENT_LLM_TIMEOUT_MS).toBe(CONTENT_LLM_SAVE_MARGIN_MS);
    expect(CONTENT_PAGE_BUDGET_MS).toBe(180_000);
    expect(readFileSync("src/app/(workspace)/projects/[projectId]/content/page.tsx", "utf8")).toContain("export const maxDuration = 180");
    expect(readFileSync("src/app/api/content/brief-jobs/[jobId]/route.ts", "utf8")).toContain("export const maxDuration = 180");
    expect(readFileSync("src/app/api/content/brief-reply/route.ts", "utf8")).toContain("export const maxDuration = 180");
    expect(canStartPaidCall(startedAt, deadlineAt, CONTENT_LLM_TIMEOUT_MS)).toBe(true);
    expect(canStartPaidCall(startedAt, startedAt + 60_000, CONTENT_LLM_TIMEOUT_MS)).toBe(false);
    const skeleton = buildSkeleton({ keyword: "pecan pie", paa: [], pages: [], wordCounts: [], fleschScores: [] });
    const input = { keyword: "pecan pie", paa: [], rivals: [], skeleton };
    let called = false;
    await completeContentBrief(
      input,
      { DATAFORSEO_MODE: "live", CONTENT_LLM_API_KEY: "sk-openai" },
      async () => {
        called = true;
        return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(mockOverlay(input)) } }] }), { status: 200 });
      },
      { deadlineAt },
    );
    expect(called).toBe(true);
  });

  it("still calls the content model when earlier brief work used up the clock", async () => {
    const stores = createMemoryStores();
    const project = await stores.projects.create({
      name: "Riverbend",
      primaryDomain: "riverbend.example",
      competitorDomains: [],
      monthlyApiBudgetUsd: 40,
      seedKeywords: ["pies"],
      businessSummary: "Sells pies.",
      locationCode: 2840,
      languageCode: "en",
    });
    const client = new DataForSeoClient({
      config: { mode: "live" },
      login: "login",
      password: "secret",
      fetchImpl: async () => new Response(JSON.stringify(buildMockContentSerp(contentSerpTask({ keyword: "apple pie", market: DEFAULT_MARKET }))), { status: 200 }),
    });
    let called = false;
    const result = await generateContentBrief(
      {
        stores,
        client,
        budgetSource: "live",
        now: new Date("2026-01-01T00:00:00.000Z"),
        fetchRivals: async () => [],
        env: { DATAFORSEO_MODE: "live", CONTENT_LLM_API_KEY: "sk-test" },
        fetchImpl: async () => {
          called = true;
          const skeleton = buildSkeleton({ keyword: "apple pie", paa: [], pages: [], wordCounts: [], fleschScores: [] });
          return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(mockOverlay({ keyword: "apple pie", paa: [], rivals: [], skeleton })) } }] }), { status: 200 });
        },
      },
      { projectId: project.id, keyword: "apple pie", market: DEFAULT_MARKET, refresh: true },
    );
    expect(called).toBe(true);
    expect(result.error).toBeNull();
  });

  it("keeps OpenAI chat completions unless CONTENT_LLM_PROVIDER is anthropic", async () => {
    const skeleton = buildSkeleton({ keyword: "pecan pie", paa: [], pages: [], wordCounts: [], fleschScores: [] });
    const input = { keyword: "pecan pie", paa: [], rivals: [], skeleton };
    const openai = { url: "", body: "", authorization: "", signal: undefined as AbortSignal | undefined };
    await completeContentBrief(input, { DATAFORSEO_MODE: "live", CONTENT_LLM_API_KEY: "sk-openai" }, async (url, init) => {
      openai.url = String(url);
      openai.body = String(init?.body ?? "");
      openai.authorization = new Headers(init?.headers).get("authorization") ?? "";
      openai.signal = init?.signal ?? undefined;
      return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(mockOverlay(input)) } }] }), { status: 200 });
    });
    expect(openai.url).toBe("https://api.openai.com/v1/chat/completions");
    expect(openai.authorization).toBe("Bearer sk-openai");
    expect(JSON.parse(openai.body).model).toBe("gpt-4.1-mini");
    expect(openai.signal).toBeInstanceOf(AbortSignal);
    expect(openai.signal?.aborted).toBe(false);

    let called = false;
    await expect(
      completeContentBrief(input, { DATAFORSEO_MODE: "live", CONTENT_LLM_PROVIDER: "anthropic", CONTENT_LLM_API_KEY: "" }, async () => {
        called = true;
        return new Response("{}", { status: 200 });
      }),
    ).rejects.toThrow("CONTENT_LLM_API_KEY is empty.");
    expect(called).toBe(false);

    let modelUrl = "";
    await expect(
      completeContentBrief(
        input,
        { DATAFORSEO_MODE: "live", CONTENT_LLM_PROVIDER: "anthropic", CONTENT_LLM_MODEL: "claude-sonnet-4-5", CONTENT_LLM_API_KEY: "sk-ant-model" },
        async (url, init) => {
          modelUrl = String(url);
          expect(JSON.parse(String(init?.body)).model).toBe("claude-sonnet-4-5");
          expect(String(init?.body)).not.toContain("sk-ant-model");
          return new Response("not-json", { status: 502 });
        },
      ),
    ).rejects.toThrow("LLM HTTP 502");
    expect(modelUrl).toBe("https://api.anthropic.com/v1/messages");
  });
});

describe("content stores", () => {
  it("inserts a second brief instead of updating, hides another project's brief, and caps the stored draft", async () => {
    const stores = createMemoryStores();
    const project = await stores.projects.create({
      name: "Riverbend",
      primaryDomain: "riverbend.example",
      competitorDomains: [],
      monthlyApiBudgetUsd: 40,
    });
    const other = await stores.projects.create({
      name: "Other",
      primaryDomain: "other.example",
      competitorDomains: [],
      monthlyApiBudgetUsd: 40,
    });
    const draft = {
      projectId: project.id,
      keyword: "apple pie",
      locationCode: 2840,
      languageCode: "en",
      device: "desktop" as const,
      status: "complete" as const,
      incompleteReason: null,
      wordCountTarget: 300,
      fleschTarget: 80,
      relatedKeywords: ["pie crust"],
      outline: [{ h2: "Pie crust", h3s: ["Oven temperature"] }],
      paa: ["How long do you bake apple pie?"],
      entities: ["Granny Smith"],
      faq: [{ question: "How long do you bake apple pie?", answerAngle: "Answer in two sentences using the rival pages." }],
      schemaSuggestion: "FAQPage" as const,
      rivals: [{ url: "https://content.example/apple-pie-recipe", title: "Apple Pie Recipe", wordCount: 50, flesch: 87, fetchStatus: "ok" as const }],
      titleTip: "Start the title with apple pie. Keep it between 50 and 60 characters.",
      metaTip: "Mention apple pie once in the first 120 characters. Keep the description between 140 and 160 characters.",
      llmError: null,
    };
    const first = await stores.content.insertBrief({ ...draft, createdAt: new Date("2026-11-02T12:00:00.000Z") });
    const second = await stores.content.insertBrief({ ...draft, keyword: "pecan pie", createdAt: new Date("2026-11-02T13:00:00.000Z") });
    expect(first.id).not.toBe(second.id);
    expect((await stores.content.listBriefs(project.id, 20)).map((brief) => brief.keyword)).toEqual(["pecan pie", "apple pie"]);
    expect(await stores.content.getBrief(other.id, first.id)).toBeNull();
    const body = `${"n".repeat(19_998)} qq`;
    const score = await stores.content.insertScore({
      projectId: project.id,
      briefId: first.id,
      title: "qq title",
      metaDescription: "qq meta",
      body,
      overall: 10,
      seoScore: 20,
      readabilityScore: 30,
      stuffing: false,
      stuffingTerm: null,
      breakdown: {
        covered: ["qq"],
        missing: [],
        termCount: 1,
        draftWords: 2,
        draftFlesch: 100,
        fleschPoints: 0,
        lengthPoints: 26.666666666666657,
        titlePoints: 30,
        titleLength: 8,
        metaLength: 7,
        checks: {
          titlePresent: true,
          titleHasKeyword: false,
          titleLengthInRange: false,
          metaPresent: true,
          metaLengthInRange: false,
          metaHasKeyword: false,
        },
      },
      createdAt: new Date("2026-11-02T14:00:00.000Z"),
    });
    expect(score.draftChars).toBe(20_001);
    expect(score.draftTruncated).toBe(true);
    expect(score.draftText).toHaveLength(20_000);
    expect(score.draftText.includes("qq")).toBe(false);
    expect(await stores.content.listScores(other.id, first.id, 10)).toEqual([]);
    expect(await stores.projects.delete(project.id)).toBe(true);
    expect(await stores.content.listBriefs(project.id, 20)).toEqual([]);
    expect(await stores.content.listScores(project.id, first.id, 10)).toEqual([]);
  });
});

function mockContentClient() {
  return new DataForSeoClient({
    config: { mode: "mock", reason: "explicit" },
    fetchImpl: async () => {
      throw new Error("mock must not fetch");
    },
  });
}

describe("generate content brief", () => {
  it("saves a complete apple pie brief with targets 300 and 80", async () => {
    const stores = createMemoryStores();
    const project = await stores.projects.create({
      name: "Riverbend",
      primaryDomain: "riverbend.example",
      competitorDomains: [],
      monthlyApiBudgetUsd: 40,
    });
    const now = new Date("2026-11-02T15:00:00.000Z");
    const result = await generateContentBrief(
      { stores, client: mockContentClient(), budgetSource: "mock", now },
      { projectId: project.id, keyword: "  Apple   Pie ", market: DEFAULT_MARKET, refresh: false },
    );
    expect(result.error).toBeNull();
    expect(result.serpNote).toBeNull();
    const brief = await stores.content.getBrief(project.id, result.briefId ?? "");
    expect(brief).toMatchObject({
      keyword: "Apple Pie",
      status: "complete",
      incompleteReason: null,
      llmError: null,
      wordCountTarget: 300,
      fleschTarget: 80,
      relatedKeywords: ["pie crust", "apple filling", "baking time", "pie spice"],
      schemaSuggestion: "FAQPage",
    });
    expect(brief?.outline[0]?.h3s).toEqual(["Oven temperature", "Doneness"]);
    expect(brief?.outline).toHaveLength(6);
    expect(brief?.paa).toHaveLength(4);
    expect(brief?.rivals).toHaveLength(10);
    expect(brief?.rivals[0]).toMatchObject({ wordCount: 50, flesch: 87, fetchStatus: "ok" });
    const spend = await stores.spend.list(project.id, 10);
    expect(spend[0]).toMatchObject({ endpoint: "serp.content_top10", source: "mock", costUsd: 0.002, cacheHit: false });

    let vendorCalls = 0;
    const again = await generateContentBrief(
      {
        stores,
        client: new DataForSeoClient({
          config: { mode: "live" },
          login: "login",
          password: "password",
          fetchImpl: async () => {
            vendorCalls += 1;
            throw new Error("must not buy a second brief");
          },
        }),
        budgetSource: "live",
        now,
        fetchRivals: async () => {
          vendorCalls += 1;
          return [];
        },
        completeBrief: async () => {
          vendorCalls += 1;
          throw new Error("must not call the model again");
        },
      },
      { projectId: project.id, keyword: "apple pie", market: DEFAULT_MARKET, refresh: false },
    );
    expect(again.briefId).toBe(result.briefId);
    expect(again.serpNote).toBe(savedBriefOpenedNote(now));
    expect(again.serpNote).toBe("Opened the saved brief from 2026-11-02.");
    expect(vendorCalls).toBe(0);
    expect(await stores.spend.list(project.id, 10)).toHaveLength(1);
    const other = await stores.projects.create({ name: "Other", primaryDomain: "other.example", competitorDomains: [], monthlyApiBudgetUsd: 40 });
    const otherBrief = await generateContentBrief(
      { stores, client: mockContentClient(), budgetSource: "mock", now },
      { projectId: other.id, keyword: "apple pie", market: DEFAULT_MARKET, refresh: false },
    );
    expect(otherBrief.briefId).not.toBe(result.briefId);
    expect(await stores.content.getBrief(project.id, otherBrief.briefId ?? "")).toBeNull();

    const refreshed = await generateContentBrief(
      { stores, client: mockContentClient(), budgetSource: "mock", now },
      { projectId: project.id, keyword: "apple pie", market: DEFAULT_MARKET, refresh: true },
    );
    expect(refreshed.briefId).not.toBe(result.briefId);
    expect(refreshed.serpNote).not.toBe(savedBriefOpenedNote(now));
    const afterRefresh = await stores.spend.list(project.id, 10);
    const serpCharges = afterRefresh.filter((row) => row.endpoint === "serp.content_top10" && row.cacheHit === false && row.costUsd === 0.002);
    expect(serpCharges).toHaveLength(2);
  });

  it("does not reuse an incomplete brief and does not buy a fresh SERP again", async () => {
    const stores = createMemoryStores();
    const project = await stores.projects.create({ name: "Riverbend", primaryDomain: "riverbend.example", competitorDomains: [], monthlyApiBudgetUsd: 40 });
    const now = new Date("2026-11-02T15:00:00.000Z");
    const first = await generateContentBrief(
      {
        stores,
        client: mockContentClient(),
        budgetSource: "mock",
        now,
        fetchRivals: async (urls) => urls.map((url) => ({ url, fetchStatus: "failed" as const, title: null, h2: [], h3: [], visibleText: "" })),
      },
      { projectId: project.id, keyword: "apple pie", market: DEFAULT_MARKET, refresh: false },
    );
    const saved = await stores.content.getBrief(project.id, first.briefId ?? "");
    expect(saved?.status).toBe("incomplete");
    let vendorCalls = 0;
    let rivalCalls = 0;
    const again = await generateContentBrief(
      {
        stores,
        client: new DataForSeoClient({
          config: { mode: "live" },
          login: "login",
          password: "password",
          fetchImpl: async () => {
            vendorCalls += 1;
            throw new Error("SERP cache should still be fresh");
          },
        }),
        budgetSource: "live",
        now,
        fetchRivals: async (urls) => {
          rivalCalls += 1;
          return urls.map((url) => ({ url, fetchStatus: "failed" as const, title: null, h2: [], h3: [], visibleText: "" }));
        },
        completeBrief: async () => {
          throw new Error("overlay failed");
        },
      },
      { projectId: project.id, keyword: "apple pie", market: DEFAULT_MARKET, refresh: false },
    );
    expect(again.briefId).not.toBe(first.briefId);
    expect(again.serpNote).not.toBe(savedBriefOpenedNote(now));
    expect(vendorCalls).toBe(0);
    expect(rivalCalls).toBe(1);
    expect((await stores.spend.list(project.id, 10)).some((row) => row.endpoint === "serp.content_top10" && row.cacheHit && row.costUsd === 0)).toBe(true);
  });

  it("does not reuse a complete brief after the SERP cache window", async () => {
    const stores = createMemoryStores();
    const project = await stores.projects.create({ name: "Riverbend", primaryDomain: "riverbend.example", competitorDomains: [], monthlyApiBudgetUsd: 40 });
    const now = new Date("2026-11-02T15:00:00.000Z");
    const first = await generateContentBrief(
      { stores, client: mockContentClient(), budgetSource: "mock", now },
      { projectId: project.id, keyword: "apple pie", market: DEFAULT_MARKET, refresh: false },
    );
    let vendorCalls = 0;
    const expiredAt = new Date(now.getTime() + CACHE_TTL_MS["serp.content_top10"]);
    const again = await generateContentBrief(
      {
        stores,
        client: mockContentClient(),
        budgetSource: "mock",
        now: expiredAt,
        fetchRivals: async (urls) => {
          vendorCalls += 1;
          return fetchRivalPages(urls, { mode: "mock", keyword: "apple pie" });
        },
      },
      { projectId: project.id, keyword: "apple pie", market: DEFAULT_MARKET, refresh: false },
    );
    expect(again.briefId).not.toBe(first.briefId);
    expect(again.serpNote).not.toBe(savedBriefOpenedNote(now));
    expect(vendorCalls).toBe(1);
    expect((await stores.spend.list(project.id, 10)).filter((row) => row.endpoint === "serp.content_top10" && row.cacheHit === false)).toHaveLength(2);
  });

  it("keeps the skeleton when the completer throws and the ten fixtures succeed", async () => {
    const stores = createMemoryStores();
    const project = await stores.projects.create({ name: "Riverbend", primaryDomain: "riverbend.example", competitorDomains: [], monthlyApiBudgetUsd: 40 });
    const result = await generateContentBrief(
      {
        stores,
        client: mockContentClient(),
        budgetSource: "mock",
        now: new Date("2026-11-02T15:00:00.000Z"),
        completeBrief: async () => {
          throw new Error("overlay\nfailed");
        },
      },
      { projectId: project.id, keyword: "apple pie", market: DEFAULT_MARKET, refresh: false },
    );
    const brief = await stores.content.getBrief(project.id, result.briefId ?? "");
    expect(brief?.status).toBe("incomplete");
    expect(brief?.incompleteReason).toBe("llm_failed");
    expect(brief?.llmError).toBe("overlay failed");
    expect(brief?.titleTip).toBe("Use the target keyword near the start. Aim for 50–60 characters.");
    expect(brief?.relatedKeywords).toEqual(["pie crust", "apple filling", "baking time", "pie spice"]);
    expect(brief?.wordCountTarget).toBe(300);
    expect(brief?.outline[0]?.h3s).toEqual([]);
  });

  it("marks thin sources when every rival fetch fails", async () => {
    const stores = createMemoryStores();
    const project = await stores.projects.create({ name: "Riverbend", primaryDomain: "riverbend.example", competitorDomains: [], monthlyApiBudgetUsd: 40 });
    const ctx = {
      stores,
      client: mockContentClient(),
      budgetSource: "mock" as const,
      now: new Date("2026-11-02T15:00:00.000Z"),
      fetchRivals: async (urls: string[]) => urls.map((url) => ({ url, fetchStatus: "failed" as const, title: null, h2: [], h3: [], visibleText: "" })),
    };
    const thin = await generateContentBrief(ctx, { projectId: project.id, keyword: "apple pie", market: DEFAULT_MARKET, refresh: true });
    const thinBrief = await stores.content.getBrief(project.id, thin.briefId ?? "");
    expect(thinBrief).toMatchObject({ status: "incomplete", incompleteReason: "thin_sources", wordCountTarget: 1200, fleschTarget: 60 });
    const both = await generateContentBrief(
      { ...ctx, completeBrief: async () => { throw new Error("down"); } },
      { projectId: project.id, keyword: "apple pie", market: DEFAULT_MARKET, refresh: true },
    );
    const bothBrief = await stores.content.getBrief(project.id, both.briefId ?? "");
    expect(bothBrief?.incompleteReason).toBe("llm_failed_and_thin_sources");
  });

  it("inserts nothing when the SERP throws with an empty cache, and continues from cache when one exists", async () => {
    const stores = createMemoryStores();
    const project = await stores.projects.create({ name: "Riverbend", primaryDomain: "riverbend.example", competitorDomains: [], monthlyApiBudgetUsd: 40 });
    const throwing = new DataForSeoClient({
      config: { mode: "live" },
      login: "login",
      password: "password",
      fetchImpl: async () => {
        throw new Error("vendor down");
      },
    });
    const missed = await generateContentBrief(
      { stores, client: throwing, budgetSource: "live", now: new Date("2026-11-02T15:00:00.000Z") },
      { projectId: project.id, keyword: "apple pie", market: DEFAULT_MARKET, refresh: false },
    );
    expect(missed.briefId).toBeNull();
    expect(missed.error).toContain("vendor down");
    expect(await stores.content.listBriefs(project.id, 10)).toEqual([]);

    await generateContentBrief(
      { stores, client: mockContentClient(), budgetSource: "mock", now: new Date("2026-11-02T15:00:00.000Z") },
      { projectId: project.id, keyword: "apple pie", market: DEFAULT_MARKET, refresh: false },
    );
    const stale = await generateContentBrief(
      {
        stores,
        client: throwing,
        budgetSource: "live",
        now: new Date("2026-11-02T16:00:00.000Z"),
        fetchRivals: async (urls: string[]) => fetchRivalPages(urls, { mode: "mock", keyword: "apple pie" }),
        completeBrief: async (input) => mockOverlay(input),
      },
      { projectId: project.id, keyword: "apple pie", market: DEFAULT_MARKET, refresh: true },
    );
    expect(stale.error).toBeNull();
    expect(stale.serpNote).toBe(SERP_STALE_NOTE);
    expect(stale.briefId).toBeTruthy();
  });

  it("saves a thin brief and does not call the completer when the SERP has no organic rows", async () => {
    const stores = createMemoryStores();
    const project = await stores.projects.create({ name: "Riverbend", primaryDomain: "riverbend.example", competitorDomains: [], monthlyApiBudgetUsd: 40 });
    const emptySerp = {
      status_code: 20000,
      cost: 0.002,
      tasks: [{ status_code: 20000, cost: 0.002, result: [{ items: [{ type: "people_also_ask", items: [{ type: "people_also_ask_element", title: "How long do you bake apple pie?" }] }] }] }],
    };
    const client = new DataForSeoClient({
      config: { mode: "live" },
      login: "login",
      password: "password",
      fetchImpl: async () => new Response(JSON.stringify(emptySerp), { status: 200 }),
    });
    let called = false;
    const result = await generateContentBrief(
      {
        stores,
        client,
        budgetSource: "live",
        now: new Date("2026-11-02T15:00:00.000Z"),
        completeBrief: async () => {
          called = true;
          throw new Error("should not run");
        },
      },
      { projectId: project.id, keyword: "apple pie", market: DEFAULT_MARKET, refresh: false },
    );
    expect(called).toBe(false);
    const brief = await stores.content.getBrief(project.id, result.briefId ?? "");
    expect(brief).toMatchObject({ status: "incomplete", incompleteReason: "thin_sources", llmError: null, wordCountTarget: 1200, fleschTarget: 60, relatedKeywords: [], rivals: [] });
    expect(brief?.paa).toEqual(["How long do you bake apple pie?"]);
    expect(brief?.outline.length).toBeGreaterThanOrEqual(4);
  });

  it("refuses Prospects and a missing project without a brief row", async () => {
    const stores = createMemoryStores();
    const prospects = await stores.projects.insertSystemProject({
      systemKey: "prospects",
      name: "Prospects",
      primaryDomain: "prospects.example",
      competitorDomains: [],
      monthlyApiBudgetUsd: 20,
      crawlPageCap: 1,
      gscProperty: null,
    });
    const refused = await generateContentBrief(
      { stores, client: mockContentClient(), budgetSource: "mock", now: new Date("2026-11-02T15:00:00.000Z") },
      { projectId: prospects.id, keyword: "apple pie", market: DEFAULT_MARKET, refresh: false },
    );
    expect(refused).toEqual({ error: PROSPECTS_REFUSAL, briefId: null, serpNote: null, jobId: null });
    expect(await stores.content.listBriefs(prospects.id, 10)).toEqual([]);
    expect(await stores.spend.list(prospects.id, 10)).toEqual([]);
    const missing = await generateContentBrief(
      { stores, client: mockContentClient(), budgetSource: "mock", now: new Date("2026-11-02T15:00:00.000Z") },
      { projectId: randomUUID(), keyword: "apple pie", market: DEFAULT_MARKET, refresh: false },
    );
    expect(missing.error).toBe("Project not found.");
    expect(missing.briefId).toBeNull();
  });

  it("continues from cache when the project is over budget", async () => {
    const stores = createMemoryStores();
    const project = await stores.projects.create({ name: "Riverbend", primaryDomain: "riverbend.example", competitorDomains: [], monthlyApiBudgetUsd: 40 });
    const now = new Date("2026-11-02T15:00:00.000Z");
    await generateContentBrief(
      { stores, client: mockContentClient(), budgetSource: "mock", now },
      { projectId: project.id, keyword: "apple pie", market: DEFAULT_MARKET, refresh: false },
    );
    await stores.projects.update(project.id, { name: project.name, primaryDomain: project.primaryDomain, competitorDomains: [], monthlyApiBudgetUsd: 0 });
    const blocked = await generateContentBrief(
      { stores, client: mockContentClient(), budgetSource: "mock", now },
      { projectId: project.id, keyword: "apple pie", market: DEFAULT_MARKET, refresh: true },
    );
    expect(blocked.error).toBeNull();
    expect(blocked.serpNote).toBe(SERP_BUDGET_NOTE);
    expect(blocked.briefId).toBeTruthy();
  });
});

function appleBrief() {
  return {
    keyword: "apple pie",
    relatedKeywords: ["pie crust", "apple filling", "baking time", "pie spice"],
    wordCountTarget: 300,
    fleschTarget: 80,
  };
}

function coverageBody(): string {
  const base = "Bakers bake apple pie with a pie crust and apple filling while the baking time and pie spice stay in balance.";
  const filler = "Warm fruit and a tender crust make a calm dessert for a weeknight table.";
  return [base, ...Array.from({ length: 20 }, () => filler)].join(" ");
}

describe("draft score", () => {
  it("scores the coverage draft at 88 and the stuffing draft at 13", () => {
    const title = "Apple pie recipe for a flaky homemade crust";
    const meta = "Apple pie with a flaky pie crust, thick apple filling, careful baking time, and warm pie spice. Slice it after the juices set and serve it the same day.";
    expect(title).toHaveLength(43);
    expect(meta).toHaveLength(152);
    const coverage = scoreDraft(appleBrief(), { title, meta, body: coverageBody() });
    expect(coverage.breakdown.draftWords).toBe(301);
    expect(coverage.breakdown.draftFlesch).toBe(90);
    expect(coverage.breakdown.fleschPoints).toBe(50);
    expect(coverage.breakdown.lengthPoints).toBe(100);
    expect(coverage.breakdown.titlePoints).toBe(80);
    expect(coverage).toMatchObject({ overall: 88, seoScore: 100, readabilityScore: 71, stuffing: false, stuffingTerm: null });
    expect(coverage.breakdown.covered).toEqual(["apple pie", "pie crust", "apple filling", "baking time", "pie spice"]);
    expect(coverage.breakdown.missing).toEqual([]);

    const stuffing = scoreDraft(appleBrief(), { title: "", meta: "", body: Array.from({ length: 10 }, () => "apple pie").join(" ") });
    expect(stuffing.breakdown.draftWords).toBe(20);
    expect(stuffing.breakdown.draftFlesch).toBe(100);
    expect(stuffing).toMatchObject({ overall: 13, seoScore: 17, readabilityScore: 8, stuffing: true, stuffingTerm: "apple pie" });
    expect(stuffing.breakdown.covered).toEqual(["apple pie"]);
    expect(stuffing.breakdown.missing).toEqual(["pie crust", "apple filling", "baking time", "pie spice"]);
  });

  it("stores 20,000 characters and scores a term that the stored text does not contain", async () => {
    const stores = createMemoryStores();
    const project = await stores.projects.create({ name: "Riverbend", primaryDomain: "riverbend.example", competitorDomains: [], monthlyApiBudgetUsd: 40 });
    const brief = await stores.content.insertBrief({
      projectId: project.id,
      keyword: "qq",
      locationCode: 2840,
      languageCode: "en",
      device: "desktop",
      status: "incomplete",
      incompleteReason: "thin_sources",
      wordCountTarget: 1200,
      fleschTarget: 60,
      relatedKeywords: [],
      outline: [],
      paa: [],
      entities: [],
      faq: [],
      schemaSuggestion: "none",
      rivals: [],
      titleTip: "tip",
      metaTip: "meta",
      llmError: null,
      createdAt: new Date("2026-11-02T12:00:00.000Z"),
    });
    const body = `${"n".repeat(19_998)} qq`;
    expect(body).toHaveLength(20_001);
    const fetchImpl = globalThis.fetch;
    globalThis.fetch = async () => {
      throw new Error("score must not fetch");
    };
    process.env.DATAFORSEO_MODE = "live";
    try {
      const saved = await saveDraftScore(stores, { projectId: project.id, briefId: brief.id, title: "qq", meta: "", body, now: new Date("2026-11-02T12:01:00.000Z") });
      expect(saved.error).toBeNull();
      const score = (await stores.content.listScores(project.id, brief.id, 10))[0];
      expect(score?.draftChars).toBe(20_001);
      expect(score?.draftTruncated).toBe(true);
      expect(score?.draftText).toHaveLength(20_000);
      expect(score?.draftText.includes("qq")).toBe(false);
      expect(score?.breakdown.covered).toContain("qq");
      expect(await stores.spend.list(project.id, 20)).toEqual([]);
    } finally {
      globalThis.fetch = fetchImpl;
      process.env.DATAFORSEO_MODE = "mock";
    }
    const empty = await saveDraftScore(stores, { projectId: project.id, briefId: brief.id, title: "", meta: "", body: "   " });
    const huge = await saveDraftScore(stores, { projectId: project.id, briefId: brief.id, title: "", meta: "", body: "a".repeat(80_001) });
    expect(empty.error).toBe("Paste a draft.");
    expect(huge.error).toBe("Draft is too long.");
    expect(await stores.content.listScores(project.id, brief.id, 10)).toHaveLength(1);
    const other = await stores.projects.create({ name: "Other", primaryDomain: "other.example", competitorDomains: [], monthlyApiBudgetUsd: 40 });
    const foreign = await saveDraftScore(stores, { projectId: other.id, briefId: brief.id, title: "", meta: "", body: "qq" });
    expect(foreign).toEqual({ error: "Brief not found.", scoreId: null });
  });
});

describe("content page selection", () => {
  it("selects the requested brief when it belongs to the list", () => {
    const briefs = [{ id: "new" }, { id: "old" }];
    expect(selectBrief(briefs, "old")?.id).toBe("old");
    expect(selectBrief(briefs, "missing")?.id).toBe("new");
    expect(selectBrief([], "old")).toBeNull();
    expect(schemaLine("FAQPage")).toBe("Suggest FAQPage schema for the questions below.");
    expect(schemaLine("none")).toBe("No FAQ schema. Fewer than two questions.");
    expect(stuffingNote("apple pie")).toBe("Stuffing warning for apple pie.");
  });

  it("keeps DATAFORSEO_MODE=mock in the example env and names the LLM settings", () => {
    const example = readFileSync(".env.example", "utf8");
    expect(example).toMatch(/^DATAFORSEO_MODE=mock$/m);
    expect(example).toContain("CONTENT_LLM_BASE_URL");
    expect(example).toContain("CONTENT_LLM_MODEL");
    expect(example).toContain("CONTENT_LLM_API_KEY");
    expect(example).toMatch(/^CONTENT_LLM_PROVIDER=grokbot$/m);
    expect(example).toContain("CONTENT_LLM_PROVIDER=anthropic");
    expect(example).toContain("CONTENT_BOT_WEBHOOK_URL");
    expect(example).toContain("CONTENT_BOT_WEBHOOK_KEY");
    expect(example).toContain("CONTENT_BOT_REPLY_SECRET");
    expect(example).toContain("claude-sonnet-5-5");
    expect(example).not.toContain("ANTHROPIC_API_KEY");
    expect(example).not.toContain("NEXT_PUBLIC_CONTENT_LLM");
    const readme = readFileSync("README.md", "utf8");
    expect(readme).toContain("CONTENT_LLM_API_KEY");
    expect(readme).toContain("CONTENT_LLM_PROVIDER");
    expect(readme).toContain("anthropic");
    expect(readme).not.toContain("ANTHROPIC_API_KEY");
  });
});
