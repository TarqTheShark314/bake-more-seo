import { platformCounts, type PlatformCount } from "@/lib/aeo/platforms";
import { isRecord, readVendorTask } from "@/lib/aeo/vendor";

export type VisibilityOverview = {
  domain: string;
  costUsd: number | null;
  platforms: PlatformCount[];
  /** True when every requested platform was missing. Not a zero-mention result. */
  measured: boolean;
};

const WANTED = ["chat_gpt", "google"] as const;

function platformArray(result: Record<string, unknown>): unknown {
  const aggregated = isRecord(result.aggregated_metrics) ? result.aggregated_metrics.platform : null;
  if (Array.isArray(aggregated)) return aggregated;
  if (Array.isArray(result.items)) {
    const primary = result.items.find((item) => isRecord(item) && (item.key === "primary" || item.key === undefined));
    if (isRecord(primary) && Array.isArray(primary.platform)) return primary.platform;
    const first = result.items.find((item) => isRecord(item) && Array.isArray(item.platform));
    if (isRecord(first) && Array.isArray(first.platform)) return first.platform;
  }
  if (isRecord(result.total) && Array.isArray(result.total.platform)) return result.total.platform;
  return null;
}

/** Aggregated LLM Mentions for one domain. A missing platform key stays unknown. */
export function normalizeVisibility(raw: unknown, domain: string): VisibilityOverview {
  const { costUsd, result } = readVendorTask(raw);
  const platforms = platformArray(result);
  if (platforms === null) {
    return {
      domain,
      costUsd,
      measured: false,
      platforms: WANTED.map((platform) => ({
        platform,
        state: "unknown" as const,
        reason: "The response had no platform totals.",
      })),
    };
  }
  const counts = platformCounts(platforms, WANTED);
  return { domain, costUsd, measured: counts.some((row) => row.state === "known"), platforms: counts };
}

export function visibilityFixture(domain: string): unknown {
  return {
    status_code: 20000,
    status_message: "Ok.",
    cost: 0,
    tasks: [
      {
        status_code: 20000,
        cost: 0,
        data: { target: domain },
        result: [
          {
            total_count: 0,
            items_count: 0,
            items: [],
            aggregated_metrics: {
              platform: [
                { key: "google", mentions: 8, ai_search_volume: 40 },
                { key: "chat_gpt", mentions: 5, ai_search_volume: 22 },
              ],
            },
          },
        ],
      },
    ],
  };
}
