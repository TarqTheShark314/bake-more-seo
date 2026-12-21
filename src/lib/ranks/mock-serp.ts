import type { RankDevice, SerpFeatures, SerpOrganicTask } from "@/lib/ranks/types";

type Json = Record<string, unknown>;

/** FNV-1a 32-bit. Pinned vectors live in the M1 spec. */
export function hash32(input: string): number {
  let hash = 2166136261;
  for (const char of input) {
    hash ^= char.charCodeAt(0);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

/** Monday UTC of the check, `YYYY-MM-DD`. */
export function weekStamp(date: Date): string {
  const utc = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const day = utc.getUTCDay();
  const diff = day === 0 ? 6 : day - 1;
  utc.setUTCDate(utc.getUTCDate() - diff);
  return utc.toISOString().slice(0, 10);
}

export function mockOrganicRank(input: { domain: string; keyword: string; device: RankDevice; weekStamp: string }): number | null {
  const slot = hash32(`${input.domain}|${input.keyword}|${input.device}|${input.weekStamp}`) % 120;
  return slot >= 100 ? null : slot + 1;
}

export function mockSerpFeatures(input: { keyword: string; device: RankDevice; weekStamp: string }): Omit<SerpFeatures, "aioCitedUrl"> {
  const hash = hash32(`${input.keyword}|${input.device}|${input.weekStamp}`);
  return {
    aio: hash % 5 === 0,
    snippet: hash % 4 === 0,
    localPack: hash % 6 === 0,
    paa: hash % 3 === 0,
  };
}

export function keywordSlug(keyword: string): string {
  return keyword
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

export function buildMockSerp(task: SerpOrganicTask, ctx: { domains: string[]; weekStamp: string }): unknown {
  const features = mockSerpFeatures({ keyword: task.keyword, device: task.device, weekStamp: ctx.weekStamp });
  const slug = keywordSlug(task.keyword);
  const organic = ctx.domains.flatMap((domain) => {
    const rank = mockOrganicRank({ domain, keyword: task.keyword, device: task.device, weekStamp: ctx.weekStamp });
    if (rank === null) return [];
    return [
      {
        type: "organic",
        rank_group: rank,
        domain,
        url: `https://${domain}/${slug}`,
      },
    ];
  });
  const primary = ctx.domains[0];
  const primaryRank = primary
    ? mockOrganicRank({ domain: primary, keyword: task.keyword, device: task.device, weekStamp: ctx.weekStamp })
    : null;
  const cited =
    features.aio && primary
      ? primaryRank !== null && primaryRank <= 10
        ? `https://${primary}/${slug}`
        : `https://example.com/ai-overview/${slug}`
      : null;
  const items: Json[] = [];
  if (features.aio) items.push({ type: "ai_overview", references: cited ? [{ url: cited }] : [] });
  if (features.snippet) items.push({ type: "featured_snippet" });
  if (features.localPack) items.push({ type: "local_pack" });
  if (features.paa) items.push({ type: "people_also_ask" });
  items.push(...organic);
  return envelope(task, {
    keyword: task.keyword,
    type: "organic",
    se_domain: "google.com",
    location_code: task.location_code,
    language_code: task.language_code,
    items_count: items.length,
    items,
  });
}

function envelope(task: SerpOrganicTask, result: Json) {
  return {
    version: "mock",
    status_code: 20000,
    status_message: "Ok.",
    time: "0.01 sec.",
    cost: 0,
    tasks_count: 1,
    tasks_error: 0,
    tasks: [
      {
        id: "mock-serp",
        status_code: 20000,
        status_message: "Ok.",
        time: "0.01 sec.",
        cost: 0,
        result_count: 1,
        data: task,
        result: [result],
      },
    ],
  };
}
