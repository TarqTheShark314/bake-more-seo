import { describe, expect, it, vi } from "vitest";
import { BLOCKED_SOCKET_URLS, CHROMIUM_NETWORK_ARGS, launchChromiumSession, type ChromiumLaunchDeps } from "@/lib/audits/chromium-launch";
import { DEVICE_PROFILES } from "@/lib/audits/render";

describe("chromium launch", () => {
  it("keeps loopback behind the proxy and blocks WebSockets on the page, popups, and new targets", async () => {
    const respond = vi.fn();
    const cdpSends: Array<{ method: string; params?: object }> = [];
    const pageListeners = new Map<string, (event: unknown) => void>();
    const targetListeners: Array<(target: { type: () => string; page: () => Promise<unknown> }) => Promise<void> | void> = [];
    const close = vi.fn(async () => undefined);
    const page = {
      setUserAgent: async () => undefined,
      setRequestInterception: async () => undefined,
      createCDPSession: async () => ({
        send: async (method: string, params?: object) => {
          cdpSends.push({ method, params });
        },
      }),
      on: (event: string, handler: (event: unknown) => void) => {
        pageListeners.set(event, handler);
      },
      goto: async () => {
        const requestHandler = pageListeners.get("request");
        await requestHandler?.({
          url: () => "https://shop.example/app.js",
          method: () => "GET",
          headers: () => ({ accept: "*/*" }),
          abort: async () => undefined,
          respond,
        });
        return { status: () => 200 };
      },
      content: async () => "<html><body>Rendered</body></html>",
      url: () => "https://shop.example/",
    };
    const chromium = {
      args: ["--disable-dev-shm-usage"],
      setGraphicsMode: false,
      executablePath: async () => "/chromium",
    };
    const puppeteer = {
      default: {
        launch: vi.fn(async () => ({
          newPage: async () => page,
          on: (event: string, handler: (target: { type: () => string; page: () => Promise<unknown> }) => Promise<void> | void) => {
            if (event === "targetcreated") targetListeners.push(handler);
          },
          close,
        })),
      },
    };
    const session = await launchChromiumSession(
      DEVICE_PROFILES.desktop,
      { url: "https://shop.example/", profile: "desktop", timeoutMs: 5_000, allowedHost: "shop.example" },
      {
        chromium,
        puppeteer: puppeteer as ChromiumLaunchDeps["puppeteer"],
        lookup: async () => [{ address: "8.8.8.8" }],
        fetchImpl: async () => new Response("<html>decoded</html>", { status: 200, headers: { "content-encoding": "gzip", "content-length": "4", "content-type": "text/html" } }),
      },
    );
    const launched = (puppeteer.default.launch.mock.calls as unknown as Array<[{ args: string[] }]>)[0]?.[0];
    expect(launched?.args).toContain("--proxy-bypass-list=<-loopback>");
    for (const flag of CHROMIUM_NETWORK_ARGS) expect(launched?.args).toContain(flag);
    expect(cdpSends).toContainEqual({ method: "Network.setBlockedURLs", params: { urls: BLOCKED_SOCKET_URLS } });

    const popupSends: Array<{ method: string; params?: object }> = [];
    const popup = {
      createCDPSession: async () => ({
        send: async (method: string, params?: object) => {
          popupSends.push({ method, params });
        },
      }),
    };
    pageListeners.get("popup")?.(popup);
    await vi.waitFor(() => expect(popupSends).toContainEqual({ method: "Network.setBlockedURLs", params: { urls: BLOCKED_SOCKET_URLS } }));

    const targetSends: Array<{ method: string; params?: object }> = [];
    await targetListeners[0]?.({
      type: () => "page",
      page: async () => ({
        createCDPSession: async () => ({
          send: async (method: string, params?: object) => {
            targetSends.push({ method, params });
          },
        }),
      }),
    });
    expect(targetSends).toContainEqual({ method: "Network.setBlockedURLs", params: { urls: BLOCKED_SOCKET_URLS } });
    expect(BLOCKED_SOCKET_URLS).toEqual(["ws://*", "wss://*"]);

    await session.goto("https://shop.example/");
    const response = respond.mock.calls[0]?.[0] as { headers: Record<string, string>; body: Buffer };
    expect(response.headers["content-encoding"]).toBeUndefined();
    expect(response.headers["content-length"]).toBe(String(response.body.length));
    await session.close();
  });

  it("stops a hung content read and a hung browser close at the deadline", async () => {
    const chromium = { args: [], setGraphicsMode: false, executablePath: async () => "/chromium" };
    const hung = new Promise<never>(() => undefined);
    const session = await launchChromiumSession(DEVICE_PROFILES.desktop, { url: "https://shop.example/", profile: "desktop", timeoutMs: 5_000, allowedHost: "shop.example" }, {
      deadlineMs: 40,
      chromium,
      puppeteer: {
        default: {
          launch: async () => ({
            newPage: async () => ({
              setUserAgent: async () => undefined,
              setRequestInterception: async () => undefined,
              createCDPSession: async () => ({ send: async () => undefined }),
              on: () => undefined,
              goto: async () => ({ status: () => 200 }),
              content: () => hung,
              url: () => "https://shop.example/",
            }),
            on: () => undefined,
            close: () => hung,
          }),
        },
      } as ChromiumLaunchDeps["puppeteer"],
    });
    await expect(session.goto("https://shop.example/")).rejects.toThrow(/content read/);
    await expect(session.close()).rejects.toThrow(/browser close/);
  });

  it("closes the browser when newPage throws", async () => {
    const failedClose = vi.fn(async () => undefined);
    const chromium = { args: [], setGraphicsMode: false, executablePath: async () => "/chromium" };
    await expect(
      launchChromiumSession(DEVICE_PROFILES.desktop, undefined, {
        chromium,
        puppeteer: {
          default: {
            launch: async () => ({
              newPage: async () => {
                throw new Error("newPage failed");
              },
              on: () => undefined,
              close: failedClose,
            }),
          },
        } as ChromiumLaunchDeps["puppeteer"],
      }),
    ).rejects.toThrow(/newPage failed/);
    expect(failedClose).toHaveBeenCalled();
  });
});