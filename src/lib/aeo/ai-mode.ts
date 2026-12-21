import { citationHost, mentionsBrand } from "@/lib/aeo/text";
import { isRecord, readVendorTask, text } from "@/lib/aeo/vendor";

export type AiModeAnswerState = "present" | "none" | "error" | "not_checked";

export type AiModeReference = { url: string; domain: string | null; title: string | null };

export type AiModePromptResult = {
  prompt: string;
  answer: AiModeAnswerState;
  mentioned: boolean | null;
  citedUrl: string | null;
  rankInAnswer: number | null;
  excerpt: string | null;
  references: AiModeReference[];
  reason: string | null;
};

export type AiModeNormalization = {
  costUsd: number | null;
  prompts: AiModePromptResult[];
};

const EXCERPT = 240;

function referencesFrom(item: Record<string, unknown>): AiModeReference[] {
  const buckets = [item.references, item.items];
  const found: AiModeReference[] = [];
  const seen = new Set<string>();
  for (const bucket of buckets) {
    if (!Array.isArray(bucket)) continue;
    for (const entry of bucket) {
      if (!isRecord(entry)) continue;
      const nested = Array.isArray(entry.references) ? entry.references : [];
      const candidates = entry.url ? [entry, ...nested] : nested;
      for (const candidate of candidates) {
        if (!isRecord(candidate) || typeof candidate.url !== "string" || candidate.url.length === 0) continue;
        if (seen.has(candidate.url)) continue;
        seen.add(candidate.url);
        found.push({
          url: candidate.url,
          domain: text(candidate.domain),
          title: text(candidate.title) ?? text(candidate.source),
        });
      }
    }
  }
  return found;
}

function overviewItems(result: Record<string, unknown>): Record<string, unknown>[] {
  const items = Array.isArray(result.items) ? result.items : [];
  return items.filter((item): item is Record<string, unknown> => isRecord(item) && item.type === "ai_overview");
}

/** One Google AI Mode task. This is not an organic AI Overview (`google_aio`) row. */
export function normalizeAiMode(raw: unknown, ctx: { prompt: string; domain: string }): AiModeNormalization {
  const { costUsd, result } = readVendorTask(raw);
  const overviews = overviewItems(result);
  if (overviews.length === 0) {
    return {
      costUsd,
      prompts: [
        {
          prompt: ctx.prompt,
          answer: "none",
          mentioned: false,
          citedUrl: null,
          rankInAnswer: null,
          excerpt: null,
          references: [],
          reason: "Google AI Mode returned no ai_overview item. This prompt was checked.",
        },
      ],
    };
  }
  const markdown = overviews.map((item) => text(item.markdown) ?? "").join("\n").trim();
  const references = overviews.flatMap((item) => referencesFrom(item));
  const primary = citationHost(ctx.domain);
  const hosts = references.map((reference) => citationHost(reference.domain ?? reference.url));
  const index = hosts.findIndex((host) => host === primary);
  const mentioned = mentionsBrand(markdown, ctx.domain) || index >= 0;
  return {
    costUsd,
    prompts: [
      {
        prompt: ctx.prompt,
        answer: "present",
        mentioned,
        citedUrl: index >= 0 ? references[index]!.url : references[0]?.url ?? null,
        rankInAnswer: index >= 0 ? index + 1 : null,
        excerpt: markdown ? markdown.slice(0, EXCERPT) : null,
        references,
        reason: null,
      },
    ],
  };
}

export function aiModeFixture(input: { prompt: string; domain: string }): unknown {
  const domain = input.domain.replace(/^https?:\/\//, "").replace(/\/.*$/, "");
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
            keyword: input.prompt,
            items: [
              {
                type: "ai_overview",
                markdown: `Fixture AI Mode answer for ${domain}.`,
                references: [
                  {
                    type: "ai_overview_reference",
                    url: `https://${domain}/`,
                    domain,
                    title: "Fixture",
                    source: "Fixture",
                  },
                ],
              },
            ],
          },
        ],
      },
    ],
  };
}

export function aiModeCostState(costs: Array<number | null>): "known" | "unknown" | "none" {
  if (costs.length === 0) return "none";
  if (costs.every((cost) => cost === null)) return "unknown";
  if (costs.some((cost) => cost === null)) return "unknown";
  return "known";
}

export function sumKnownCosts(costs: Array<number | null>): number | null {
  if (costs.some((cost) => cost === null)) return null;
  return costs.reduce<number>((sum, cost) => sum + (cost ?? 0), 0);
}
