import { APPLE_PIE_PAGES, APPLE_PIE_PAA, swapApplePie } from "@/lib/content/fixtures";
import type { ContentSerpTask } from "@/lib/dataforseo/tasks";

export function buildMockContentSerp(task: ContentSerpTask): unknown {
  const keyword = task.keyword;
  const organic = APPLE_PIE_PAGES.map((page, index) => {
    const title = swapApplePie(page.title, keyword);
    return {
      type: "organic",
      rank_group: index + 1,
      url: `https://content.example/${page.path}`,
      title,
      description: `${title}.`,
      domain: "content.example",
    };
  });
  const paa = {
    type: "people_also_ask",
    items: APPLE_PIE_PAA.map((title) => ({
      type: "people_also_ask_element",
      title: swapApplePie(title, keyword),
    })),
  };
  return {
    version: "mock",
    status_code: 20000,
    status_message: "Ok.",
    time: "0.01 sec.",
    cost: 0.002,
    tasks_count: 1,
    tasks_error: 0,
    tasks: [
      {
        id: "mock-content-serp",
        status_code: 20000,
        status_message: "Ok.",
        time: "0.01 sec.",
        cost: 0.002,
        result_count: 1,
        path: ["v3", "serp", "google", "organic", "live", "advanced"],
        data: task,
        result: [{ items: [paa, ...organic] }],
      },
    ],
  };
}
