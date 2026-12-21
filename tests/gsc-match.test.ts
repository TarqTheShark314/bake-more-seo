import { describe, expect, it } from "vitest";
import { normalizeComparableHost, rankGscProperties, registrableDomain } from "@/lib/gsc/match";
import { parseGscProperty } from "@/lib/gsc/property";

describe("Search Console property matching", () => {
  it("normalizes protocol, www, trailing slash, case, and punycode", () => {
    expect(normalizeComparableHost("HTTPS://WWW.Example.com/")).toBe("example.com");
    expect(normalizeComparableHost("example.com.")).toBe("example.com");
    expect(normalizeComparableHost("http://www.example.com:443/menu")).toBe("example.com");
    expect(normalizeComparableHost("sc-domain:WWW.Example.com")).toBe("example.com");
    expect(normalizeComparableHost("https://www.München.de/path")).toBe("xn--mnchen-3ya.de");
    expect(normalizeComparableHost("xn--mnchen-3ya.de")).toBe("xn--mnchen-3ya.de");
    expect(normalizeComparableHost("not a domain")).toBeNull();
    expect(registrableDomain("blog.example.co.uk")).toBe("example.co.uk");
    expect(registrableDomain("blog.example.com")).toBe("example.com");
    expect(parseGscProperty("sc-domain:WWW.München.de")).toBe("sc-domain:xn--mnchen-3ya.de");
  });

  it("ranks the exact domain property, then URL prefixes, and hides other sites", () => {
    const ranked = rankGscProperties("https://www.Example.com/", [
      "https://blog.example.com/a",
      "http://example.com/",
      "https://www.example.com/blog/",
      "sc-domain:example.com",
      "https://example.com/",
      "sc-domain:shop.example.com",
      "https://other.com/",
      "sc-domain:other.com",
      "https://notexample.com/",
    ]);
    expect(ranked.root).toBe("example.com");
    expect(ranked.matched).toEqual([
      "sc-domain:example.com",
      "sc-domain:shop.example.com",
      "https://example.com/",
      "http://example.com/",
      "https://www.example.com/blog/",
      "https://blog.example.com/a",
    ]);
    expect(ranked.other).toEqual(["https://other.com/", "sc-domain:other.com", "https://notexample.com/"]);
    expect(ranked.closest).toEqual([]);
    expect(ranked.preselect).toBe("sc-domain:example.com");
  });

  it("preselects the domain property in an apex, www, and sc-domain trio, otherwise the https apex", () => {
    const trio = rankGscProperties("example.com", [
      "http://example.com/",
      "https://www.example.com/",
      "https://example.com/",
      "sc-domain:example.com",
    ]);
    expect(trio.preselect).toBe("sc-domain:example.com");
    expect(trio.matched).toContain("https://example.com/");
    expect(trio.matched).toContain("https://www.example.com/");
    expect(trio.matched).toContain("http://example.com/");
    expect(trio.other).toEqual([]);

    const urlsOnly = rankGscProperties("example.com", ["http://www.example.com/", "https://www.example.com/", "https://example.com/"]);
    expect(urlsOnly.preselect).toBe("https://example.com/");
  });

  it("shows closest TLD, brand, and subdomain properties instead of the full list", () => {
    const tld = rankGscProperties("example.com", [
      "sc-domain:example.co.uk",
      "https://example.net/",
      "sc-domain:zzzunrelated.io",
      "https://shop.example.org/menu",
    ]);
    expect(tld.matched).toEqual([]);
    expect(tld.preselect).toBeNull();
    expect(tld.closest).toHaveLength(3);
    expect(tld.closest).toEqual(expect.arrayContaining(["sc-domain:example.co.uk", "https://example.net/", "https://shop.example.org/menu"]));
    expect(tld.other).toEqual(["sc-domain:zzzunrelated.io"]);

    const brand = rankGscProperties(
      "riverbendcattlecompany.com",
      ["sc-domain:riverbendcattle.com", "https://river-bend-cattle.com/", "sc-domain:other.io", "https://unrelated.example/"],
      { projectName: "Riverbend Cattle" },
    );
    expect(brand.matched).toEqual([]);
    expect(brand.closest).toContain("sc-domain:riverbendcattle.com");
    expect(brand.closest).toContain("https://river-bend-cattle.com/");
    expect(brand.other).toEqual(expect.arrayContaining(["sc-domain:other.io", "https://unrelated.example/"]));
    expect(brand.closest).not.toContain("sc-domain:other.io");

    const subdomain = rankGscProperties("riverbend.com", ["https://blog.riverbend.co.uk/", "https://shop.riverbend.net/", "sc-domain:other.io"]);
    expect(subdomain.matched).toEqual([]);
    expect(subdomain.closest).toEqual(["https://blog.riverbend.co.uk/", "https://shop.riverbend.net/"]);
    expect(subdomain.other).toEqual(["sc-domain:other.io"]);
  });

  it("preselects the only strong match and keeps subpaths visible but unselected", () => {
    const onlyDomain = rankGscProperties("example.com", ["https://other.com/", "sc-domain:example.com"]);
    expect(onlyDomain.preselect).toBe("sc-domain:example.com");
    expect(onlyDomain.matched).toEqual(["sc-domain:example.com"]);

    const onlyPrefix = rankGscProperties("example.com", ["https://www.Example.com/", "sc-domain:unrelated.example"]);
    expect(onlyPrefix.preselect).toBe("https://www.Example.com/");

    const subpath = rankGscProperties("example.com", ["https://example.com/blog/", "https://other.com/"]);
    expect(subpath.preselect).toBeNull();
    expect(subpath.matched).toEqual(["https://example.com/blog/"]);

    const idn = rankGscProperties("München.de", [
      "sc-domain:xn--mnchen-3ya.de",
      "https://www.xn--mnchen-3ya.de/blog/",
      "sc-domain:other.de",
    ]);
    expect(idn).toMatchObject({
      root: "xn--mnchen-3ya.de",
      matched: ["sc-domain:xn--mnchen-3ya.de", "https://www.xn--mnchen-3ya.de/blog/"],
      other: ["sc-domain:other.de"],
      preselect: "sc-domain:xn--mnchen-3ya.de",
    });

    const uk = rankGscProperties("blog.example.co.uk", [
      "https://example.co.uk/",
      "sc-domain:blog.example.co.uk",
      "https://shop.example.co.uk/menu",
      "sc-domain:other.co.uk",
    ]);
    expect(uk.matched[0]).toBe("sc-domain:blog.example.co.uk");
    expect(uk.matched).toContain("https://example.co.uk/");
    expect(uk.other).toEqual(["sc-domain:other.co.uk"]);
    expect(uk.preselect).toBe("sc-domain:blog.example.co.uk");
  });
});
