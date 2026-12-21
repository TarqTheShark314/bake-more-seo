import { describe, expect, it, vi } from "vitest";
import { renderSignPayload, resetRenderGuards, RENDER_RATE_PER_MINUTE } from "@/lib/audits/render-auth";
import { createSparticuzRenderer, decideBrowserRedirect, decideSubresource, handleRenderRequest, isDownloadResponse, PINNED_BODY_CAP, readPinnedBrowserResponse, resolveBrowserDocument, routeBrowserRequest, type RenderSession } from "@/lib/audits/render-host";
import type { DeviceProfile } from "@/lib/audits/render";

const lookup = async (hostname: string) => {
  if (hostname === "cdn.example") return [{ address: "1.1.1.1" }];
  if (hostname === "evil.example") return [{ address: "127.0.0.1" }];
  return [{ address: "8.8.8.8" }];
};

function request(body: unknown, authorization: string | null) {
  return new Request("https://seo.internal/api/render", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(authorization ? { authorization } : {}),
    },
    body: JSON.stringify(body),
  });
}

const PROJECT_ID = "11111111-1111-4111-8111-111111111111";
const AUTH_SECRET = "a".repeat(40);
const payload = {
  projectId: PROJECT_ID,
  url: "https://shop.example/",
  profile: "desktop" as const,
  timestamp: 1_700_000_000_000,
  timeoutMs: 99_999,
  allowedHost: "evil.example",
};

function signedRequest(body: Record<string, unknown>, signature: string | null) {
  return new Request("https://seo.internal/api/render", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(signature ? { "x-render-signature": signature } : {}),
    },
    body: JSON.stringify(body),
  });
}

