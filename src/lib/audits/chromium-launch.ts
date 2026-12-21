import { AUDIT_USER_AGENT } from "@/lib/audits/constants";
import {
  isDownloadResponse,
  resolveBrowserDocument,
  routeBrowserRequest,
  type RenderSession,
} from "@/lib/audits/render-host";
import { RENDER_CALL_BUDGET_MS, RENDER_TIMEOUT_MS, type DeviceProfile, type RenderRequest, type RenderResult } from "@/lib/audits/render";
import type { DnsLookup } from "@/lib/net/ssrf";

/** Chromium must not resolve DNS, open a proxy, or use WebRTC. Allowed bytes come from the pinned fetch. */
export const CHROMIUM_NETWORK_ARGS = [
  "--host-resolver-rules=MAP * ~NOTFOUND",
  "--proxy-server=127.0.0.1:9",
  // Without this, Chromium connects to loopback and link-local directly and skips the dead proxy.
  "--proxy-bypass-list=<-loopback>",
  "--force-webrtc-ip-handling-policy=disable_non_proxied_udp",
  "--webrtc-ip-handling-policy=disable_non_proxied_udp",
];

/** Request interception does not see WebSockets. Block them in the network stack instead. */
export const BLOCKED_SOCKET_URLS = ["ws://*", "wss://*"];

type CdpSession = { send: (method: string, params?: object) => Promise<void> };

type LaunchPage = {
  setUserAgent: (ua: string) => Promise<void>;
  setRequestInterception: (value: boolean) => Promise<void>;
  createCDPSession: () => Promise<CdpSession>;
  on: {
    (event: "request", handler: (request: BrowserRequestLike) => Promise<void> | void): void;
    (event: "popup", handler: (popup: LaunchPage | null) => Promise<void> | void): void;
  };
  goto: (url: string, options: { waitUntil: "domcontentloaded"; timeout: number }) => Promise<{ status: () => number | null } | null>;
  content: () => Promise<string>;
  url: () => string;
};

type LaunchTarget = { type: () => string; page: () => Promise<LaunchPage | null> };

type LaunchBrowser = {
  newPage: () => Promise<LaunchPage>;
  close: () => Promise<void>;
  on: (event: string, handler: (target: LaunchTarget) => Promise<void> | void) => void;
};

type BrowserRequestLike = {
  url: () => string;
  method: () => string;
  headers: () => Record<string, string>;
  abort: (reason?: string) => Promise<void>;
  respond: (response: { status: number; headers: Record<string, string>; body: Buffer }) => Promise<void>;
};

export type ChromiumLaunchDeps = {
  puppeteer?: { default: { launch: (options: { args: string[]; executablePath: string; headless: boolean; defaultViewport: object }) => Promise<LaunchBrowser> } };
  chromium?: { args: string[]; executablePath: () => Promise<string>; setGraphicsMode: boolean };
  lookup?: DnsLookup;
  fetchImpl?: (input: string, init?: RequestInit & { dispatcher?: unknown }) => Promise<Response>;
  /** Wall clock for navigation, the content read, and browser close. Defaults to the render call budget. */
  deadlineMs?: number;
};

/**
 * Browser launch for the render route only. The audit runner calls that route
 * and does not import this module, so the Chromium binary stays out of the crawl function.
 */
