import { afterEach, describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { canonicalHostRedirect, canonicalRedirectForHeaders, isNonCanonicalAlias } from "@/lib/auth/policy";
import { proxy } from "@/proxy";
import { applyTestAuthEnv, clearTestAuth } from "./support/auth";

const ROSY = "https://seo-platform-rosy.vercel.app";

describe("canonical host", () => {
  afterEach(() => {
    clearTestAuth();
  });

  it("sends bmp16 and git-main sign-in to rosy and leaves rosy in place", () => {
    expect(isNonCanonicalAlias("seo-platform-bmp16.vercel.app")).toBe(true);
    expect(isNonCanonicalAlias("seo-platform-git-main-bmp16.vercel.app")).toBe(true);
    expect(isNonCanonicalAlias("SEO-PLATFORM-BMP16.vercel.app:443")).toBe(true);
    expect(isNonCanonicalAlias("seo-platform-rosy.vercel.app")).toBe(false);

    expect(redirectHost("seo-platform-bmp16.vercel.app", "/sign-in", "?error=email-disabled")).toBe(
      `${ROSY}/sign-in?error=email-disabled`,
    );
    expect(redirectHost("seo-platform-git-main-bmp16.vercel.app", "/auth/verify", "?token=abc")).toBe(`${ROSY}/auth/verify?token=abc`);
    expect(redirectHost("seo-platform-rosy.vercel.app", "/sign-in")).toBeNull();
  });

  it("does not loop when one header is already the canonical host and the other is a deployment url", () => {
    expect(
      canonicalHostRedirect({
        pathname: "/sign-in",
        host: "seo-platform-rosy.vercel.app",
        forwardedHost: "seo-platform-abc123-bmp16.vercel.app",
        hostHeader: "seo-platform-rosy.vercel.app",
        authUrl: ROSY,
      }),
    ).toBeNull();
    expect(
      canonicalHostRedirect({
        pathname: "/",
        host: "seo-platform-bmp16.vercel.app",
        forwardedHost: "seo-platform-bmp16.vercel.app",
        hostHeader: "seo-platform-rosy.vercel.app",
        authUrl: ROSY,
      }),
    ).toBe(`${ROSY}/`);
  });

  it("redirects a POST off an alias with 303 and does not set a session cookie", () => {
    applyTestAuthEnv();
    process.env.AUTH_URL = ROSY;
    const response = proxy(
      new NextRequest("https://seo-platform-bmp16.vercel.app/sign-in", {
        method: "POST",
        headers: {
          host: "seo-platform-bmp16.vercel.app",
          "x-forwarded-host": "seo-platform-bmp16.vercel.app",
          origin: "https://seo-platform-bmp16.vercel.app",
          cookie: "bmp_session=present",
        },
      }),
    );
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe(`${ROSY}/sign-in`);
    expect(response.headers.get("set-cookie")).toBeNull();

    const home = proxy(
      new NextRequest(`${ROSY}/`, {
        headers: {
          host: "seo-platform-rosy.vercel.app",
          "x-forwarded-host": "seo-platform-abc123-bmp16.vercel.app",
          cookie: "bmp_session=present",
        },
      }),
    );
    expect(home.status).not.toBe(303);
    expect(home.headers.get("location")).toBeNull();
  });
});

function redirectHost(host: string, pathname: string, search = ""): string | null {
  return canonicalRedirectForHeaders({
    pathname,
    search,
    authUrl: ROSY,
    headerStore: {
      get(name: string) {
        if (name === "host" || name === "x-forwarded-host") return host;
        return null;
      },
    },
  });
}
