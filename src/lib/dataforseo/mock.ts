import type { LabsEndpointId } from "@/lib/cache/ttl";
import { positionWindowFromFilters } from "@/lib/research/position";
import {
  estimateBulkTraffic,
  estimateDomainIntersection,
  estimateDomainRankOverview,
  estimateHistoricalRankOverview,
  estimateKeywordIdeas,
  estimateKeywordOverview,
  estimateRankedKeywords,
  estimateCompetitorsDomain,
  estimateRelevantPages,
} from "@/lib/cost/estimates";

type Json = Record<string, unknown>;

export function mockEnvelope(path: string[], task: Json, cost: number, result: Json) {
  return {
    version: "mock",
    status_code: 20000,
    status_message: "Ok.",
    time: "0.01 sec.",
    cost,
    tasks_count: 1,
    tasks_error: 0,
    tasks: [
      {
        id: "mock-task",
        status_code: 20000,
        status_message: "Ok.",
        time: "0.01 sec.",
        cost,
        result_count: 1,
        path,
        data: task,
        result: [result],
      },
    ],
  };
}

function volume(seed: string): number {
  let hash = 0;
  for (const char of seed) hash = (hash * 33 + char.charCodeAt(0)) % 100000;
  return 50 + (hash % 12000);
}

function keywordItem(keyword: string, difficulty: number) {
  return {
    se_type: "google",
    keyword,
    keyword_info: {
      search_volume: volume(keyword),
      cpc: Math.round((0.2 + (difficulty % 7) * 0.35) * 100) / 100,
      competition_level: difficulty > 60 ? "HIGH" : difficulty > 30 ? "MEDIUM" : "LOW",
    },
    keyword_properties: { keyword_difficulty: difficulty },
    search_intent_info: {
      main_intent: difficulty % 2 === 0 ? "informational" : "commercial",
    },
  };
}

function stem(domain: string): string {
  return domain.split(".")[0] ?? domain;
}