describe("sibling render function", () => {
  it("rejects an unsigned request and a schedule bearer before launching", async () => {
    resetRenderGuards();
    const launch = vi.fn();
    const missing = await handleRenderRequest(signedRequest(payload, null), { AUTH_SECRET }, launch, {
      lookupProjectDomain: async () => "shop.example",
      now: () => payload.timestamp,
    });
    expect(missing.status).toBe(401);
    const schedule = await handleRenderRequest(request(payload, "Bearer schedule-secret"), { AUTH_SECRET, SCHEDULE_SECRET: "schedule-secret" }, launch, {
      lookupProjectDomain: async () => "shop.example",
      now: () => payload.timestamp,
    });
    expect(schedule.status).toBe(401);
    expect(launch).not.toHaveBeenCalled();
  });

  it("renders only a signed URL on the project's registered domain and clamps the timeout", async () => {
    resetRenderGuards();
    const launch = vi.fn(async (_profile: unknown, renderRequest?: { allowedHost?: string; timeoutMs?: number }) => ({
      onRequest() {
        return undefined;
      },
      async goto() {
        return { status: 200, html: "<html><body><h1>Rendered</h1></body></html>" };
      },
      async close() {
        return undefined;
      },
      seen: renderRequest,
    }));
    const signature = renderSignPayload({ ...payload, secret: AUTH_SECRET });
    const response = await handleRenderRequest(signedRequest(payload, signature), { AUTH_SECRET }, launch, {
      lookupProjectDomain: async () => "shop.example",
      now: () => payload.timestamp,
      lookup,
    });
    expect(response.status).toBe(200);
    const body = (await response.json()) as { outcome: string };
    expect(body.outcome).toBe("rendered");
    expect(launch).toHaveBeenCalled();
    const launched = launch.mock.calls[0]?.[1] as { allowedHost: string; timeoutMs: number };
    expect(launched.allowedHost).toBe("shop.example");
    expect(launched.timeoutMs).toBe(20_000);
    const offsite = renderSignPayload({ ...payload, url: "https://evil.example/", timestamp: payload.timestamp + 1, secret: AUTH_SECRET });
    const rejected = await handleRenderRequest(
      signedRequest({ ...payload, url: "https://evil.example/", timestamp: payload.timestamp + 1 }, offsite),
      { AUTH_SECRET },
      launch,
      { lookupProjectDomain: async () => "shop.example", now: () => payload.timestamp },
    );
    expect(rejected.status).toBe(403);
  });

  it("rejects a replay and then rate-limits the project", async () => {
    resetRenderGuards();
    const launch = vi.fn(async () => ({
      onRequest() {},
      async goto() {
        return { status: 200, html: "<html></html>" };
      },
      async close() {},
    }));
    const signature = renderSignPayload({ ...payload, secret: AUTH_SECRET });
    const deps = { lookupProjectDomain: async () => "shop.example", now: () => payload.timestamp, lookup };
    const first = await handleRenderRequest(signedRequest(payload, signature), { AUTH_SECRET }, launch, deps);
    expect(first.status).toBe(200);
    const replay = await handleRenderRequest(signedRequest(payload, signature), { AUTH_SECRET }, launch, deps);
    expect(replay.status).toBe(401);
    for (let index = 0; index < RENDER_RATE_PER_MINUTE; index += 1) {
      const timestamp = payload.timestamp + index + 1;
      const next = renderSignPayload({ ...payload, timestamp, secret: AUTH_SECRET });
      await handleRenderRequest(signedRequest({ ...payload, timestamp }, next), { AUTH_SECRET }, launch, deps);
    }
    const overflowStamp = payload.timestamp + RENDER_RATE_PER_MINUTE + 5;
    const overflowSig = renderSignPayload({ ...payload, timestamp: overflowStamp, secret: AUTH_SECRET });
    const limited = await handleRenderRequest(signedRequest({ ...payload, timestamp: overflowStamp }, overflowSig), { AUTH_SECRET }, launch, deps);
    expect(limited.status).toBe(429);
  });

  it("blocks a private or off-host document before launch", async () => {
    const launch = vi.fn();
    const renderer = createSparticuzRenderer({ enabled: true, lookup, launch });
    const privateDocument = await renderer.render({ url: "http://127.0.0.1/", profile: "desktop", timeoutMs: 20_000, allowedHost: "127.0.0.1" });
    const offHost = await renderer.render({ url: "https://evil.example/", profile: "desktop", timeoutMs: 20_000, allowedHost: "shop.example" });
    expect(privateDocument.outcome).toBe("blocked");
    expect(privateDocument.html).toBe("");
    expect(offHost.outcome).toBe("blocked");
    expect(launch).not.toHaveBeenCalled();
  });

  it("blocks a third-party host, a private address, and a form post", async () => {
    expect(await decideSubresource("https://shop.example/app.js", lookup, 0, "shop.example")).toMatchObject({ allow: true });
    expect(await decideSubresource("https://cdn.example/app.js", lookup, 0, "shop.example")).toMatchObject({ allow: false, reason: "Third-party host." });
    expect(await decideSubresource("https://evil.example/app.js", lookup, 0, "shop.example")).toMatchObject({ allow: false });
    expect(await decideSubresource("file:///etc/passwd", lookup, 0)).toMatchObject({ allow: false });
    expect(await decideSubresource("https://shop.example/app.js", lookup, 40, "shop.example")).toMatchObject({ allow: false, reason: "Subresource cap reached." });
    expect(await routeBrowserRequest("https://shop.example/login", lookup, 0, { allowedHost: "shop.example", method: "POST" })).toMatchObject({
      action: "block",
      reason: "Form submission is blocked.",
    });
    expect(await decideBrowserRedirect("https://shop.example/a", "http://127.0.0.1/secret", lookup, "shop.example")).toMatchObject({ action: "block" });
    expect(isDownloadResponse({ "content-disposition": "attachment; filename=file.zip" })).toBe(true);

    const launch = async (_profile: DeviceProfile): Promise<RenderSession> => {
      let check: ((url: string) => Promise<"allow" | "block">) | null = null;
      return {
        onRequest(handler) {
          check = handler;
        },
        async goto() {
          if (check) {
            await check("https://evil.example/app.js");
            await check("https://cdn.example/app.js");
          }
          return { status: 200, html: "<html><body><h1>Rendered</h1></body></html>" };
        },
        async close() {
          return undefined;
        },
      };
    };
    const renderer = createSparticuzRenderer({ enabled: true, lookup, launch });
    const result = await renderer.render({ url: "https://shop.example/", profile: "desktop", timeoutMs: 20_000, allowedHost: "shop.example" });
    expect(result.outcome).toBe("rendered");
    expect(result.blockedRequests.map((item) => item.url)).toEqual(["https://evil.example/app.js", "https://cdn.example/app.js"]);
  });

  it("re-resolves each browser request and fetches only through the pinned addresses", async () => {
    let lookups = 0;
    const lookup = async () => {
      lookups += 1;
      return lookups === 1 ? [{ address: "8.8.8.8" }] : [{ address: "169.254.169.254" }];
    };
    const first = await routeBrowserRequest("https://cdn.example/app.js", lookup, 0);
    expect(first.action).toBe("fetch");
    const rebound = await routeBrowserRequest("https://cdn.example/app.js", lookup, 1);
    expect(rebound).toMatchObject({ action: "block" });

    let dispatcher: unknown;
    const fetched = await readPinnedBrowserResponse(
      "https://shop.example/",
      { method: "GET", headers: { accept: "text/html" } },
      ["8.8.8.8"],
      async (_url, init) => {
        dispatcher = (init as { dispatcher?: { close?: () => Promise<void> } } | undefined)?.dispatcher;
        return new Response("<html>ok</html>", { status: 200, headers: { "content-type": "text/html" } });
      },
    );
    expect(fetched.status).toBe(200);
    expect(fetched.body.toString()).toContain("ok");
    expect(fetched.headers["content-encoding"]).toBeUndefined();
    expect(fetched.headers["content-length"]).toBe(String(fetched.body.length));
    expect(dispatcher).toBeTruthy();
  });

  it("cancels a pinned body once the next chunk would pass the cap", async () => {
    let pulls = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulls += 1;
        controller.enqueue(new Uint8Array(400_000));
      },
    });
    const fetched = await readPinnedBrowserResponse("https://shop.example/", { method: "GET", headers: {} }, ["8.8.8.8"], async () => new Response(stream));
    expect(fetched.body.length).toBe(PINNED_BODY_CAP);
    expect(pulls).toBeLessThan(6);
  });

  it("follows five same-site redirects and does not fetch a private hop", async () => {
    const hops = ["https://shop.example/a", "https://shop.example/b", "https://shop.example/c", "https://shop.example/d", "https://shop.example/e", "https://shop.example/done"];
    const fetched: string[] = [];
    const followed = await resolveBrowserDocument({
      url: hops[0]!,
      headers: {},
      addresses: ["8.8.8.8"],
      lookup,
      allowedHost: "shop.example",
      fetchImpl: async (url) => {
        fetched.push(String(url));
        const index = hops.indexOf(String(url));
        const next = hops[index + 1];
        if (!next) return new Response("<html>done</html>", { status: 200, headers: { "content-encoding": "gzip", "content-length": "2" } });
        return new Response("", { status: 302, headers: { location: next } });
      },
    });
    expect(fetched).toEqual(hops);
    expect(followed.blocked).toBeNull();
    expect(followed.body.toString()).toContain("done");

    const privateFetched: string[] = [];
    const blocked = await resolveBrowserDocument({
      url: "https://shop.example/go",
      headers: {},
      addresses: ["8.8.8.8"],
      lookup,
      allowedHost: "shop.example",
      fetchImpl: async (url) => {
        privateFetched.push(String(url));
        return new Response("", { status: 302, headers: { location: "http://127.0.0.1/secret" } });
      },
    });
    expect(privateFetched).toEqual(["https://shop.example/go"]);
    expect(blocked.blocked).toMatchObject({ reason: expect.stringMatching(/third-party|blocked/i) });
  });
});
