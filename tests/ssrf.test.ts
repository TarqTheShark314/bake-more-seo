import { describe, expect, it } from "vitest";
import type { RawResponse } from "@/lib/audits/fetch";
import { assessUrl, createGuardedFetcher, isBlockedAddress } from "@/lib/net/ssrf";
import type { DnsLookup } from "@/lib/content/fetch-rivals";

function lookup(map: Record<string, string[]>): DnsLookup {
  return async (hostname: string) => {
    const addresses = map[hostname.toLowerCase()];
    if (!addresses) throw new Error(`no such host: ${hostname}`);
    return addresses.map((address) => ({ address }));
  };
}

describe("shared SSRF guard", () => {
  it("blocks private, link-local, metadata, and non-http targets", async () => {
    const dns = lookup({ "shop.example": ["8.8.8.8"], "rebind.example": ["192.168.0.8"] });
    await expect(assessUrl("http://127.0.0.1/", dns)).resolves.toMatchObject({ ok: false });
    await expect(assessUrl("http://169.254.169.254/", dns)).resolves.toMatchObject({ ok: false });
    await expect(assessUrl("http://metadata.google.internal/", dns)).resolves.toMatchObject({ ok: false });
    await expect(assessUrl("http://rebind.example/secret", dns)).resolves.toMatchObject({ ok: false });
    await expect(assessUrl("file:///etc/passwd", dns)).resolves.toMatchObject({ ok: false });
    await expect(assessUrl("http://2130706433/", dns)).resolves.toMatchObject({ ok: false });
    await expect(assessUrl("http://[::ffff:169.254.169.254]/", dns)).resolves.toMatchObject({ ok: false });
    await expect(assessUrl("http://[::]/", dns)).resolves.toMatchObject({ ok: false });
    expect(isBlockedAddress("203.0.113.10")).toBe(true);
    expect(isBlockedAddress("192.0.0.1")).toBe(true);
    expect(isBlockedAddress("192.0.0.8")).toBe(true);
    expect(isBlockedAddress("192.0.2.1")).toBe(true);
    expect(isBlockedAddress("198.51.100.1")).toBe(true);
    expect(isBlockedAddress("198.18.0.1")).toBe(true);
    expect(isBlockedAddress("240.0.0.1")).toBe(true);
    expect(isBlockedAddress("2001:0:0:0:0:0:0:1")).toBe(true);
    expect(isBlockedAddress("8.8.8.8")).toBe(false);
    await expect(assessUrl("https://shop.example/pricing", dns)).resolves.toMatchObject({
      ok: true,
      addresses: ["8.8.8.8"],
    });
  });

  it("checks a redirect target and does not fetch a blocked hop", async () => {
    const seen: string[] = [];
    const fetcher = createGuardedFetcher(
      {
        async fetch(url: string): Promise<RawResponse> {
          seen.push(url);
          if (url === "https://shop.example/go") {
            return { url, status: 302, headers: { location: "http://127.0.0.1/secret" }, body: "" };
          }
          return { url, status: 200, headers: { "content-type": "text/html" }, body: "ok" };
        },
      },
      lookup({ "shop.example": ["8.8.8.8"] }),
    );
    await expect(fetcher.fetch("https://shop.example/go")).rejects.toThrow(/blocked/i);
    expect(seen).toEqual(["https://shop.example/go"]);
  });
});
