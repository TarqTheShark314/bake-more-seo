import { MAX_BODY } from "@/lib/audits/fetch";
import { authorizeRenderRequest, renderSignPayload } from "@/lib/audits/render-auth";
import { DEVICE_PROFILES, RENDER_CALL_BUDGET_MS, skippedRender, type DeviceProfile, type DeviceProfileId, type PageRenderer, type RenderRequest, type RenderResult } from "@/lib/audits/render";
import { truncation } from "@/lib/audits/truncation";
import { hostKey, sameSite } from "@/lib/audits/url";
import { assessUrl, pinnedDispatcher, type DnsLookup } from "@/lib/net/ssrf";

export const SUBRESOURCE_CAP = 40;
export const MAX_RENDER_REDIRECT_HOPS = 5;
export const PINNED_BODY_CAP = MAX_BODY;
export const DEPLOYMENT_PROTECTION_ERROR = "Render blocked by deployment protection (401).";

export async function decideSubresource(
  url: string,
  lookup: DnsLookup,
  count: number,
  allowedHost?: string,
): Promise<{ allow: boolean; reason: string }> {
  if (count >= SUBRESOURCE_CAP) return { allow: false, reason: "Subresource cap reached." };
  if (allowedHost && !sameSite(url, allowedHost)) return { allow: false, reason: "Third-party host." };
  const decision = await assessUrl(url, lookup);
  if (!decision.ok) return { allow: false, reason: decision.reason };
  return { allow: true, reason: "" };
}

export type RenderSession = {
  goto: (url: string) => Promise<{ status: number | null; html: string; finalUrl?: string; blockedRequests?: RenderResult["blockedRequests"] }>;
  onRequest: (handler: (url: string) => Promise<"allow" | "block">) => void;
  close: () => Promise<void>;
};

export type BrowserRoute = { action: "block"; reason: string } | { action: "fetch"; addresses: string[] };

export type BrowserRequestOptions = { allowedHost?: string; method?: string };

/** Fresh DNS for this browser request. A private or reserved answer is never continued. Forms are not submitted. */
export async function routeBrowserRequest(
  url: string,
  lookup: DnsLookup,
  count: number,
  options: BrowserRequestOptions = {},
): Promise<BrowserRoute> {
  const method = (options.method ?? "GET").toUpperCase();
  if (method !== "GET" && method !== "HEAD") return { action: "block", reason: "Form submission is blocked." };
  if (count >= SUBRESOURCE_CAP) return { action: "block", reason: "Subresource cap reached." };
  let protocol = "";
  try {
    protocol = new URL(url).protocol;
  } catch {
    return { action: "block", reason: "URL could not be parsed." };
  }
  if (protocol !== "http:" && protocol !== "https:") {
    return { action: "block", reason: "WebSocket and non-HTTP requests are blocked." };
  }
  if (options.allowedHost && !sameSite(url, options.allowedHost)) return { action: "block", reason: "Third-party host." };
  const decision = await assessUrl(url, lookup);
  if (!decision.ok) return { action: "block", reason: decision.reason };
  return { action: "fetch", addresses: decision.addresses };
}

export function isDownloadResponse(headers: Record<string, string>): boolean {
  const type = headerValue(headers, "content-type");
  const disposition = headerValue(headers, "content-disposition");
  if (/attachment/i.test(disposition)) return true;
  return /application\/(octet-stream|zip|pdf|x-msdownload|x-apple-diskimage)/i.test(type);
}

/** A redirect is followed only when the next hop is same-site and public. The caller must not request a blocked hop. */
export async function decideBrowserRedirect(
  currentUrl: string,
  location: string,
  lookup: DnsLookup,
  allowedHost: string,
): Promise<BrowserRoute> {
  let next = "";
  try {
    next = new URL(location, currentUrl).toString();
  } catch {
    return { action: "block", reason: "Redirect URL could not be parsed." };
  }
  return routeBrowserRequest(next, lookup, 0, { allowedHost, method: "GET" });
}

