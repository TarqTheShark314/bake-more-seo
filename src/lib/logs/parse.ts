import { BOT_RANGE_SOURCES, confirmByReverseDns, ipInPublishedRange, isRobotsToken, type BotDns } from "@/lib/logs/verify";

export type BotHit = { path: string; status: number | null; fileType: string; bot: string | null; ip: string | null; verified: boolean };

export type BotCount = { key: string; hits: number };

export type BotLogReport = {
  state: "unknown" | "known" | "partial";
  reason: string;
  format: "combined" | "w3c" | "elb" | "kinsta" | null;
  parsed: number | null;
  unparsed: number | null;
  googlebot: number | null;
  aiBots: Array<{ name: string; hits: number }>;
  unverified: Array<{ name: string; hits: number }>;
  pages: BotCount[];
  statuses: BotCount[];
  fileTypes: BotCount[];
  rangeSnapshots: Array<{ name: string; creationTime: string }>;
};

const AI_BOTS: Array<{ name: string; pattern: RegExp }> = [
  { name: "Google-Extended", pattern: /google-extended/i },
  { name: "GPTBot", pattern: /gptbot/i },
  { name: "OAI-SearchBot", pattern: /oai-searchbot/i },
  { name: "ChatGPT-User", pattern: /chatgpt-user/i },
  { name: "PerplexityBot", pattern: /perplexitybot/i },
  { name: "ClaudeBot", pattern: /claudebot/i },
  { name: "Applebot-Extended", pattern: /applebot-extended/i },
  { name: "CCBot", pattern: /ccbot/i },
  { name: "Amazonbot", pattern: /amazonbot/i },
  { name: "Bytespider", pattern: /bytespider/i },
];

