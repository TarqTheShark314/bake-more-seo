import { estimateContentAnalysis } from "@/lib/cost/estimates";
import { mockEnvelope } from "@/lib/dataforseo/mock";

export function buildMockContentAnalysis(task: Record<string, unknown>): unknown {
  const keyword = typeof task.keyword === "string" ? task.keyword : "";
  const limit = typeof task.limit === "number" ? task.limit : 20;
  const quiet = keyword.toLowerCase() === "quiet motors";
  const items = quiet
    ? []
    : [
        {
          url: "https://news.example/riverbend-mentions",
          domain: "news.example",
          title: `${keyword} opens a new page`,
          snippet: `${keyword} is mentioned in a news brief.`,
          date_published: "2026-10-02 12:00:00 +00:00",
        },
        {
          url: "https://forum.example/thread",
          domain: "forum.example",
          title: "Weekend thread",
          snippet: `Someone named ${keyword}.`,
          date_published: null,
        },
      ].slice(0, Math.min(limit, 2));
  return mockEnvelope(["v3", "content_analysis", "search", "live"], task, quiet ? 0 : estimateContentAnalysis(limit), {
    keyword,
    total_count: items.length,
    items_count: items.length,
    items,
  });
}
