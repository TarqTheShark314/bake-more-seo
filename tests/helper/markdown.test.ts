import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { HelperMessage } from "@/components/helper/HelperMarkdown";

function html(role: "user" | "helper", text: string) {
  return renderToStaticMarkup(createElement(HelperMessage, { role, text }));
}

describe("helper assistant markdown", () => {
  it("renders bold, italics, inline code, and leaves user text plain", () => {
    const assistant = html("helper", "The crawl is **complete** and *saved*. Run `audit` on project_id.");
    expect(assistant).toContain("<strong>complete</strong>");
    expect(assistant).toContain("<em>saved</em>");
    expect(assistant).toContain("<code");
    expect(assistant).toContain(">audit</code>");
    expect(assistant).toContain("project_id");
    expect(assistant).not.toContain("**complete**");
    expect(assistant).not.toContain("*saved*");

    const user = html("user", "The crawl is **complete** and [Audit](/projects/abc/audit).");
    expect(user).toContain("**complete**");
    expect(user).toContain("[Audit](/projects/abc/audit)");
    expect(user).not.toContain("<strong>");
    expect(user).not.toContain("<a ");
  });

  it("turns line and inline bullet lists into a list", () => {
    const lines = html("helper", "Next:\n- Open the audit\n- Check keywords");
    expect(lines).toContain("<ul");
    expect(lines).toContain("<li>Open the audit</li>");
    expect(lines).toContain("<li>Check keywords</li>");
    expect(lines).not.toContain("- Open");

    const inline = html("helper", "The crawl is **complete**. - [Audit](/projects/abc/audit) - [Keywords](/projects/abc/keywords)");
    expect(inline).toContain("<strong>complete</strong>");
    expect(inline).toContain("<ul");
    expect(inline).toContain('href="/projects/abc/audit"');
    expect(inline).toContain('href="/projects/abc/keywords"');
    expect(inline).not.toContain(">- ");
    expect(inline).not.toContain('target="_blank"');
  });

  it("opens external links in a new tab and does not emit raw HTML or unsafe URLs", () => {
    const external = html("helper", "See [Docs](https://example.com/guide).");
    expect(external).toContain('href="https://example.com/guide"');
    expect(external).toContain('target="_blank"');
    expect(external).toContain('rel="noopener noreferrer"');

    const hostile = html("helper", '<script>alert(1)</script> <b>no</b> [click](javascript:alert(1)) [img](data:text/html,x)');
    expect(hostile).not.toContain("<script");
    expect(hostile).not.toContain("<b>");
    expect(hostile).toContain("&lt;script&gt;");
    expect(hostile).toContain("&lt;b&gt;");
    expect(hostile).not.toMatch(/href="javascript:/);
    expect(hostile).not.toMatch(/href="data:/);
  });
});