function headerValue(headers: Record<string, string>, name: string): string {
  const direct = headers[name] ?? headers[name.toLowerCase()];
  if (direct) return direct;
  const found = Object.entries(headers).find(([key]) => key.toLowerCase() === name.toLowerCase());
  return found?.[1] ?? "";
}

export type PinnedBrowserResponse = { status: number; headers: Record<string, string>; body: Buffer };

/** Drop transport headers that no longer match a decoded, size-capped body. */
export function browserBodyHeaders(headers: Record<string, string>, bodyLength: number): Record<string, string> {
  const next: Record<string, string> = {};
  for (const [key, value] of Object.entries(headers)) {
    const lower = key.toLowerCase();
    if (lower === "content-encoding" || lower === "content-length" || lower === "transfer-encoding") continue;
    next[key] = value;
  }
  next["content-length"] = String(bodyLength);
  return next;
}

/** Fetch the URL through the addresses just resolved. Chromium must not do its own lookup. */
export async function readPinnedBrowserResponse(
  url: string,
  init: { method: string; headers: Record<string, string>; body?: string },
  addresses: string[],
  fetchImpl: (input: string, init?: RequestInit & { dispatcher?: unknown }) => Promise<Response> = fetch,
): Promise<PinnedBrowserResponse> {
  const dispatcher = pinnedDispatcher(addresses);
  try {
    const response = await fetchImpl(url, {
      method: init.method,
      headers: init.headers,
      body: init.method === "GET" || init.method === "HEAD" ? undefined : init.body,
      redirect: "manual",
      cache: "no-store",
      signal: AbortSignal.timeout(12_000),
      dispatcher,
    });
    const headers: Record<string, string> = {};
    response.headers.forEach((value, key) => {
      headers[key] = value;
    });
    const body = await readCappedBody(response, PINNED_BODY_CAP);
    return { status: response.status, headers: browserBodyHeaders(headers, body.length), body };
  } finally {
    await dispatcher.close();
  }
}

/** Read until the cap, then cancel the stream so the rest is not downloaded. */
export async function readCappedBody(response: Response, cap: number): Promise<Buffer> {
  const stream = response.body;
  if (!stream) {
    const raw = Buffer.from(await response.arrayBuffer());
    return raw.length > cap ? raw.subarray(0, cap) : raw;
  }
  const reader = stream.getReader();
  const chunks: Buffer[] = [];
  let total = 0;
  try {
    while (total < cap) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;
      if (total + value.byteLength > cap) {
        chunks.push(Buffer.from(value.subarray(0, cap - total)));
        total = cap;
        await reader.cancel().catch(() => undefined);
        break;
      }
      chunks.push(Buffer.from(value));
      total += value.byteLength;
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks, total);
}

/** Follow at most five same-site public redirects. A blocked hop is not fetched. */
export async function resolveBrowserDocument(input: {
  url: string;
  headers: Record<string, string>;
  addresses: string[];
  lookup: DnsLookup;
  allowedHost: string;
  fetchImpl?: (input: string, init?: RequestInit & { dispatcher?: unknown }) => Promise<Response>;
}): Promise<{ status: number; headers: Record<string, string>; body: Buffer; blocked: { url: string; reason: string } | null; fetched: string[] }> {
  let current = input.url;
  let addresses = input.addresses;
  const fetched: string[] = [];
  for (let hop = 0; hop <= MAX_RENDER_REDIRECT_HOPS; hop += 1) {
    fetched.push(current);
    const pinned = await readPinnedBrowserResponse(current, { method: "GET", headers: input.headers }, addresses, input.fetchImpl);
    if (pinned.status < 300 || pinned.status >= 400) {
      if (isDownloadResponse(pinned.headers)) {
        return { status: pinned.status, headers: pinned.headers, body: Buffer.alloc(0), blocked: { url: current, reason: "Download blocked." }, fetched };
      }
      return { ...pinned, blocked: null, fetched };
    }
    const location = headerValue(pinned.headers, "location");
    if (hop === MAX_RENDER_REDIRECT_HOPS || !location) {
      return {
        status: pinned.status,
        headers: pinned.headers,
        body: Buffer.alloc(0),
        blocked: { url: current, reason: location ? "Too many redirects." : "Redirect was missing a location." },
        fetched,
      };
    }
    const decision = await decideBrowserRedirect(current, location, input.lookup, input.allowedHost);
    if (decision.action === "block") {
      return { status: pinned.status, headers: pinned.headers, body: Buffer.alloc(0), blocked: { url: current, reason: decision.reason }, fetched };
    }
    current = new URL(location, current).toString();
    addresses = decision.addresses;
  }
  return { status: 0, headers: {}, body: Buffer.alloc(0), blocked: { url: current, reason: "Too many redirects." }, fetched };
}

