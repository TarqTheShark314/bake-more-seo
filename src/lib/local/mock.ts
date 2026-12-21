import { estimateBusinessInfo, estimateBusinessListings, estimateLocalFinder } from "@/lib/cost/estimates";
import { mockEnvelope } from "@/lib/dataforseo/mock";

function text(task: Record<string, unknown>, key: string): string {
  const value = task[key];
  return typeof value === "string" ? value : "";
}

export function buildMockBusinessInfo(task: Record<string, unknown>): unknown {
  const keyword = text(task, "keyword");
  const quiet = keyword.toLowerCase() === "quiet dealer";
  return mockEnvelope(["v3", "business_data", "google", "my_business_info", "live"], task, estimateBusinessInfo(), {
    keyword,
    items: quiet
      ? [{ title: text(task, "business_name"), address: null, phone: text(task, "phone"), rating: null, reviews_count: 0 }]
      : [{ title: text(task, "business_name"), address: text(task, "address"), phone: text(task, "phone"), rating: 4.6, reviews_count: 12 }],
  });
}

export function buildMockListings(task: Record<string, unknown>): unknown {
  const name = text(task, "business_name");
  const address = text(task, "address");
  const phone = text(task, "phone");
  const items = [
    {
      type: "business_listing",
      title: name,
      address,
      phone: null,
      domain: "example-directory.test",
      url: "https://example-directory.test/",
      contact_info: [{ type: "telephone", value: phone, source: "google_business" }],
    },
    {
      type: "business_listing",
      title: name,
      address: "1 Wrong Street",
      phone,
      domain: "old-listing.example",
      url: "https://old-listing.example/",
    },
  ];
  return mockEnvelope(["v3", "business_data", "business_listings", "search", "live"], task, estimateBusinessListings(items.length), {
    items_count: items.length,
    items,
  });
}

export function buildMockLocalFinder(task: Record<string, unknown>): unknown {
  const keyword = text(task, "keyword").toLowerCase();
  const name = text(task, "business_name");
  const phone = text(task, "phone");
  const items =
    keyword === "ford dealer"
      ? [
          { type: "local_pack", rank_group: 1, rank_absolute: 1, title: "Other Motors", phone: "555-0199", domain: "other-motors.example", url: "https://other-motors.example/" },
          { type: "local_pack", rank_group: 3, rank_absolute: 3, title: name, phone, domain: "northsideford.example", url: "https://www.northsideford.example/" },
        ]
      : [{ type: "local_pack", rank_group: 1, rank_absolute: 1, title: "Someone Else", phone: "555-0177", domain: "else.example", url: "https://else.example/" }];
  return mockEnvelope(["v3", "serp", "google", "local_finder", "live", "advanced"], task, estimateLocalFinder(), {
    keyword,
    items,
  });
}
