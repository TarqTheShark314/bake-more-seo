import { AUDIT_USER_AGENT } from "@/lib/audits/constants";
import { assessUrl, nodeLookup, pinnedDispatcher, type DnsLookup } from "@/lib/net/ssrf";

export type RawResponse = {
  url: string;
  status: number;
  headers: Record<string, string>;
  body: string;
  /** Byte length before the cap. Absent on fixture fetchers. */
  bodyBytes?: number;
  truncated?: boolean;
};

export interface PageFetcher {
  fetch(url: string): Promise<RawResponse>;
}

export const MAX_BODY = 1_000_000;

/** Header name a client's firewall can match to let the audit crawler through. */
export const AUDIT_ACCESS_HEADER = "x-bmp-audit";

export type AccessHeader = { name: string; value: string; host: string };

/**
 * Secret header for sites whose bot protection blocks cloud traffic (Cloudflare and similar).
 * Set AUDIT_ACCESS_TOKEN (16+ characters) and give the client a firewall skip rule that matches it.
 * It is only ever sent to the project's own host and its www form.
 */
export function auditAccessHeader(env: Record<string, string | undefined>, domain: string): AccessHeader | null {
  const value = env.AUDIT_ACCESS_TOKEN?.trim() ?? "";
  if (value.length < 16) return null;
  const host = domain.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "").replace(/^www\./, "");
  return host ? { name: AUDIT_ACCESS_HEADER, value, host } : null;
}

function accessFor(url: string, access: AccessHeader | null | undefined): Record<string, string> {
  if (!access) return {};
  let host: string;
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return {};
  }
  return host === access.host || host === `www.${access.host}` ? { [access.name]: access.value } : {};
}

export function createHttpFetcher(fetchImpl: typeof fetch = fetch, lookup?: DnsLookup, access?: AccessHeader | null): PageFetcher {
  return {
    async fetch(url: string): Promise<RawResponse> {
      let dispatcher: ReturnType<typeof pinnedDispatcher> | undefined;
      if (lookup) {
        const decision = await assessUrl(url, lookup);
        if (!decision.ok) throw new Error(`Blocked address: ${decision.reason}`);
        dispatcher = pinnedDispatcher(decision.addresses);
      }
      const response = await fetchImpl(url, {
        redirect: "manual",
        headers: {
          "user-agent": AUDIT_USER_AGENT,
          ...accessFor(url, access),
          accept: "text/html,application/xhtml+xml,application/xml;q=0.9,text/plain;q=0.8,*/*;q=0.5",
        },
        signal: AbortSignal.timeout(12_000),
        ...(dispatcher ? { dispatcher } : {}),
      });
      const buffer = await response.arrayBuffer();
      const truncated = buffer.byteLength > MAX_BODY;
      const sliced = truncated ? buffer.slice(0, MAX_BODY) : buffer;
      const headers: Record<string, string> = {};
      response.headers.forEach((value, key) => {
        headers[key.toLowerCase()] = value;
      });
      if (lookup) {
        const location = headers.location;
        if (response.status >= 300 && response.status < 400 && location) {
          const hop = await assessUrl(new URL(location, url).toString(), lookup);
          if (!hop.ok) throw new Error(`Blocked address: ${hop.reason}`);
        }
      }
      return {
        url,
        status: response.status,
        headers,
        body: new TextDecoder("utf-8", { fatal: false }).decode(sliced),
        bodyBytes: buffer.byteLength,
        truncated,
      };
    },
  };
}

/** Live audit fetcher. Checks DNS, pins the connection, and refuses a private redirect. */
export function createLiveFetcher(fetchImpl: typeof fetch = fetch, lookup: DnsLookup = nodeLookup, access?: AccessHeader | null): PageFetcher {
  return createHttpFetcher(fetchImpl, lookup, access);
}
