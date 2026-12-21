import { readFileSync } from "node:fs";
import path from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: () => undefined, refresh: () => undefined }),
}));

import { ContentBriefWorkspace } from "@/components/content-brief";
import { FETCH_FAILED_WORD_LABEL, displaySerpUrl, presentSavedRival, rivalWordLabel } from "@/lib/content/display";
import { savedBriefOpenedNote } from "@/lib/content/saved-note";
import { chooseDisplayedBrief } from "@/lib/content/view";
import { organicDestination } from "@/lib/serp/destination";
import type { ContentRivalCard } from "@/lib/content/types";

const TOKEN = "2ahUKEwSECRET";
const SIGNATURE = "AOvVawTOKEN";
const RAW = `https://www.google.com/url?sa=t&url=${encodeURIComponent("https://example.com/pie?id=1")}&ved=${TOKEN}&usg=${SIGNATURE}`;

function rival(patch: Partial<ContentRivalCard> = {}): ContentRivalCard {
  return {
    url: "https://example.com/pie",
    title: "Pie",
    wordCount: 50,
    flesch: 60,
    fetchStatus: "ok",
    ...patch,
  };
}

describe("saved SERP display", () => {
  it("resolves a Google redirect to the destination and keeps the signed tokens out of the result", () => {
    const shown = displaySerpUrl(RAW);
    expect(shown).toBe("https://example.com/pie?id=1");
    expect(shown).not.toContain(TOKEN);
    expect(shown).not.toContain(SIGNATURE);
    expect(shown).not.toContain("ved=");
    expect(shown).not.toContain("usg=");
    expect(organicDestination(`https://www.google.com/goto?url=${encodeURIComponent("https://riverbend.example/a")}&ved=${TOKEN}`)).toBe(
      "https://riverbend.example/a",
    );
    expect(displaySerpUrl(`https://www.google.com/aclk?adurl=${encodeURIComponent("https://ads.example/offer")}&usg=${SIGNATURE}`)).toBe(
      "https://ads.example/offer",
    );
    expect(displaySerpUrl(`https://www.google.co.uk/url?q=${encodeURIComponent("https://example.co.uk/pie")}&ved=${TOKEN}`)).toBe(
      "https://example.co.uk/pie",
    );
    expect(organicDestination(`https://google.de/goto?url=${encodeURIComponent("https://example.de/a")}&usg=${SIGNATURE}`)).toBe(
      "https://example.de/a",
    );
    expect(displaySerpUrl(`https://www.google.com.au/url?url=${encodeURIComponent("https://example.com.au/a")}&sig=${TOKEN}`)).toBe(
      "https://example.com.au/a",
    );
    expect(
      organicDestination(
        `https://www.google.co.uk/url?url=${encodeURIComponent(`https://example.com/pie?ved=keep`)}&ved=${TOKEN}&usg=${SIGNATURE}`,
      ),
    ).toBe("https://example.com/pie?ved=keep");
  });

  it("does not log or return the signed query when the destination cannot be read", () => {
    const raw = `https://www.google.com/url?ved=${TOKEN}&usg=${SIGNATURE}`;
    const logs: unknown[] = [];
    const methods = ["log", "info", "warn", "error", "debug"] as const;
    const originals = methods.map((method) => console[method]);
    for (const method of methods) {
      vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
        logs.push(args);
      });
    }
    let shown = "";
    try {
      shown = displaySerpUrl(raw);
    } finally {
      for (const [index, method] of methods.entries()) {
        console[method] = originals[index]!;
      }
    }
    expect(shown).toBe("https://www.google.com/url");
    expect(shown).not.toContain(TOKEN);
    expect(shown).not.toContain(SIGNATURE);
    expect(JSON.stringify(logs)).not.toContain(TOKEN);
    expect(JSON.stringify(logs)).not.toContain(SIGNATURE);
  });

  it("leaves an ordinary ranking URL unchanged", () => {
    const ranked = `https://example.com/pie?id=1&ved=${TOKEN}&usg=${SIGNATURE}`;
    expect(displaySerpUrl("https://example.com/pie?id=1")).toBe("https://example.com/pie?id=1");
    expect(organicDestination(ranked)).toBe(ranked);
    expect(displaySerpUrl(ranked)).toBe(ranked);
    const search = `https://www.google.de/search?q=pies&ved=${TOKEN}&usg=${SIGNATURE}`;
    expect(organicDestination(search)).toBe(search);
  });

  it("shows a failed fetch as unknown instead of a zero word count", () => {
    expect(rivalWordLabel(rival({ fetchStatus: "failed", wordCount: 0 }))).toBe(FETCH_FAILED_WORD_LABEL);
    expect(rivalWordLabel(rival({ fetchStatus: "failed", wordCount: null }))).toBe(FETCH_FAILED_WORD_LABEL);
    expect(rivalWordLabel(rival({ fetchStatus: "ok", wordCount: 0 }))).toBe("0 words (fetched)");
    expect(presentSavedRival(rival({ fetchStatus: "ok", wordCount: 0 })).wordCount).toBe(0);
    expect(presentSavedRival(rival({ fetchStatus: "ok", wordCount: 0 })).fetchStatus).toBe("ok");
    expect(rivalWordLabel(rival({ wordCount: 50 }))).toBe("50 words");
    expect(FETCH_FAILED_WORD_LABEL).toBe("unknown/fetch-failed");
  });

  it("does not rewrite the stored rival or regenerate the brief", () => {
    const stored = rival({ url: RAW, fetchStatus: "failed", wordCount: 0, flesch: 12 });
    const before = structuredClone(stored);
    const shown = presentSavedRival(stored);
    expect(stored).toEqual(before);
    expect(shown.url).toBe("https://example.com/pie?id=1");
    expect(shown.wordCount).toBeNull();
    expect(shown.fetchStatus).toBe("failed");
    expect(presentSavedRival(shown)).toEqual(shown);
    const source = readFileSync(path.resolve(__dirname, "../src/lib/content/display.ts"), "utf8");
    expect(source).not.toContain("generateContentBrief");
    expect(source).not.toContain("fetchRivalPages");
    expect(source).not.toContain("completeContentBrief");
  });

  it("renders the destination and the unknown word count without the redirect token", () => {
    const html = renderToStaticMarkup(
      createElement(ContentBriefWorkspace, {
        projectId: "00000000-0000-4000-8000-000000000001",
        marketKey: "2840:en",
        briefs: [
          {
            id: "00000000-0000-4000-8000-000000000002",
            keyword: "apple pie",
            locationCode: 2840,
            languageCode: "en",
            status: "complete",
            createdAt: "2026-11-01T00:00:00.000Z",
          },
        ],
        selected: {
          id: "00000000-0000-4000-8000-000000000002",
          keyword: "apple pie",
          locationCode: 2840,
          languageCode: "en",
          status: "complete",
          createdAt: "2026-11-01T00:00:00.000Z",
          wordCountTarget: 1200,
          fleschTarget: 60,
          relatedKeywords: [],
          outline: [],
          paa: [],
          entities: [],
          faq: [],
          schemaSuggestion: "none",
          rivals: [presentSavedRival(rival({ url: RAW, title: "Apple pie", fetchStatus: "failed", wordCount: 0 }))],
          titleTip: "Title",
          metaTip: "Meta",
        },
        scores: [],
        seedKeywords: ["apple pie"],
        businessSummary: "Bakery selling fresh pies.",
        openedNote: savedBriefOpenedNote(new Date("2026-11-01T00:00:00.000Z")),
      }),
    );
    expect(html.split("Opened the saved brief from 2026-11-01.").length - 1).toBe(1);
    expect(html).toContain("Refresh brief (may cost)");
    expect(html).toContain('name="refresh"');
    expect(html).toContain("https://example.com/pie?id=1");
    expect(html).toContain("unknown/fetch-failed");
    expect(html).not.toContain(TOKEN);
    expect(html).not.toContain(SIGNATURE);
    expect(html).not.toContain("0 words");
  });

  it("opens a saved brief that is older than the recent list and refuses another project", () => {
    const niche = { seedKeywords: ["pie"], businessSummary: "A bakery that sells pies." };
    const recent = { id: "recent", keyword: "pecan pie" };
    const older = { id: "older", keyword: "apple pie" };
    const opened = chooseDisplayedBrief([recent], older.id, older, niche);
    expect(opened.brief).toEqual(older);
    expect(opened.list.map((brief) => brief.id)).toEqual(["older", "recent"]);
    expect(opened.missing).toBe(false);
    const foreign = chooseDisplayedBrief([recent], "other-project", null, niche);
    expect(foreign.brief).toBeNull();
    expect(foreign.missing).toBe(true);
    expect(foreign.list).toEqual([recent]);
    const html = renderToStaticMarkup(
      createElement(ContentBriefWorkspace, {
        projectId: "00000000-0000-4000-8000-000000000001",
        marketKey: "2840:en",
        briefs: [{ id: recent.id, keyword: recent.keyword, locationCode: 2840, languageCode: "en", status: "complete", createdAt: "2026-11-01T00:00:00.000Z" }],
        selected: null,
        scores: [],
        missingBrief: true,
      }),
    );
    expect(html).toContain("That saved brief is not on this project.");
    expect(html).not.toContain("None is opened as the current brief.");
  });
});
