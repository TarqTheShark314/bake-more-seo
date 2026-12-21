import { promises as dns } from "node:dns";
import googlebot from "./ranges/googlebot.json";
import gptbot from "./ranges/gptbot.json";
import searchbot from "./ranges/searchbot.json";
import chatgptUser from "./ranges/chatgpt-user.json";
import perplexitybot from "./ranges/perplexitybot.json";
import bingbot from "./ranges/bingbot.json";

type PrefixFile = { prefixes?: Array<{ ipv4Prefix?: string; ipv6Prefix?: string }> };

export const BOT_RANGE_SOURCES: Record<string, { url: string; creationTime: string }> = {
  Googlebot: { url: "https://developers.google.com/static/crawling/ipranges/common-crawlers.json", creationTime: googlebot.creationTime },
  GPTBot: { url: "https://openai.com/gptbot.json", creationTime: gptbot.creationTime },
  "OAI-SearchBot": { url: "https://openai.com/searchbot.json", creationTime: searchbot.creationTime },
  "ChatGPT-User": { url: "https://openai.com/chatgpt-user.json", creationTime: chatgptUser.creationTime },
  PerplexityBot: { url: "https://www.perplexity.ai/perplexitybot.json", creationTime: perplexitybot.creationTime },
  Bingbot: { url: "https://www.bing.com/toolbox/bingbot.json", creationTime: bingbot.creationTime },
};

const RANGE_FILES: Record<string, PrefixFile> = {
  Googlebot: googlebot,
  GPTBot: gptbot,
  "OAI-SearchBot": searchbot,
  "ChatGPT-User": chatgptUser,
  PerplexityBot: perplexitybot,
  Bingbot: bingbot,
};

const REVERSE_SUFFIXES: Record<string, string[]> = {
  Googlebot: ["googlebot.com", "google.com"],
  Bingbot: ["search.msn.com"],
};

/** Google-Extended is a robots.txt token. Google does not publish a crawler or an IP range for it. */
export function isRobotsToken(bot: string): boolean {
  return bot === "Google-Extended";
}

export type BotDns = {
  reverse(ip: string): Promise<string[]>;
  forward(host: string): Promise<string[]>;
};

export function ipInPublishedRange(bot: string, ip: string | null): boolean {
  if (!ip) return false;
  const file = RANGE_FILES[bot];
  if (!file?.prefixes) return false;
  for (const prefix of file.prefixes) {
    if (prefix.ipv4Prefix && ipv4InCidr(ip, prefix.ipv4Prefix)) return true;
    if (prefix.ipv6Prefix && ipv6InCidr(ip, prefix.ipv6Prefix)) return true;
  }
  return false;
}

export async function confirmByReverseDns(bot: string, ip: string, lookup: BotDns): Promise<boolean> {
  const suffixes = REVERSE_SUFFIXES[bot];
  if (!suffixes) return false;
  let hosts: string[] = [];
  try {
    hosts = await lookup.reverse(ip);
  } catch {
    return false;
  }
  for (const host of hosts) {
    const name = host.toLowerCase().replace(/\.$/, "");
    if (!suffixes.some((suffix) => name === suffix || name.endsWith(`.${suffix}`))) continue;
    let addresses: string[] = [];
    try {
      addresses = await lookup.forward(name);
    } catch {
      continue;
    }
    if (addresses.includes(ip)) return true;
  }
  return false;
}

export function nodeBotDns(): BotDns {
  return {
    reverse: (ip) => dns.reverse(ip),
    forward: async (host) => {
      const [v4, v6] = await Promise.all([dns.resolve4(host).catch(() => [] as string[]), dns.resolve6(host).catch(() => [] as string[])]);
      return [...v4, ...v6];
    },
  };
}

function ipv4InCidr(ip: string, cidr: string): boolean {
  const address = ipv4ToInt(ip);
  const [base, bitsText] = cidr.split("/");
  const network = base ? ipv4ToInt(base) : null;
  const bits = Number(bitsText);
  if (address === null || network === null || !Number.isInteger(bits) || bits < 0 || bits > 32) return false;
  if (bits === 0) return true;
  const mask = bits === 32 ? 0xffffffff : (0xffffffff << (32 - bits)) >>> 0;
  return (address & mask) === (network & mask);
}

function ipv4ToInt(ip: string): number | null {
  const parts = ip.split(".");
  if (parts.length !== 4) return null;
  let value = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const octet = Number(part);
    if (octet > 255) return null;
    value = value * 256 + octet;
  }
  return value >>> 0;
}

function ipv6InCidr(ip: string, cidr: string): boolean {
  const address = ipv6ToBytes(ip);
  const [base, bitsText] = cidr.split("/");
  const network = base ? ipv6ToBytes(base) : null;
  const bits = Number(bitsText);
  if (!address || !network || !Number.isInteger(bits) || bits < 0 || bits > 128) return false;
  const full = Math.floor(bits / 8);
  for (let i = 0; i < full; i += 1) {
    if (address[i] !== network[i]) return false;
  }
  const rest = bits % 8;
  if (rest === 0) return true;
  const mask = (0xff << (8 - rest)) & 0xff;
  return (address[full]! & mask) === (network[full]! & mask);
}

function ipv6ToBytes(ip: string): number[] | null {
  if (ip.includes(".")) return null;
  const halves = ip.split("::");
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(":") : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  if (head.some((part) => part === "") || tail.some((part) => part === "")) return null;
  const missing = 8 - head.length - tail.length;
  if (halves.length === 1 && missing !== 0) return null;
  if (halves.length === 2 && missing < 0) return null;
  const groups = [...head, ...Array(Math.max(missing, 0)).fill("0"), ...tail];
  if (groups.length !== 8) return null;
  const bytes: number[] = [];
  for (const group of groups) {
    if (!/^[0-9a-fA-F]{1,4}$/.test(group)) return null;
    const value = Number.parseInt(group, 16);
    bytes.push((value >> 8) & 0xff, value & 0xff);
  }
  return bytes;
}
