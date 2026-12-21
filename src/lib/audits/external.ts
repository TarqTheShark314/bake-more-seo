import { AUDIT_USER_AGENT } from "@/lib/audits/constants";
import { requestUrl } from "@/lib/audits/url";
import { assessUrl, nodeLookup, pinnedDispatcher, type DnsLookup } from "@/lib/net/ssrf";

/** Unique off-site URLs probed after a crawl. Kept small so a long crawl still has its save buffer. */
export const EXTERNAL_LINK_CHECK_CAP = 16;
/** Wall-clock spent on external probes. They run only when at least this long remains before the save buffer. */
export const EXTERNAL_LINK_BUDGET_MS = 8_000;
export const EXTERNAL_LINK_TIMEOUT_MS = 1_500;

export type ExternalProbeResult = { status: number; location: string | null };
export type ExternalProbe = (url: string, method: "HEAD" | "GET") => Promise<ExternalProbeResult>;

/**
 * 404/410 and 5xx are broken. 403 is a crawler block, not a dead link
 * (Semrush sees hundreds of those on some sites). 503/429 are rate limits.
 */
export function isBrokenExternalStatus(status: number): boolean {
  if (status === 404 || status === 410) return true;
  return status >= 500 && status !== 503;
}

export async function checkExternalLinks(input: {
  urls: string[];
  probe: ExternalProbe;
  cap?: number;
  budgetMs?: number;
  deadlineMs: number | null;
  now: () => number;
  minRemainingMs?: number;
}): Promise<Set<string>> {
  const broken = new Set<string>();
  const cap = input.cap ?? EXTERNAL_LINK_CHECK_CAP;
  const budgetMs = input.budgetMs ?? EXTERNAL_LINK_BUDGET_MS;
  const minRemaining = input.minRemainingMs ?? budgetMs;
  if (input.deadlineMs !== null && input.deadlineMs - input.now() < minRemaining) return broken;

  const started = input.now();
  const unique: string[] = [];
  const seen = new Set<string>();
  for (const url of input.urls) {
    if (seen.has(url)) continue;
    seen.add(url);
    unique.push(url);
    if (unique.length >= cap) break;
  }

  for (const url of unique) {
    if (input.now() - started >= budgetMs) break;
    if (input.deadlineMs !== null && input.deadlineMs - input.now() < EXTERNAL_LINK_TIMEOUT_MS) break;
    const status = await followStatus(url, input.probe, 0);
    if (status !== null && isBrokenExternalStatus(status)) broken.add(url);
  }
  return broken;
}

export function httpExternalProbe(fetchImpl: typeof fetch = fetch, lookup: DnsLookup = nodeLookup): ExternalProbe {
  return async (url, method) => {
    const decision = await assessUrl(url, lookup);
    if (!decision.ok) throw new Error(decision.reason);
    const dispatcher = pinnedDispatcher(decision.addresses);
    try {
      const response = await fetchImpl(url, {
        method,
        redirect: "manual",
        headers: { "user-agent": AUDIT_USER_AGENT, accept: "*/*" },
        signal: AbortSignal.timeout(EXTERNAL_LINK_TIMEOUT_MS),
        dispatcher,
      } as RequestInit & { dispatcher: unknown });
      if (method === "GET") await response.body?.cancel().catch(() => undefined);
      return { status: response.status, location: response.headers.get("location") };
    } finally {
      await dispatcher.close();
    }
  };
}

async function followStatus(url: string, probe: ExternalProbe, hop: number): Promise<number | null> {
  let result: ExternalProbeResult;
  try {
    result = await probe(url, "HEAD");
  } catch {
    return null;
  }
  if (result.status === 405 || result.status === 501) {
    try {
      result = await probe(url, "GET");
    } catch {
      return null;
    }
  }
  if (result.status >= 300 && result.status < 400 && result.location && hop < 2) {
    const next = requestUrl(result.location, url);
    if (next) return followStatus(next, probe, hop + 1);
  }
  if (result.status <= 0) return null;
  return result.status;
}
