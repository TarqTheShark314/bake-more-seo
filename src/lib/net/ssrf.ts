import { lookup as dnsLookup } from "node:dns/promises";
import { isIP } from "node:net";
import { Agent } from "undici";
import type { PageFetcher, RawResponse } from "@/lib/audits/fetch";

export type DnsLookup = (hostname: string) => Promise<Array<{ address: string }>>;

export type UrlDecision = { ok: true; addresses: string[] } | { ok: false; reason: string };

const METADATA_HOSTS = new Set(["metadata.google.internal"]);

export function nodeLookup(hostname: string): Promise<Array<{ address: string }>> {
  return dnsLookup(hostname, { all: true, verbatim: true });
}

export function isBlockedAddress(address: string): boolean {
  const mapped = address.toLowerCase().match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped) return blockedV4(mapped[1]!);
  if (isIP(address) === 4) return blockedV4(address);
  if (isIP(address) !== 6) return false;
  const parts = expandV6(address);
  if (!parts) return true;
  if (parts.every((part) => part === 0)) return true;
  if (embeddedV4Blocked(parts)) return true;
  if (parts[0] === 0x64 && parts[1] === 0xff9b && parts[2] === 1) return true;
  if (parts.slice(0, 7).every((part) => part === 0) && parts[7] === 1) return true;
  const first = parts[0]!;
  if ((first & 0xfe00) === 0xfc00) return true;
  if ((first & 0xffc0) === 0xfe80) return true;
  if ((first & 0xff00) === 0xff00) return true;
  if (parts[0] === 0x2001 && parts[1] === 0) return true;
  return false;
}

export async function assessUrl(url: string, lookup: DnsLookup): Promise<UrlDecision> {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return { ok: false, reason: "URL could not be parsed." };
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return { ok: false, reason: "Only http and https URLs can be fetched." };
  }
  const host = parsed.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (!host || host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || METADATA_HOSTS.has(host)) {
    return { ok: false, reason: "Blocked host." };
  }
  if (isIP(host)) {
    if (isBlockedAddress(host)) return { ok: false, reason: "Blocked address." };
    return { ok: true, addresses: [host] };
  }
  if (!/[a-z]/i.test(host)) return { ok: false, reason: "Blocked address." };
  let answers: Array<{ address: string }> = [];
  try {
    answers = await lookup(host);
  } catch {
    return { ok: false, reason: "DNS lookup failed." };
  }
  if (answers.length === 0) return { ok: false, reason: "DNS lookup failed." };
  if (answers.some((answer) => isBlockedAddress(answer.address))) return { ok: false, reason: "Blocked address." };
  return { ok: true, addresses: answers.map((answer) => answer.address) };
}

export function pinnedDispatcher(addresses: string[]): Agent {
  const records = addresses.map((address) => ({ address, family: address.includes(":") ? 6 : 4 }));
  return new Agent({
    connect: {
      lookup(_hostname, _options, callback) {
        callback(null, records);
      },
    },
  });
}

/** Check the URL and one redirect hop. Connect through the caller's fetcher. */
export function createGuardedFetcher(inner: PageFetcher, lookup: DnsLookup): PageFetcher {
  return {
    async fetch(url: string): Promise<RawResponse> {
      const decision = await assessUrl(url, lookup);
      if (!decision.ok) throw new Error(`Blocked address: ${decision.reason}`);
      const response = await inner.fetch(url);
      const location = response.headers.location ?? response.headers.Location;
      if (response.status >= 300 && response.status < 400 && location) {
        let next = location;
        try {
          next = new URL(location, url).toString();
        } catch {
          throw new Error("Blocked address: redirect URL could not be parsed.");
        }
        const hop = await assessUrl(next, lookup);
        if (!hop.ok) throw new Error(`Blocked address: ${hop.reason}`);
      }
      return response;
    },
  };
}

function embeddedV4Blocked(parts: number[]): boolean {
  const v4 = (hi: number, lo: number) => blockedV4(dottedV4((hi << 16) | lo));
  if (parts.slice(0, 6).every((part) => part === 0)) return true;
  if (parts.slice(0, 5).every((part) => part === 0) && parts[5] === 0xffff) return v4(parts[6]!, parts[7]!);
  if (parts[0] === 0x64 && parts[1] === 0xff9b && parts.slice(2, 6).every((part) => part === 0)) return v4(parts[6]!, parts[7]!);
  if (parts[0] === 0x2002) return v4(parts[1]!, parts[2]!);
  return false;
}

function dottedV4(value: number): string {
  const ip = value >>> 0;
  return `${(ip >>> 24) & 255}.${(ip >>> 16) & 255}.${(ip >>> 8) & 255}.${ip & 255}`;
}

function blockedV4(address: string): boolean {
  const ip = ipv4ToInt(address);
  if (ip === null) return true;
  return (
    inCidr(ip, "0.0.0.0", 8) ||
    inCidr(ip, "10.0.0.0", 8) ||
    inCidr(ip, "127.0.0.0", 8) ||
    inCidr(ip, "169.254.0.0", 16) ||
    inCidr(ip, "172.16.0.0", 12) ||
    inCidr(ip, "192.0.0.0", 24) ||
    inCidr(ip, "192.168.0.0", 16) ||
    inCidr(ip, "100.64.0.0", 10) ||
    inCidr(ip, "192.0.2.0", 24) ||
    inCidr(ip, "198.51.100.0", 24) ||
    inCidr(ip, "203.0.113.0", 24) ||
    inCidr(ip, "198.18.0.0", 15) ||
    inCidr(ip, "224.0.0.0", 4) ||
    inCidr(ip, "240.0.0.0", 4)
  );
}

function ipv4ToInt(address: string): number | null {
  const parts = address.split(".");
  if (parts.length !== 4) return null;
  const nums = parts.map((part) => (/^\d+$/.test(part) ? Number(part) : Number.NaN));
  if (nums.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return null;
  return (((nums[0]! << 24) | (nums[1]! << 16) | (nums[2]! << 8) | nums[3]!) >>> 0);
}

function inCidr(ip: number, base: string, bits: number): boolean {
  const baseInt = ipv4ToInt(base);
  if (baseInt === null) return false;
  const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
  return (ip & mask) === (baseInt & mask);
}

function expandV6(address: string): number[] | null {
  const lower = address.toLowerCase();
  const halves = lower.split("::");
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(":") : [];
  const tail = halves.length === 1 ? [] : halves[1] ? halves[1].split(":") : [];
  if (halves.length === 1 && head.length !== 8) return null;
  const missing = 8 - head.length - tail.length;
  if (missing < 0) return null;
  const parts = halves.length === 1 ? head : [...head, ...Array(missing).fill("0"), ...tail];
  if (parts.length !== 8) return null;
  const nums = parts.map((part) => (part === "" ? Number.NaN : Number.parseInt(part, 16)));
  if (nums.some((part) => !Number.isInteger(part) || part < 0 || part > 0xffff)) return null;
  return nums;
}
