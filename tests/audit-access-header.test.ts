import { describe, expect, it, vi } from "vitest";
import { AUDIT_ACCESS_HEADER, auditAccessHeader, createHttpFetcher } from "@/lib/audits/fetch";

const token = "s3cret-audit-token-123";

function recorder() {
  const seen: Array<{ url: string; headers: Record<string, string> }> = [];
  const fetchImpl = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    seen.push({ url: String(url), headers: { ...(init?.headers as Record<string, string>) } });
    return new Response("<html></html>", { status: 200, headers: { "content-type": "text/html" } });
  });
  return { seen, fetchImpl: fetchImpl as unknown as typeof fetch };
}

describe("audit access header", () => {
  it("is off unless a long enough token is set", () => {
    expect(auditAccessHeader({}, "acmelaser.com")).toBeNull();
    expect(auditAccessHeader({ AUDIT_ACCESS_TOKEN: "short" }, "acmelaser.com")).toBeNull();
    expect(auditAccessHeader({ AUDIT_ACCESS_TOKEN: token }, "https://www.AcmeLaser.com/")).toEqual({ name: AUDIT_ACCESS_HEADER, value: token, host: "acmelaser.com" });
  });

  it("is sent only to the project's own host", async () => {
    const { seen, fetchImpl } = recorder();
    const fetcher = createHttpFetcher(fetchImpl, undefined, auditAccessHeader({ AUDIT_ACCESS_TOKEN: token }, "acmelaser.com"));
    await fetcher.fetch("https://www.acmelaser.com/");
    await fetcher.fetch("https://acmelaser.com/robots.txt");
    await fetcher.fetch("https://cdn.example.com/x");
    await fetcher.fetch("https://acmelaser.com.evil.example/");
    expect(seen.map((row) => row.headers[AUDIT_ACCESS_HEADER] ?? null)).toEqual([token, token, null, null]);
    expect(seen[0]!.headers["user-agent"]).toContain("SEOPlatformAudit");
  });

  it("adds nothing when no token is configured", async () => {
    const { seen, fetchImpl } = recorder();
    await createHttpFetcher(fetchImpl).fetch("https://acmelaser.com/");
    expect(seen[0]!.headers[AUDIT_ACCESS_HEADER]).toBeUndefined();
  });
});
