import { describe, expect, it, vi } from "vitest";
import { answerSentiment, citedDomains, localPromptIdeas, mentionTrends, promptGaps, shareOfVoice, sourceOpportunities } from "@/lib/aeo/insights";
import { collectPromptResearch, normalizePromptResearch, planPromptResearch, promptResearchEstimate } from "@/lib/aeo/prompt-research";
import { createDataForSeoClient, type FetchLike } from "@/lib/dataforseo/client";
import type { MentionSnapshotLike } from "@/lib/aeo/types";

const snapshot = (origin: MentionSnapshotLike["origin"], count: number): MentionSnapshotLike => ({
  engine: "chatgpt",
  origin,
  mentionCount: count,
  competitors: [{ domain: "other.example", mentionCount: count }],
});

describe("stored AEO reports", () => {
  it("does not turn an unchecked snapshot or a zero total into share of voice", () => {
    expect(shareOfVoice("riverbend.example", snapshot("unchecked", 0)).state).toBe("unknown");
    expect(shareOfVoice("riverbend.example", snapshot("derived", 0)).state).toBe("unknown");
    const known = shareOfVoice("riverbend.example", snapshot("vendor", 3));
    expect(known.state).toBe("known");
    if (known.state === "known") expect(known.value[0]?.sharePct).toBe(50);
  });

  it("leaves a failed check out of the trend and does not score an errored prompt as a gap", () => {
    const trends = mentionTrends([
      { checkedAt: "2026-10-01", status: "failed", snapshots: [] },
      { checkedAt: "2026-11-01", status: "completed", snapshots: [snapshot("vendor", 4)] },
    ]);
    expect(trends.state).toBe("partial");
    if (trends.state !== "unknown") {
      expect(trends.value[0]).toMatchObject({ state: "unknown", mentionCount: null });
      expect(trends.value[1]).toMatchObject({ state: "known", mentionCount: 4 });
    }
    expect(mentionTrends([]).state).toBe("unknown");
    const gaps = promptGaps([
      { prompt: "how to choose soil", engine: "chatgpt", origin: "error", mentioned: false, citedUrl: null, rankInAnswer: null, competitorsNamed: ["other.example"], excerpt: "failed" },
    ]);
    expect(gaps.state).toBe("unknown");
  });

  it("keeps sentiment unknown when the answer is short or has no lexicon hit", () => {
    expect(answerSentiment({ origin: "error", excerpt: "a reliable trusted brand" }).state).toBe("unknown");
    expect(answerSentiment({ origin: "live", excerpt: "short" }).state).toBe("unknown");
    expect(answerSentiment({ origin: "live", excerpt: "This stored answer describes the garden beds in the valley." }).state).toBe("unknown");
    expect(answerSentiment({ origin: "live", excerpt: "This is a trusted and reliable source for the work." }).state).toBe("positive");
  });

  it("does not invent cited domains or prompt ideas from an empty measurement", () => {
    expect(citedDomains([], "riverbend.example").state).toBe("unknown");
    expect(sourceOpportunities([], "riverbend.example", []).state).toBe("unknown");
    const cited = citedDomains(
      [{ prompt: "q", engine: "chatgpt", origin: "live", mentioned: true, citedUrl: "https://news.example/a", rankInAnswer: 1, competitorsNamed: [], excerpt: "A trusted note about soil testing today." }],
      "riverbend.example",
    );
    expect(cited.state).toBe("known");
    expect(localPromptIdeas([]).state).toBe("unknown");
    expect(localPromptIdeas(["soil test"]).state).toBe("known");
  });

  it("prices prompt research at $0.10 plus $0.001 per row and does not call when the flag is off", async () => {
    expect(promptResearchEstimate(1)).toBe(0.11);
    expect(planPromptResearch({ enabled: false, seeds: ["soil test"] }).status).toBe("off");
    const search = vi.fn();
    const off = await collectPromptResearch({
      enabled: false,
      seeds: ["soil test"],
      locationCode: 2840,
      languageCode: "en",
      monthSpendUsd: 0,
      monthlyBudgetUsd: null,
      live: true,
      search,
    });
    expect(search).not.toHaveBeenCalled();
    expect(off.costUsd).toBeNull();
    expect(off.costState).toBe("none");

    const missing = normalizePromptResearch({
      status_code: 20000,
      tasks: [{ status_code: 20000, result: [{ items: [{ question: "what is a soil test", sources: [] }] }] }],
    });
    expect(missing.costUsd).toBeNull();
    expect(missing.rows[0]?.aiSearchVolume).toBeNull();
  });

  it("sends search_mentions for Google only when the flag is on", async () => {
    const fetchImpl = vi.fn<FetchLike>(async () =>
      new Response(
        JSON.stringify({
          status_code: 20000,
          cost: 0.11,
          tasks: [{ status_code: 20000, cost: 0.11, result: [{ items: [{ platform: "google", question: "what is a soil test", ai_search_volume: 12, sources: [] }] }] }],
        }),
        { status: 200 },
      ),
    );
    const client = createDataForSeoClient({ DATAFORSEO_MODE: "live", DATAFORSEO_LOGIN: "login", DATAFORSEO_PASSWORD: "secret" }, fetchImpl);
    const result = await collectPromptResearch({
      enabled: true,
      seeds: ["soil test"],
      locationCode: 2840,
      languageCode: "en",
      monthSpendUsd: 0,
      monthlyBudgetUsd: null,
      live: true,
      search: (body) => client.searchMentions(body),
    });
    expect(String(fetchImpl.mock.calls[0]?.[0])).toContain("/llm_mentions/search_mentions/live");
    const body = JSON.parse(String(fetchImpl.mock.calls[0]?.[1]?.body)) as Array<{ platform: string; limit: number }>;
    expect(body[0]).toMatchObject({ platform: "google", limit: 10 });
    expect(result).toMatchObject({ status: "ok", costUsd: 0.11, costState: "known" });
    expect(result.rows[0]?.aiSearchVolume).toBe(12);
  });

  it("skips a seed already saved this month and records the call it does buy", async () => {
    const search = vi.fn(async () => ({
      status_code: 20000,
      cost: 0.11,
      tasks: [{ status_code: 20000, cost: 0.11, result: [{ items: [{ platform: "google", question: "what is a soil test", ai_search_volume: 12, sources: [] }] }] }],
    }));
    const saves: string[] = [];
    const result = await collectPromptResearch({
      enabled: true,
      seeds: ["soil test", "already saved"],
      locationCode: 2840,
      languageCode: "en",
      monthSpendUsd: 0,
      monthlyBudgetUsd: null,
      live: true,
      search,
      purchase: {
        now: () => 0,
        deadlineAt: 200_000,
        saved: (seed) => seed === "already saved",
        claim: async () => "claimed",
        save: async (seed) => {
          saves.push(seed);
        },
      },
    });
    expect(search).toHaveBeenCalledOnce();
    expect(saves).toEqual(["soil test"]);
    expect(result.ledgerSettled).toBe(true);
    expect(result.chargeUsd).toBeNull();
  });

  it("returns the saved questions on a second click and does not write an unknown row for a fresh claim", async () => {
    const question = { question: "what is a soil test", platform: "google", aiSearchVolume: 12, sources: [] as string[] };
    const stored = new Map<string, typeof question[]>([["soil test", [question]]]);
    const search = vi.fn(async () => {
      throw new Error("saved research was bought again");
    });
    const held = vi.fn(async () => undefined);
    const again = await collectPromptResearch({
      enabled: true,
      seeds: ["soil test"],
      locationCode: 2840,
      languageCode: "en",
      monthSpendUsd: 0,
      monthlyBudgetUsd: null,
      live: true,
      search,
      purchase: {
        now: () => 0,
        deadlineAt: 200_000,
        saved: (seed) => stored.has(seed),
        recall: (seed) => stored.get(seed) ?? null,
        claim: async () => "blocked",
        save: async () => undefined,
        held,
      },
    });
    expect(search).not.toHaveBeenCalled();
    expect(held).not.toHaveBeenCalled();
    expect(again.rows).toEqual([question]);
    expect(again.status).toBe("ok");

    const freshHeld = vi.fn(async () => undefined);
    const blocked = await collectPromptResearch({
      enabled: true,
      seeds: ["new seed"],
      locationCode: 2840,
      languageCode: "en",
      monthSpendUsd: 0,
      monthlyBudgetUsd: null,
      live: true,
      search: vi.fn(async () => {
        throw new Error("a blocked claim was bought");
      }),
      purchase: {
        now: () => 0,
        deadlineAt: 200_000,
        saved: () => false,
        claim: async () => "blocked",
        save: async () => undefined,
        held: freshHeld,
      },
    });
    expect(freshHeld).not.toHaveBeenCalled();
    expect(blocked.calls).toBe(0);
  });
});