export function createSparticuzRenderer(options: {
  enabled: boolean;
  lookup: DnsLookup;
  launch?: (profile: DeviceProfile, request?: RenderRequest) => Promise<RenderSession>;
}): PageRenderer {
  return {
    async render(request) {
      if (!options.enabled) return skippedRender(request);
      const launch = options.launch;
      if (!launch) return { ...skippedRender(request, "Browser launch is not configured."), outcome: "error" };
      const started = Date.now();
      const documentBlock = await documentBlockReason(request, options.lookup);
      if (documentBlock) return blockedResult(request, documentBlock, started);
      let session: RenderSession | null = null;
      try {
        session = await launch(DEVICE_PROFILES[request.profile], request);
        const blockedRequests: RenderResult["blockedRequests"] = [];
        let count = 0;
        session.onRequest(async (url) => {
          const slot = count;
          count += 1;
          const decision = await decideSubresource(url, options.lookup, slot, request.allowedHost);
          if (!decision.allow) {
            blockedRequests.push({ url, reason: decision.reason });
            return "block";
          }
          return "allow";
        });
        const loaded = await session.goto(request.url);
        blockedRequests.push(...(loaded.blockedRequests ?? []));
        const finalUrl = loaded.finalUrl || request.url;
        const finalBlock = await documentBlockReason({ ...request, url: finalUrl }, options.lookup);
        if (finalBlock) return blockedResult(request, finalBlock, started);
        const htmlBytes = Buffer.byteLength(loaded.html);
        const truncated = htmlBytes > MAX_BODY;
        const stored = truncated ? Buffer.from(loaded.html).subarray(0, MAX_BODY).toString("utf8") : loaded.html;
        const storedBytes = Buffer.byteLength(stored);
        const byteCut = truncation("render_bytes", MAX_BODY, htmlBytes, storedBytes, finalUrl);
        return {
          outcome: "rendered",
          profile: request.profile,
          requestedUrl: request.url,
          finalUrl,
          status: loaded.status,
          html: stored,
          htmlBytes,
          storedBytes,
          truncated,
          truncations: byteCut ? [byteCut] : [],
          blockedRequests,
          error: null,
          durationMs: Date.now() - started,
        };
      } catch (error) {
        const message = error instanceof Error ? error.message : "Render failed.";
        return { ...skippedRender(request, message), outcome: "error", durationMs: Date.now() - started };
      } finally {
        await session?.close();
      }
    },
  };
}

async function documentBlockReason(request: RenderRequest, lookup: DnsLookup): Promise<string | null> {
  const decision = await assessUrl(request.url, lookup);
  if (!decision.ok) return decision.reason;
  try {
    if (hostKey(new URL(request.url).hostname) !== hostKey(request.allowedHost)) return "Off-host document.";
  } catch {
    return "URL could not be parsed.";
  }
  return null;
}

function blockedResult(request: RenderRequest, reason: string, started: number): RenderResult {
  return {
    outcome: "blocked",
    profile: request.profile,
    requestedUrl: request.url,
    finalUrl: request.url,
    status: null,
    html: "",
    htmlBytes: 0,
    storedBytes: 0,
    truncated: false,
    truncations: [],
    blockedRequests: [],
    error: reason,
    durationMs: Date.now() - started,
  };
}

export function renderEndpoint(env: NodeJS.ProcessEnv): string | null {
  const explicit = env.AUDIT_RENDER_URL?.trim();
  if (explicit) return explicit;
  const host = env.VERCEL_URL?.trim();
  if (!host) return null;
  return `https://${host}/api/render`;
}

