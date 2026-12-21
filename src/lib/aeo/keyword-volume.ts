import { finite, isRecord, readVendorTask, text } from "@/lib/aeo/vendor";

export type KeywordVolumePoint = { year: number; month: number; volume: number | null };

export type KeywordVolumeRow = {
  keyword: string;
  state: "known" | "unknown";
  aiSearchVolume: number | null;
  monthly: KeywordVolumePoint[];
  reason: string | null;
};

export type KeywordVolumeNormalization = {
  costUsd: number | null;
  rows: KeywordVolumeRow[];
};

function monthlyOf(value: unknown): KeywordVolumePoint[] {
  if (!Array.isArray(value)) return [];
  const points: KeywordVolumePoint[] = [];
  for (const entry of value) {
    if (!isRecord(entry)) continue;
    const year = finite(entry.year);
    const month = finite(entry.month);
    if (year === null || month === null) continue;
    points.push({ year, month, volume: finite(entry.ai_search_volume) ?? finite(entry.search_volume) });
  }
  return points;
}

export function normalizeAiKeywordVolume(raw: unknown, requested: readonly string[]): KeywordVolumeNormalization {
  const { costUsd, result } = readVendorTask(raw);
  const items = Array.isArray(result.items) ? result.items.filter(isRecord) : [];
  const byKeyword = new Map<string, Record<string, unknown>>();
  for (const item of items) {
    const keyword = text(item.keyword);
    if (keyword) byKeyword.set(keyword.toLowerCase(), item);
  }
  const rows = requested.map((keyword) => {
    const item = byKeyword.get(keyword.toLowerCase());
    if (!item) {
      return {
        keyword,
        state: "unknown" as const,
        aiSearchVolume: null,
        monthly: [],
        reason: "The response did not include this keyword.",
      };
    }
    const volume = finite(item.ai_search_volume);
    if (volume === null) {
      return {
        keyword,
        state: "unknown" as const,
        aiSearchVolume: null,
        monthly: monthlyOf(item.ai_monthly_searches),
        reason: "The response omitted ai_search_volume for this keyword.",
      };
    }
    return {
      keyword,
      state: "known" as const,
      aiSearchVolume: volume,
      monthly: monthlyOf(item.ai_monthly_searches),
      reason: null,
    };
  });
  return { costUsd, rows };
}

export function keywordVolumeFixture(keywords: readonly string[]): unknown {
  return {
    status_code: 20000,
    status_message: "Ok.",
    cost: 0,
    tasks: [
      {
        status_code: 20000,
        cost: 0,
        result: [
          {
            items: keywords.map((keyword, index) => ({
              keyword,
              ai_search_volume: 120 + index,
              ai_monthly_searches: [{ year: 2026, month: 10, ai_search_volume: 100 + index }],
            })),
          },
        ],
      },
    ],
  };
}
