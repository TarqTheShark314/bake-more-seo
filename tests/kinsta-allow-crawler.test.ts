import { describe, expect, it } from "vitest";
import { allowCrawlerEverywhere, CRAWLER_RULE, hasCrawlerRule } from "@/lib/kinsta/allow-crawler";

function fakeKinsta(failEnv?: string) {
  const rules = new Map<string, Array<Record<string, string>>>([
    ["env-live-a", []],
    ["env-stg-a", []],
    ["env-live-b", [{ id: "x", ...CRAWLER_RULE }]],
  ]);
  const calls: string[] = [];
  const fetchImpl = async (url: string, init?: RequestInit) => {
    const path = url.replace("https://api.kinsta.com/v2", "");
    const method = init?.method ?? "GET";
    calls.push(`${method} ${path}`);
    expect((init?.headers as Record<string, string>).authorization).toBe("Bearer key");
    const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
    if (path === "/sites?company=co-1") return json({ company: { sites: [{ id: "site-a", display_name: "Acme Laser" }, { id: "site-b", display_name: "PeakMax" }] } });
    if (path === "/sites/site-a/environments") return json({ site: { environments: [{ id: "env-live-a", display_name: "Live" }, { id: "env-stg-a", display_name: "Staging" }] } });
    if (path === "/sites/site-b/environments") return json({ site: { environments: [{ id: "env-live-b", display_name: "Live" }] } });
    const env = path.match(/^\/sites\/environments\/([^/]+)\/bot-protection\/exception-rules$/)?.[1];
    if (env && env === failEnv) return json({ message: "forbidden" }, 403);
    if (env && method === "GET") return json({ exception_rules: rules.get(env) ?? [], has_custom_waf_rules: false });
    if (env && method === "POST") {
      rules.get(env)!.push(JSON.parse(String(init?.body)));
      return json({ operation_id: "op", status: 202 }, 202);
    }
    return json({ message: "not found" }, 404);
  };
  return { fetchImpl, calls, rules };
}

describe("Kinsta crawler exception", () => {
  it("previews without changing anything", async () => {
    const kinsta = fakeKinsta();
    const out = await allowCrawlerEverywhere({ fetchImpl: kinsta.fetchImpl, token: "key", companyId: "co-1", apply: false });
    expect(out.map((row) => `${row.siteName}/${row.envName}:${row.status}`)).toEqual(["Acme Laser/Live:would-add", "Acme Laser/Staging:would-add", "PeakMax/Live:present"]);
    expect(kinsta.calls.some((call) => call.startsWith("POST"))).toBe(false);
  });

  it("adds the rule only where missing, and keeps going past a failure", async () => {
    const kinsta = fakeKinsta("env-stg-a");
    const out = await allowCrawlerEverywhere({ fetchImpl: kinsta.fetchImpl, token: "key", companyId: "co-1", apply: true });
    expect(out.map((row) => row.status)).toEqual(["added", "failed", "present"]);
    expect(out[1]!.detail).toContain("HTTP 403");
    expect(kinsta.rules.get("env-live-a")).toEqual([{ type: "user_agent", action: "skip", value: CRAWLER_RULE.value }]);
    expect(kinsta.calls.filter((call) => call.startsWith("POST"))).toHaveLength(1);
    expect(CRAWLER_RULE.value).toContain("SEOPlatformAudit");
  });

  it("recognises the rule however the response nests it", () => {
    expect(hasCrawlerRule({ exception_rules: [CRAWLER_RULE] })).toBe(true);
    expect(hasCrawlerRule({ bot_protection: { exception_rules: [CRAWLER_RULE] } })).toBe(true);
    expect(hasCrawlerRule({ exception_rules: [{ ...CRAWLER_RULE, action: "block" }] })).toBe(false);
    expect(hasCrawlerRule(null)).toBe(false);
  });
});
