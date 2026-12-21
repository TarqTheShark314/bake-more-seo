import type { BacklinksEndpointId } from "@/lib/cache/ttl";
import { estimateBacklinks } from "@/lib/cost/estimates";
import { mockEnvelope } from "@/lib/dataforseo/mock";

type Json = Record<string, unknown>;

function limitOf(task: Json): number {
  return typeof task.limit === "number" ? task.limit : 25;
}

function targetOf(task: Json): string {
  return typeof task.target === "string" ? task.target : "example.com";
}

const RIVERBEND_REFERRING = [
  { domain: "foodandwine.example", rank: 71, backlinks: 42, referring_pages: 18, backlinks_spam_score: 4, broken_backlinks: 0, first_seen: "2021-03-14 00:00:00 +00:00" },
  { domain: "cabindirectory.example", rank: 64, backlinks: 27, referring_pages: 11, backlinks_spam_score: 6, broken_backlinks: 1, first_seen: "2020-11-02 00:00:00 +00:00" },
  { domain: "travelmidwest.example", rank: 58, backlinks: 19, referring_pages: 9, backlinks_spam_score: 8, broken_backlinks: 0, first_seen: "2022-06-18 00:00:00 +00:00" },
  { domain: "piedirectory.example", rank: 51, backlinks: 14, referring_pages: 7, backlinks_spam_score: 11, broken_backlinks: 2, first_seen: "2019-08-09 00:00:00 +00:00" },
  { domain: "localharvest.example", rank: 44, backlinks: 9, referring_pages: 4, backlinks_spam_score: 15, broken_backlinks: 0, first_seen: "2023-01-22 00:00:00 +00:00" },
];

const RIVERBEND_LINKS = [
  {
    domain_from: "foodandwine.example",
    url_from: "https://foodandwine.example/riverbend-weekend",
    url_to: "https://riverbend.example/",
    anchor: "Riverbend Cattle Company",
    dofollow: true,
    domain_from_rank: 71,
    page_from_rank: 38,
    item_type: "anchor",
    first_seen: "2021-03-14 00:00:00 +00:00",
  },
  {
    domain_from: "cabindirectory.example",
    url_from: "https://cabindirectory.example/tennessee/riverbend",
    url_to: "https://riverbend.example/order",
    anchor: "order a pie",
    dofollow: true,
    domain_from_rank: 64,
    page_from_rank: 29,
    item_type: "anchor",
    first_seen: "2020-11-02 00:00:00 +00:00",
  },
  {
    domain_from: "travelmidwest.example",
    url_from: "https://travelmidwest.example/guides/cabin-weekends",
    url_to: "https://riverbend.example/",
    anchor: "riverbend.example",
    dofollow: false,
    domain_from_rank: 58,
    page_from_rank: 22,
    item_type: "anchor",
    first_seen: "2022-06-18 00:00:00 +00:00",
  },
  {
    domain_from: "piedirectory.example",
    url_from: "https://piedirectory.example/bakers/riverbend",
    url_to: "https://riverbend.example/menu",
    anchor: "menu",
    dofollow: true,
    domain_from_rank: 51,
    page_from_rank: 18,
    item_type: "anchor",
    first_seen: "2019-08-09 00:00:00 +00:00",
  },
  {
    domain_from: "localharvest.example",
    url_from: "https://localharvest.example/farms/riverbend",
    url_to: "https://riverbend.example/about",
    anchor: "Riverbend farm",
    dofollow: false,
    domain_from_rank: 44,
    page_from_rank: 12,
    item_type: "image",
    first_seen: "2023-01-22 00:00:00 +00:00",
  },
];

function summaryBody(target: string): Json {
  if (target === "riverbend.example") {
    return {
      target,
      first_seen: "2019-04-02 00:00:00 +00:00",
      rank: 46,
      backlinks: 1864,
      referring_domains: 248,
      referring_main_domains: 211,
      referring_pages: 973,
      referring_domains_nofollow: 61,
      broken_backlinks: 17,
      backlinks_spam_score: 9,
      info: { target_spam_score: 4 },
    };
  }
  if (target.startsWith("https://riverbend.example/")) {
    return {
      target,
      first_seen: "2020-05-01 00:00:00 +00:00",
      rank: 22,
      backlinks: 36,
      referring_domains: 14,
      referring_main_domains: 12,
      referring_pages: 28,
      referring_domains_nofollow: 4,
      broken_backlinks: 1,
      backlinks_spam_score: 6,
      info: { target_spam_score: 3 },
    };
  }
  const size = target.length;
  return {
    target,
    first_seen: "2021-01-15 00:00:00 +00:00",
    rank: 20 + (size % 40),
    backlinks: 80 + size * 3,
    referring_domains: 15 + size,
    referring_main_domains: 12 + size,
    referring_pages: 40 + size * 2,
    referring_domains_nofollow: 3,
    broken_backlinks: size % 5,
    backlinks_spam_score: 10,
    info: { target_spam_score: 5 },
  };
}