export async function launchChromiumSession(
  profile: DeviceProfile,
  request?: RenderRequest,
  deps: ChromiumLaunchDeps = {},
): Promise<RenderSession> {
  const chromium = deps.chromium ?? (await import("@sparticuz/chromium")).default;
  const puppeteer = (deps.puppeteer ?? (await import("puppeteer-core"))) as NonNullable<ChromiumLaunchDeps["puppeteer"]>;
  const lookup: DnsLookup =
    deps.lookup ??
    (async (hostname) => {
      const { lookup: dnsLookup } = await import("node:dns/promises");
      return dnsLookup(hostname, { all: true, verbatim: true });
    });
  chromium.setGraphicsMode = false;
  const deadlineAt = Date.now() + (deps.deadlineMs ?? Math.min(RENDER_CALL_BUDGET_MS, (request?.timeoutMs ?? RENDER_TIMEOUT_MS) + 15_000));
  let browser: LaunchBrowser | null = null;
  let handedOff = false;
  try {
    browser = await puppeteer.default.launch({
      args: [...chromium.args, ...CHROMIUM_NETWORK_ARGS],
      executablePath: await chromium.executablePath(),
      headless: true,
      defaultViewport: {
        width: profile.width,
        height: profile.height,
        deviceScaleFactor: profile.deviceScaleFactor,
        isMobile: profile.isMobile,
        hasTouch: profile.hasTouch,
      },
    });
    const page = await browser.newPage();
    await page.setUserAgent(AUDIT_USER_AGENT);
    await blockWebSockets(page);
    browser.on("targetcreated", (target) => blockTarget(target));
    page.on("popup", (popup) => {
      if (popup && "createCDPSession" in popup) return blockWebSockets(popup);
      return undefined;
    });
    const allowedHost = request?.allowedHost ?? "";
    const timeoutMs = request?.timeoutMs ?? RENDER_TIMEOUT_MS;
    const blockedRequests: RenderResult["blockedRequests"] = [];
    let count = 0;
    const openBrowser = browser;
    if (!openBrowser) throw new Error("Browser did not launch.");
    handedOff = true;
    return {
      onRequest() {
        // Subresource policy is applied on the intercepted request below.
      },
      async goto(url) {
        await page.setRequestInterception(true);
        page.on("request", async (browserRequest) => {
          const slot = count;
          count += 1;
          try {
            const route = await routeBrowserRequest(browserRequest.url(), lookup, slot, {
              allowedHost,
              method: browserRequest.method(),
            });
            if (route.action === "block") {
              blockedRequests.push({ url: browserRequest.url(), reason: route.reason });
              await browserRequest.abort("blockedbyclient");
              return;
            }
            const resolved = await resolveBrowserDocument({
              url: browserRequest.url(),
              headers: browserRequest.headers(),
              addresses: route.addresses,
              lookup,
              allowedHost,
              fetchImpl: deps.fetchImpl,
            });
            if (resolved.blocked) {
              blockedRequests.push(resolved.blocked);
              await browserRequest.abort("blockedbyclient");
              return;
            }
            if (isDownloadResponse(resolved.headers)) {
              blockedRequests.push({ url: browserRequest.url(), reason: "Download blocked." });
              await browserRequest.abort("blockedbyclient");
              return;
            }
            await browserRequest.respond({ status: resolved.status, headers: resolved.headers, body: resolved.body });
          } catch {
            blockedRequests.push({ url: browserRequest.url(), reason: "Pinned fetch failed." });
            await browserRequest.abort("failed").catch(() => undefined);
          }
        });
        const response = await withinDeadline(page.goto(url, { waitUntil: "domcontentloaded", timeout: Math.min(timeoutMs, remainingMs(deadlineAt)) }), deadlineAt, "navigation");
        const html = await withinDeadline(page.content(), deadlineAt, "content read");
        return { status: response?.status() ?? null, html, finalUrl: page.url(), blockedRequests };
      },
      async close() {
        await withinDeadline(openBrowser.close(), deadlineAt, "browser close");
      },
    };
  } finally {
    if (!handedOff) await browser?.close().catch(() => undefined);
  }
}

export async function blockWebSockets(page: { createCDPSession: () => Promise<{ send: (method: string, params?: object) => Promise<void> }> }): Promise<void> {
  const client = await page.createCDPSession();
  await client.send("Network.enable");
  await client.send("Network.setBlockedURLs", { urls: BLOCKED_SOCKET_URLS });
}

async function blockTarget(target: LaunchTarget): Promise<void> {
  try {
    if (target.type() !== "page") return;
    const page = await target.page();
    if (page) await blockWebSockets(page);
  } catch {
    // A target that closed before the block was applied is not a render failure.
  }
}

function remainingMs(deadlineAt: number): number {
  return Math.max(1, deadlineAt - Date.now());
}

async function withinDeadline<T>(work: Promise<T>, deadlineAt: number, label: string): Promise<T> {
  const left = deadlineAt - Date.now();
  if (left <= 0) throw new Error(`Render deadline exceeded during ${label}.`);
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`Render deadline exceeded during ${label}.`)), left);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}