export function createRemoteRenderer(env: NodeJS.ProcessEnv, fetchImpl: typeof fetch = fetch): PageRenderer | null {
  const endpoint = renderEndpoint(env);
  if (!endpoint) return null;
  return {
    async render(request) {
      const secret = env.AUTH_SECRET?.trim() ?? "";
      if (secret.length < 32 || !request.projectId) {
        return skippedRender(request, "Render signing is disabled until AUTH_SECRET is set.");
      }
      const timestamp = Date.now();
      const signature = renderSignPayload({
        projectId: request.projectId,
        url: request.url,
        profile: request.profile,
        timestamp,
        secret,
      });
      try {
        const response = await fetchImpl(endpoint, {
          method: "POST",
          headers: { "content-type": "application/json", "x-render-signature": signature },
          body: JSON.stringify({
            projectId: request.projectId,
            url: request.url,
            profile: request.profile,
            timestamp,
            timeoutMs: request.timeoutMs,
          }),
          signal: AbortSignal.timeout(RENDER_CALL_BUDGET_MS),
        });
        if (response.status === 401) {
          const text = await response.text();
          if (!text.trim().startsWith("{")) {
            return { ...skippedRender(request, DEPLOYMENT_PROTECTION_ERROR), outcome: "blocked" };
          }
          let message = "Render request was rejected.";
          try {
            const parsed = JSON.parse(text) as { error?: string };
            if (parsed.error) message = parsed.error;
          } catch {
            message = DEPLOYMENT_PROTECTION_ERROR;
          }
          return { ...skippedRender(request, message), outcome: "blocked" };
        }
        const body = (await response.json()) as RenderResult;
        if (!body || typeof body !== "object" || !("outcome" in body)) {
          return { ...skippedRender(request, "Render service returned an unreadable result."), outcome: "error" };
        }
        return body;
      } catch (error) {
        const message = error instanceof Error ? error.message : "Render failed.";
        return { ...skippedRender(request, message), outcome: "error" };
      }
    },
  };
}

export type RenderHandlerDeps = {
  lookupProjectDomain: (projectId: string) => Promise<string | null>;
  now?: () => number;
  lookup?: DnsLookup;
};

export async function handleRenderRequest(
  request: Request,
  env: NodeJS.ProcessEnv,
  launch?: (profile: DeviceProfile, renderRequest?: RenderRequest) => Promise<RenderSession>,
  deps?: RenderHandlerDeps,
): Promise<Response> {
  let body: unknown = null;
  try {
    body = await request.json();
  } catch {
    return Response.json({ ok: false, error: "Body must be JSON." }, { status: 400 });
  }
  const auth = authorizeRenderRequest({
    env,
    signature: request.headers.get("x-render-signature"),
    body,
    now: deps?.now?.() ?? Date.now(),
  });
  if (!auth.ok) return Response.json({ ok: false, error: auth.error }, { status: auth.status });
  const domain = await deps?.lookupProjectDomain(auth.payload.projectId);
  if (!domain) return Response.json({ ok: false, error: "Project was not found." }, { status: 404 });
  if (!sameSite(auth.payload.url, domain)) {
    return Response.json({ ok: false, error: "URL is not on the project's registered domain." }, { status: 403 });
  }
  const renderRequest: RenderRequest = {
    url: auth.payload.url,
    profile: auth.payload.profile,
    timeoutMs: auth.timeoutMs,
    allowedHost: domain,
    projectId: auth.payload.projectId,
  };
  const renderer = createSparticuzRenderer({
    enabled: true,
    lookup:
      deps?.lookup ??
      (async (hostname) => {
        const { lookup } = await import("node:dns/promises");
        return lookup(hostname, { all: true, verbatim: true });
      }),
    launch,
  });
  const result = await renderer.render(renderRequest);
  return Response.json(result);
}

export function isDeviceProfile(value: string): value is DeviceProfileId {
  return value === "desktop" || value === "mobile";
}