const COMBINED = /^(\S+) \S+ \S+ \[[^\]]+\] "([A-Z]+) ([^" ]+) [^"]*" (\d{3}|-) \S+ "[^"]*" "([^"]*)"/;
const ELB = /^\d{4}-\d{2}-\d{2}T\S+ ([^:\s]+):\d+ \S+:\d+ \S+ \S+ \S+ (\d{3}|-) \S+ \S+ \S+ "([A-Z]+) (\S+) [^"]*" "([^"]*)"/;

function fileTypeOf(path: string): string {
  const clean = path.split("?")[0] ?? path;
  const base = clean.split("/").pop() ?? "";
  const dot = base.lastIndexOf(".");
  if (dot <= 0 || dot === base.length - 1) return "none";
  return base.slice(dot + 1).toLowerCase();
}

function pathOfUrl(value: string): string {
  try {
    if (value.startsWith("http://") || value.startsWith("https://")) return new URL(value).pathname || "/";
  } catch {
    return value.split("?")[0] || "/";
  }
  return value.split("?")[0] || "/";
}

export function classifyBot(userAgent: string): string | null {
  if (/googlebot/i.test(userAgent)) return "Googlebot";
  for (const bot of AI_BOTS) {
    if (bot.pattern.test(userAgent)) return bot.name;
  }
  return null;
}

function hit(path: string, status: number | null, userAgent: string, ip: string | null): BotHit {
  const cleanPath = pathOfUrl(path);
  const bot = classifyBot(userAgent);
  return { path: cleanPath, status, fileType: fileTypeOf(cleanPath), bot, ip, verified: bot !== null && ipInPublishedRange(bot, ip) };
}

function statusOf(value: string): number | null {
  if (!/^\d{3}$/.test(value)) return null;
  return Number(value);
}

function parseCombined(line: string): BotHit | null {
  const match = COMBINED.exec(line);
  if (!match) return null;
  return hit(match[3] ?? "/", statusOf(match[4] ?? ""), match[5] ?? "", match[1] ?? null);
}

function parseElb(line: string): BotHit | null {
  const match = ELB.exec(line);
  if (!match) return null;
  return hit(match[4] ?? "/", statusOf(match[2] ?? ""), match[5] ?? "", match[1] ?? null);
}

function parseW3c(lines: string[]): { hits: BotHit[]; unparsed: number; used: boolean } {
  const fieldsLine = lines.find((line) => line.startsWith("#Fields:"));
  if (!fieldsLine) return { hits: [], unparsed: 0, used: false };
  const fields = fieldsLine.slice("#Fields:".length).trim().split(/\s+/);
  const pathIndex = fields.indexOf("cs-uri-stem");
  const statusIndex = fields.indexOf("sc-status");
  const ipIndex = fields.indexOf("c-ip");
  const agentIndex = fields.findIndex((field) => field.toLowerCase().includes("user-agent"));
  const hits: BotHit[] = [];
  let unparsed = 0;
  for (const line of lines) {
    if (!line.trim() || line.startsWith("#")) continue;
    const parts = line.trim().split(/\s+/);
    if (pathIndex < 0 || pathIndex >= parts.length) {
      unparsed += 1;
      continue;
    }
    const userAgent = agentIndex >= 0 ? decodeURIComponentSafe(parts.slice(agentIndex).join(" ")) : "";
    const ip = ipIndex >= 0 && ipIndex < parts.length ? parts[ipIndex] ?? null : null;
    hits.push(hit(parts[pathIndex] ?? "/", statusIndex >= 0 ? statusOf(parts[statusIndex] ?? "") : null, userAgent, ip));
  }
  return { hits, unparsed, used: true };
}

function decodeURIComponentSafe(value: string): string {
  try {
    return decodeURIComponent(value.replace(/\+/g, " "));
  } catch {
    return value;
  }
}

function detect(text: string): "w3c" | "elb" | "kinsta" | "combined" {
  if (text.includes("\n#Fields:") || text.startsWith("#Fields:")) return "w3c";
  const sample = text.split(/\r?\n/).find((line) => line.trim() && !line.startsWith("#")) ?? "";
  if (ELB.test(sample)) return "elb";
  const quoted = sample.match(/"[^"]*"/g)?.length ?? 0;
  if (COMBINED.test(sample) && quoted >= 4) return "kinsta";
  return "combined";
}

export function parseBotLog(text: string): BotLogReport {
  const trimmed = text.trim();
  if (!trimmed) return blank("unknown", "The log is empty, so bot hits are unknown.", null);
  const lines = text.split(/\r?\n/);
  const format = detect(text);
  let hits: BotHit[] = [];
  let unparsed = 0;
  if (format === "w3c") {
    const parsed = parseW3c(lines);
    hits = parsed.hits;
    unparsed = parsed.unparsed;
  } else {
    for (const line of lines) {
      if (!line.trim() || line.startsWith("#")) continue;
      const parsed = format === "elb" ? parseElb(line) : parseCombined(line);
      if (parsed) hits.push(parsed);
      else unparsed += 1;
    }
  }
  if (hits.length === 0) {
    return blank("unknown", "No line matched Combined, W3C, AWS Classic Load Balancer, or Kinsta. Hits are unknown.", format === "combined" ? null : format);
  }
  return summarize(hits, unparsed, format);
}

function blank(state: BotLogReport["state"], reason: string, format: BotLogReport["format"]): BotLogReport {
  return {
    state,
    reason,
    format,
    parsed: state === "unknown" ? null : 0,
    unparsed: state === "unknown" ? null : 0,
    googlebot: null,
    aiBots: [],
    unverified: [],
    pages: [],
    statuses: [],
    fileTypes: [],
    rangeSnapshots: rangeSnapshots(),
  };
}

function rangeSnapshots(): BotLogReport["rangeSnapshots"] {
  return Object.entries(BOT_RANGE_SOURCES).map(([name, source]) => ({ name, creationTime: source.creationTime }));
}

function summarize(hits: BotHit[], unparsed: number, format: BotLogReport["format"]): BotLogReport {
  return {
    state: unparsed > 0 ? "partial" : "known",
    reason: unparsed > 0 ? `${unparsed} line${unparsed === 1 ? "" : "s"} could not be parsed and are not counted as hits.` : "Every non-comment line was parsed.",
    format,
    parsed: hits.length,
    unparsed,
    googlebot: hits.filter((row) => row.bot === "Googlebot" && row.verified).length,
    aiBots: AI_BOTS.map((bot) => ({ name: bot.name, hits: hits.filter((row) => row.bot === bot.name && row.verified).length })).filter((row) => row.hits > 0),
    unverified: unverifiedCounts(hits),
    pages: top(hits.map((row) => row.path)),
    statuses: top(hits.map((row) => (row.status === null ? "unknown" : String(row.status)))),
    fileTypes: top(hits.map((row) => row.fileType)),
    rangeSnapshots: rangeSnapshots(),
  };
}

function unverifiedCounts(hits: BotHit[]): Array<{ name: string; hits: number }> {
  return [...AI_BOTS.map((bot) => bot.name), "Googlebot"]
    .map((name) => ({ name, hits: hits.filter((row) => row.bot === name && !row.verified).length }))
    .filter((row) => row.hits > 0);
}

const DNS_LIMIT = 30;
const DNS_TIMEOUT_MS = 800;

export async function verifyUnconfirmed(hits: BotHit[], lookup: BotDns): Promise<void> {
  const pending = hits.filter((row) => row.bot && !isRobotsToken(row.bot) && !row.verified && row.ip);
  const unique: BotHit[] = [];
  const seen = new Set<string>();
  for (const row of pending) {
    const key = `${row.bot}\u0000${row.ip}`;
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(row);
    if (unique.length >= DNS_LIMIT) break;
  }
  await Promise.all(unique.map(async (row) => {
    const confirmed = await Promise.race([
      confirmByReverseDns(row.bot!, row.ip!, lookup),
      new Promise<boolean>((resolve) => setTimeout(() => resolve(false), DNS_TIMEOUT_MS)),
    ]);
    if (!confirmed) return;
    for (const hit of pending) {
      if (hit.bot === row.bot && hit.ip === row.ip) hit.verified = true;
    }
  }));
}

export async function parseBotLogVerified(text: string, lookup: BotDns): Promise<BotLogReport> {
  const report = parseBotLog(text);
  if (report.state === "unknown") return report;
  const hits = collectHits(text);
  await verifyUnconfirmed(hits, lookup);
  const refreshed = summarize(hits, report.unparsed ?? 0, report.format);
  return { ...refreshed, state: report.state, reason: report.reason };
}

function collectHits(text: string): BotHit[] {
  const lines = text.split(/\r?\n/);
  const format = detect(text);
  if (format === "w3c") return parseW3c(lines).hits;
  const hits: BotHit[] = [];
  for (const line of lines) {
    if (!line.trim() || line.startsWith("#")) continue;
    const parsed = format === "elb" ? parseElb(line) : parseCombined(line);
    if (parsed) hits.push(parsed);
  }
  return hits;
}

function top(values: string[]): BotCount[] {
  const map = new Map<string, number>();
  for (const value of values) map.set(value, (map.get(value) ?? 0) + 1);
  return [...map.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 20)
    .map(([key, hits]) => ({ key, hits }));
}
