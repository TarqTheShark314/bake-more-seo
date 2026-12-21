import { AUDIT_USER_AGENT } from "@/lib/audits/constants";

type Rule = { type: "allow" | "disallow"; path: string };
type Group = { agents: string[]; rules: Rule[]; crawlDelay: number | null };

export type RobotsRules = {
  sitemaps: string[];
  crawlDelaySec: number | null;
  isAllowed(url: string): boolean;
};

export function parseRobots(text: string, userAgent = AUDIT_USER_AGENT): RobotsRules {
  const lines = text.split(/\r?\n/);
  const groups: Group[] = [];
  const sitemaps: string[] = [];
  let current: Group | null = null;

  for (const rawLine of lines) {
    const line = rawLine.replace(/#.*$/, "").trim();
    if (!line) continue;
    const splitAt = line.indexOf(":");
    if (splitAt < 0) continue;
    const key = line.slice(0, splitAt).trim().toLowerCase();
    const value = line.slice(splitAt + 1).trim();
    if (key === "sitemap") {
      if (value) sitemaps.push(value);
      continue;
    }
    if (key === "user-agent") {
      if (!current || current.rules.length > 0 || current.crawlDelay !== null) {
        current = { agents: [], rules: [], crawlDelay: null };
        groups.push(current);
      }
      current.agents.push(value.toLowerCase());
      continue;
    }
    if (!current) continue;
    if (key === "allow" || key === "disallow") {
      current.rules.push({ type: key, path: value });
    } else if (key === "crawl-delay") {
      const delay = Number(value);
      if (Number.isFinite(delay) && delay >= 0) current.crawlDelay = delay;
    }
  }

  const agent = userAgent.toLowerCase();
  const specific = groups.filter((group) => group.agents.some((name) => name !== "*" && agent.includes(name)));
  const wildcard = groups.filter((group) => group.agents.includes("*"));
  const chosen = specific.length > 0 ? specific : wildcard;
  const rules = chosen.flatMap((group) => group.rules);
  const crawlDelaySec = chosen.find((group) => group.crawlDelay !== null)?.crawlDelay ?? null;

  return {
    sitemaps,
    crawlDelaySec,
    isAllowed(url: string) {
      let path = "/";
      try {
        const parsed = new URL(url);
        path = `${parsed.pathname}${parsed.search}`;
      } catch {
        return false;
      }
      let winner: { length: number; allow: boolean } | null = null;
      for (const rule of rules) {
        if (!rule.path) continue;
        if (!pathMatches(path, rule.path)) continue;
        const length = rule.path.length;
        const allow = rule.type === "allow";
        if (!winner || length > winner.length || (length === winner.length && allow && !winner.allow)) {
          winner = { length, allow };
        }
      }
      return winner ? winner.allow : true;
    },
  };
}

function pathMatches(path: string, rulePath: string): boolean {
  if (!rulePath.includes("*") && !rulePath.endsWith("$")) return path.startsWith(rulePath);
  let source = "^";
  for (let i = 0; i < rulePath.length; i += 1) {
    const char = rulePath[i] ?? "";
    if (char === "*") source += ".*";
    else if (char === "$" && i === rulePath.length - 1) source += "$";
    else source += char.replace(/[.+?^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(source).test(path);
}

export function parseSitemap(xml: string): { pages: string[]; indexes: string[] } {
  const locs = [...xml.matchAll(/<loc>\s*([^<]+?)\s*<\/loc>/gi)].map((match) =>
    decodeXml(match[1] ?? ""),
  );
  if (/<sitemapindex[\s>]/i.test(xml)) return { pages: [], indexes: locs };
  return { pages: locs, indexes: [] };
}

function decodeXml(value: string): string {
  return value
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}