export function buildMockBacklinks(endpoint: BacklinksEndpointId, task: Json): unknown {
  const target = targetOf(task);
  if (endpoint === "backlinks.summary") {
    return mockEnvelope(["v3", "backlinks", "summary", "live"], task, estimateBacklinks(1), summaryBody(target));
  }
  const limit = limitOf(task);
  if (endpoint === "backlinks.timeseries_new_lost") {
    const items = Array.from({ length: 13 }, (_, index) => {
      const month = ((10 + index) % 12) + 1;
      const year = 2025 + Math.floor((10 + index) / 12);
      return {
        date: `${year}-${String(month).padStart(2, "0")}-01`,
        new: { backlinks: index === 3 ? 0 : 4 + index, referring_domains: index === 3 ? 0 : 1 },
        lost: { backlinks: index === 5 ? null : index, referring_domains: index === 5 ? null : 0 },
      };
    });
    return mockEnvelope(["v3", "backlinks", "timeseries_new_lost_summary", "live"], task, estimateBacklinks(items.length), {
      target,
      items_count: items.length,
      items,
    });
  }
  if (endpoint === "backlinks.bulk_spam_score") {
    const targets = Array.isArray(task.targets) ? task.targets.filter((item): item is string => typeof item === "string") : [target];
    const items = targets.map((item) => ({
      target: item,
      spam_score: item.includes("spam") ? 61 : item === "riverbend.example" ? 3 : 12,
    }));
    return mockEnvelope(["v3", "backlinks", "bulk_spam_score", "live"], task, estimateBacklinks(Math.max(1, items.length)), {
      items_count: items.length,
      items,
    });
  }
  if (endpoint === "backlinks.domain_intersection") {
    const targets = task.targets && typeof task.targets === "object" ? (task.targets as Record<string, unknown>) : {};
    const competitor = typeof targets["2"] === "string" ? targets["2"] : "rival.example";
    const items = [
      { domain: "gap-press.example", competitor: { target: competitor, rank: 44, backlinks: 6 } },
      { domain: "shared.example", competitor: { target: competitor, rank: 20, backlinks: 2 } },
    ];
    return mockEnvelope(["v3", "backlinks", "domain_intersection", "live"], task, estimateBacklinks(items.length), {
      target,
      items_count: items.length,
      items,
    });
  }
  if (endpoint === "backlinks.referring_domains") {
    const pinned = target === "riverbend.example" || target.startsWith("https://riverbend.example/");
    const items = pinned
      ? RIVERBEND_REFERRING.slice(0, Math.min(limit, target.startsWith("https://") ? 3 : RIVERBEND_REFERRING.length))
      : [
          { domain: `press.${target.replace(/^https?:\/\//, "").split("/")[0]}`, rank: 40, backlinks: 6, referring_pages: 3, backlinks_spam_score: 8, broken_backlinks: 0, first_seen: "2022-02-02 00:00:00 +00:00" },
          { domain: "directory.example", rank: 33, backlinks: 4, referring_pages: 2, backlinks_spam_score: 12, broken_backlinks: 0, first_seen: "2023-04-04 00:00:00 +00:00" },
        ].slice(0, Math.min(limit, 2));
    const total = target === "riverbend.example" ? 248 : target.startsWith("https://riverbend.example/") ? 14 : items.length;
    return mockEnvelope(["v3", "backlinks", "referring_domains", "live"], task, estimateBacklinks(limit), {
      target,
      total_count: total,
      items_count: items.length,
      items,
    });
  }
  const pinned = target === "riverbend.example" || target.startsWith("https://riverbend.example/");
  const items = pinned
    ? RIVERBEND_LINKS.slice(0, Math.min(limit, target.startsWith("https://") ? 3 : RIVERBEND_LINKS.length)).map((item) =>
        target.startsWith("https://") ? { ...item, url_to: target } : item,
      )
    : [
        {
          domain_from: "directory.example",
          url_from: "https://directory.example/listing",
          url_to: target.startsWith("http") ? target : `https://${target}/`,
          anchor: "visit",
          dofollow: true,
          domain_from_rank: 33,
          page_from_rank: 14,
          item_type: "anchor",
          first_seen: "2023-04-04 00:00:00 +00:00",
        },
      ].slice(0, Math.min(limit, 1));
  const total = target === "riverbend.example" ? 1864 : target.startsWith("https://riverbend.example/") ? 36 : items.length;
  return mockEnvelope(["v3", "backlinks", "backlinks", "live"], task, estimateBacklinks(limit), {
    target,
    total_count: total,
    items_count: items.length,
    items,
  });
}