export function buildMockPayload(endpoint: LabsEndpointId, task: Json): unknown {
  switch (endpoint) {
    case "labs.keyword_overview": {
      const keywords = Array.isArray(task.keywords) ? task.keywords.filter((k): k is string => typeof k === "string") : [];
      const cost = estimateKeywordOverview(keywords.length);
      return mockEnvelope(["v3", "dataforseo_labs", "google", "keyword_overview", "live"], task, cost, {
        items_count: keywords.length,
        total_count: keywords.length,
        items: keywords.map((keyword, index) => keywordItem(keyword, 12 + index * 9)),
      });
    }
    case "labs.keyword_ideas": {
      const seeds = Array.isArray(task.keywords) ? task.keywords.filter((k): k is string => typeof k === "string") : [];
      const limit = typeof task.limit === "number" ? task.limit : 50;
      const seed = seeds[0] ?? "keyword";
      const suffixes = ["tools", "template", "examples", "cost", "agency", "checklist", "software", "services", "guide", "strategy"];
      const ideas = suffixes.slice(0, Math.min(limit, suffixes.length)).map((suffix) => `${seed} ${suffix}`);
      const cost = estimateKeywordIdeas(limit);
      return mockEnvelope(["v3", "dataforseo_labs", "google", "keyword_ideas", "live"], task, cost, {
        items_count: ideas.length,
        total_count: ideas.length,
        items: ideas.map((keyword, index) => keywordItem(keyword, 18 + index * 5)),
      });
    }
    case "labs.ranked_keywords": {
      const target = typeof task.target === "string" ? task.target : "example.com";
      const limit = typeof task.limit === "number" ? task.limit : 50;
      const name = stem(target);
      const phrases = [
        `${name}`,
        `${name} reviews`,
        `best ${name} alternative`,
        `${name} pricing`,
        `${name} login`,
        `what is ${name}`,
        `${name} vs competitors`,
        `${name} blog`,
      ].slice(0, Math.min(limit, 8));
      const cost = estimateRankedKeywords(limit);
      const window = positionWindowFromFilters(task.filters);
      const items = phrases
        .map((keyword, index) => ({
          keyword_data: keywordItem(keyword, 10 + index * 8),
          ranked_serp_element: {
            keyword_difficulty: 10 + index * 8,
            serp_item: {
              type: "organic",
              rank_group: index + 1,
              url: `https://${target}/${keyword.replace(/\s+/g, "-")}`,
              etv: Math.round(400 / (index + 1)),
            },
          },
        }))
        .filter((item) => {
          if (!window) return true;
          const rank = item.ranked_serp_element.serp_item.rank_group;
          return rank >= window.min && rank <= window.max;
        });
      return mockEnvelope(["v3", "dataforseo_labs", "google", "ranked_keywords", "live"], task, cost, {
        target,
        total_count: 240 + name.length * 3,
        items_count: items.length,
        metrics: { organic: { etv: 1280 + name.length * 17, count: 240 } },
        items,
      });
    }
    case "labs.domain_intersection": {
      const target1 = typeof task.target1 === "string" ? task.target1 : "a.example";
      const target2 = typeof task.target2 === "string" ? task.target2 : "b.example";
      const intersections = task.intersections !== false;
      const limit = typeof task.limit === "number" ? task.limit : 50;
      const left = stem(target1);
      const right = stem(target2);
      const shared = intersections
        ? [`${left} ${right}`, `compare ${left} and ${right}`, `${left} alternative`, `${right} alternative`]
        : [`${left} exclusive guide`, `${left} case study`, `switch from ${right}`, `${left} features`];
      if (intersections) shared.push(`${left} weak spot`);
      const phrases = shared.slice(0, Math.min(limit, shared.length));
      const cost = estimateDomainIntersection(limit);
      return mockEnvelope(["v3", "dataforseo_labs", "google", "domain_intersection", "live"], task, cost, {
        target1,
        target2,
        total_count: intersections ? 860 : 420,
        items_count: phrases.length,
        items: phrases.map((keyword, index) => {
          const weakSpot = intersections && keyword.endsWith(" weak spot");
          return {
            keyword_data: keywordItem(keyword, 20 + index * 7),
            first_domain_serp_element: {
              type: "organic",
              rank_group: weakSpot ? 14 : index + 2,
              url: `https://${target1}/${keyword.replace(/\s+/g, "-")}`,
              etv: weakSpot ? 30 : 80 - index * 10,
            },
            second_domain_serp_element: intersections
              ? {
                  type: "organic",
                  rank_group: weakSpot ? 4 : index + 5,
                  url: `https://${target2}/${keyword.replace(/\s+/g, "-")}`,
                  etv: weakSpot ? 70 : 40 - index * 5,
                }
              : null,
          };
        }),
      });
    }
    case "labs.bulk_traffic_estimation": {
      const targets = Array.isArray(task.targets) ? task.targets.filter((t): t is string => typeof t === "string") : [];
      const cost = estimateBulkTraffic(targets.length);
      return mockEnvelope(["v3", "dataforseo_labs", "google", "bulk_traffic_estimation", "live"], task, cost, {
        total_count: targets.length,
        items_count: targets.length,
        items: targets.map((target) => {
          const name = stem(target);
          return {
            target,
            metrics: {
              organic: { etv: 900 + name.length * 110, count: 300 + name.length * 20 },
              paid: { etv: name.length * 4, count: name.length },
            },
          };
        }),
      });
    }
    case "labs.domain_rank_overview": {
      const target = typeof task.target === "string" ? task.target : "example.com";
      const nameLength = stem(target).length;
      const metrics = target === "riverbend.example"
        ? { organic: { etv: 1275, count: 244, pos_1: 8, pos_2_3: 16, pos_4_10: 40, pos_11_20: 30 }, paid: { etv: 36, count: 9 } }
        : { organic: { etv: 400 + nameLength * 10, count: 100 + nameLength, pos_1: 1, pos_2_3: 2, pos_4_10: 3, pos_11_20: 4 }, paid: { etv: nameLength, count: 1 } };
      return mockEnvelope(["v3", "dataforseo_labs", "google", "domain_rank_overview", "live"], task, estimateDomainRankOverview(), {
        target,
        items_count: 1,
        total_count: 1,
        items: [{ target, metrics }],
      });
    }
    case "labs.historical_rank_overview": {
      const target = typeof task.target === "string" ? task.target : "example.com";
      const items = Array.from({ length: 12 }, (_, index) => {
        const absolute = 2025 * 12 + 10 + index;
        return {
          year: Math.floor(absolute / 12),
          month: (absolute % 12) + 1,
          metrics: { organic: { count: 200 + index * 4, etv: 1000 + index * 25 } },
        };
      });
      return mockEnvelope(["v3", "dataforseo_labs", "google", "historical_rank_overview", "live"], task, estimateHistoricalRankOverview(), {
        target,
        items_count: items.length,
        total_count: items.length,
        items,
      });
    }
    case "labs.competitors_domain": {
      const target = typeof task.target === "string" ? task.target : "example.com";
      const excluded = new Set(Array.isArray(task.exclude_domains) ? task.exclude_domains.filter((item): item is string => typeof item === "string") : []);
      const limit = typeof task.limit === "number" ? task.limit : 10;
      const discovered = [
        { domain: "grassfedcoop.example", intersections: 42, avg_position: 8, etv: 1200 },
        { domain: "pastureraised.example", intersections: 17, avg_position: 14, etv: 400 },
        { domain: "dryagedbeef.example", intersections: 9, avg_position: 21, etv: 180 },
      ].filter((row) => row.domain !== target && !excluded.has(row.domain)).slice(0, limit);
      return mockEnvelope(["v3", "dataforseo_labs", "google", "competitors_domain", "live"], task, estimateCompetitorsDomain(limit), {
        target,
        total_count: discovered.length,
        items_count: discovered.length,
        items: discovered.map((row) => ({
          domain: row.domain,
          intersections: row.intersections,
          avg_position: row.avg_position,
          full_domain_metrics: { organic: { etv: row.etv, count: row.intersections } },
        })),
      });
    }
    case "labs.relevant_pages": {
      const target = typeof task.target === "string" ? task.target : "example.com";
      const limit = typeof task.limit === "number" ? task.limit : 20;
      const pages = [
        { path: "/", etv: 500, count: 40, pos_1: 4 },
        { path: "/menu", etv: 220, count: 18, pos_1: 2 },
        { path: "/order", etv: 140, count: 11, pos_1: 1 },
        { path: "/about", etv: 60, count: 4, pos_1: 0 },
      ].slice(0, Math.min(limit, 4));
      return mockEnvelope(["v3", "dataforseo_labs", "google", "relevant_pages", "live"], task, estimateRelevantPages(limit), {
        target,
        total_count: 4,
        items_count: pages.length,
        items: pages.map((page) => ({
          page_address: `https://${target}${page.path}`,
          metrics: { organic: { etv: page.etv, count: page.count, pos_1: page.pos_1 } },
        })),
      });
    }
  }
}
