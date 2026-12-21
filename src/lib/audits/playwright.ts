import type { CrawlHit } from "@/lib/audits/types";

/**
 * JS shells are the only pages sent to a browser. The in-process Playwright
 * launch is retired. AUDIT_RENDER selects the PageRenderer port instead.
 */
export type JsRenderer = (url: string) => Promise<string | null>;

export function pageNeedsJsRender(html: string): boolean {
  const withoutScripts = html.replace(/<script[\s\S]*?<\/script>/gi, " ").replace(/<style[\s\S]*?<\/style>/gi, " ");
  const text = withoutScripts.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
  if (text.length >= 200) return false;
  const shell = /id=["'](__next|root|app)["']/i.test(html);
  const asksForJs = /enable javascript|requires javascript|you need to enable javascript/i.test(html);
  return (shell && text.length < 80) || (asksForJs && text.length < 160);
}

export function createPlaywrightRenderer(
  env: NodeJS.ProcessEnv = process.env,
  launch: (() => Promise<unknown>) | undefined = undefined,
): JsRenderer {
  return async () => {
    void env;
    void launch;
    return null;
  };
}

export function renderedHit(hit: CrawlHit, html: string): CrawlHit {
  return { ...hit, body: html, contentType: "text/html; charset=utf-8", jsRendered: true, jsRenderFailed: false, renderState: "rendered", renderReason: null };
}
