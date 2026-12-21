import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { POST as briefReply } from "@/app/api/content/brief-reply/route";
import { POST as helperChat } from "@/app/api/helper/chat/route";
import { POST as helperReply } from "@/app/api/helper/reply/route";
import { POST as mcp } from "@/app/api/mcp/route";
import { POST as render } from "@/app/api/render/route";
import { POST as scheduleAlerts } from "@/app/api/schedule/alerts/route";
import { GET as sharePdf } from "@/app/api/share/reports/[token]/route";
import { SESSION_COOKIE } from "@/lib/auth/constants";
import { EXEMPT_ROUTES, gateRequest, isExemptPath } from "@/lib/auth/policy";
import { proxy } from "@/proxy";
import { applyTestAuthEnv, clearTestAuth } from "./support/auth";

const SAVED = ["SCHEDULE_SECRET", "HELPER_BOT_REPLY_SECRET", "CONTENT_BOT_REPLY_SECRET"] as const;

afterEach(() => {
  clearTestAuth();
});

function restoreEnv(previous: Map<string, string | undefined>) {
  for (const [key, value] of previous) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
}

describe("request gate", () => {
  it("redirects workspace pages and returns 401 for internal APIs when no session cookie is present", () => {
    for (const path of ["/", "/projects/new", "/projects/11111111-1111-1111-1111-111111111111/spend", "/spend", "/alerts"]) {
      expect(gateRequest({ pathname: path, hasSessionCookie: false })).toEqual({ kind: "redirect" });
      const response = proxy(new NextRequest(`https://seo.example.com${path}`));
      expect(response.status).toBe(307);
      expect(response.headers.get("location")).toBe("https://seo.example.com/sign-in");
    }
    for (const path of ["/api/helper/chat", "/api/helper/confirm", "/api/gsc/connect", "/api/projects/abc/audit/issues"]) {
      expect(gateRequest({ pathname: path, hasSessionCookie: false })).toEqual({ kind: "json" });
      const response = proxy(new NextRequest(`https://seo.example.com${path}`));
      expect(response.status).toBe(401);
    }
  });

  it("lets a cookie through the proxy and still treats lookalike paths as private", () => {
    const response = proxy(new NextRequest("https://seo.example.com/spend", { headers: { cookie: `${SESSION_COOKIE}=present` } }));
    expect(response.status).not.toBe(307);
    expect(response.headers.get("location")).toBeNull();
    expect(isExemptPath("/share-secret")).toBe(false);
    expect(isExemptPath("/api/helper/reply-now")).toBe(false);
    expect(isExemptPath("/api/helper/chat")).toBe(false);
    expect(isExemptPath("/api/schedule-extra")).toBe(false);
    expect(isExemptPath("/api/render/extra")).toBe(false);
    expect(isExemptPath("/api/shared")).toBe(false);
  });

  it("keeps exempt routes reachable without an agency session", async () => {
    for (const route of EXEMPT_ROUTES) {
      expect(isExemptPath(route.path)).toBe(true);
      const response = proxy(new NextRequest(`https://seo.example.com${route.path}`));
      expect(response.status, route.path).not.toBe(401);
      expect(response.headers.get("location"), route.path).toBeNull();
    }
    expect(isExemptPath("/share/reports/token")).toBe(true);
    expect(isExemptPath("/api/share/reports/token")).toBe(true);
    expect(isExemptPath("/api/schedule/ranks")).toBe(true);
    expect(isExemptPath("/api/mcp")).toBe(true);

    const previous = new Map(SAVED.map((key) => [key, process.env[key]]));
    for (const key of SAVED) delete process.env[key];
    try {
      const alerts = await scheduleAlerts(new Request("https://seo.example.com/api/schedule/alerts", { method: "POST" }));
      expect(alerts.status).toBe(503);
      expect(await alerts.json()).toEqual({ ok: false, error: "Schedule endpoints are disabled until SCHEDULE_SECRET is set." });

      const helper = await helperReply(new Request("https://seo.example.com/api/helper/reply", { method: "POST", body: "{}" }));
      expect(helper.status).toBe(503);
      expect((await helper.json()).error).toBe("Helper reply is disabled until HELPER_BOT_REPLY_SECRET is set.");

      const brief = await briefReply(new Request("https://seo.example.com/api/content/brief-reply", { method: "POST", body: "{}" }));
      expect(brief.status).toBe(503);
      expect((await brief.json()).error).toBe("Content brief reply is disabled until CONTENT_BOT_REPLY_SECRET is set.");

      const mcpResponse = await mcp(new Request("https://seo.example.com/api/mcp", { method: "POST", body: "{}" }));
      expect(mcpResponse.status).toBe(503);
      expect((await mcpResponse.json()).error).toBe("MCP is disabled until SCHEDULE_SECRET is set.");

      const rendered = await render(new Request("https://seo.example.com/api/render", { method: "POST", body: "{}" }));
      expect(rendered.status).toBe(503);
      expect((await rendered.json()).error).toBe("Render signing is disabled until AUTH_SECRET is set.");

      const pdf = await sharePdf(new Request("https://seo.example.com/api/share/reports/nope"), { params: Promise.resolve({ token: "nope" }) });
      expect(pdf.status).toBe(404);
      expect(pdf.headers.get("cache-control")).toBe("private, no-store");
    } finally {
      restoreEnv(previous);
    }
  });

  it("rejects an internal API on the server when the cookie is missing or the auth env is missing", async () => {
    const anonymous = await helperChat(
      new Request("https://seo.example.com/api/helper/chat", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ sessionId: "s", message: "hi", path: "/" }),
      }),
    );
    expect(anonymous.status).toBe(401);
    expect(await anonymous.json()).toEqual({ ok: false, error: "Sign in required." });

    const matcher = readFileSync("src/proxy.ts", "utf8");
    expect(matcher).toContain("brand/");
    expect(matcher).toContain("manifest.webmanifest");
    expect(matcher).toContain("icon.png");
    expect(matcher).toContain("apple-icon");
    const icon = proxy(new NextRequest("https://preview.vercel.app/icon.png"));
    expect(icon.status).not.toBe(307);
    expect(icon.headers.get("location")).toBeNull();
    applyTestAuthEnv();
    const spend = proxy(new NextRequest("https://preview.vercel.app/spend?range=month", {
      headers: { host: "preview.vercel.app", "x-forwarded-host": "preview.vercel.app" },
    }));
    expect(spend.status).toBe(307);
    expect(spend.headers.get("location")).toBe("https://seo.example.com/spend?range=month");
    const share = proxy(new NextRequest("https://preview.vercel.app/share/reports/abcdefghijklmnop", {
      headers: { "x-forwarded-host": "preview.vercel.app" },
    }));
    expect(share.headers.get("location")).toBeNull();
    expect(share.headers.get("cache-control")).toBe("private, no-store");
    const sharePdfGate = proxy(new NextRequest("https://seo.example.com/api/share/reports/abcdefghijklmnop"));
    expect(sharePdfGate.headers.get("cache-control")).toBe("private, no-store");
    const headersConfig = readFileSync("next.config.ts", "utf8");
    expect(headersConfig).toContain('source: "/share/:path*"');
    expect(headersConfig).toContain('value: "private, no-store"');
    const layout = readFileSync("src/app/(workspace)/layout.tsx", "utf8");
    expect(layout.indexOf("await requireUser()")).toBeLessThan(layout.indexOf("stores.projects.list"));
  });
});
