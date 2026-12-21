import { RENDER_CALL_BUDGET_MS, RENDER_TIMEOUT_MS, type DeviceProfileId, type PageRenderer } from "@/lib/audits/render";
import { renderedHit, type JsRenderer } from "@/lib/audits/playwright";
import type { CrawlHit, RenderState } from "@/lib/audits/types";
import { canonicalizeUrl } from "@/lib/audits/url";

export const RENDER_CAP_PER_RUN = 4;

export function deriveRenderState(hit: Pick<CrawlHit, "renderState" | "jsRendered" | "jsRenderFailed">): RenderState {
  if (hit.renderState) return hit.renderState;
  if (hit.jsRendered) return "rendered";
  if (hit.jsRenderFailed) return "raw";
  return "not_needed";
}

export async function renderCrawlPage(input: {
  hit: CrawlHit;
  needsJs: boolean;
  renderCap: number;
  rendersUsed: number;
  renderedCache: Set<string>;
  profiles: DeviceProfileId[];
  pageRenderer?: PageRenderer;
  renderer: JsRenderer;
  allowedHost: string;
  projectId?: string;
  deadline: number | null;
  now: () => number;
  renderQueue: string[];
}): Promise<{ hit: CrawlHit; rendersUsed: number }> {
  const key = canonicalizeUrl(input.hit.finalUrl);
  if (key && input.renderedCache.has(key)) {
    const alreadyRendered = input.hit.renderState === "rendered" && input.hit.jsRendered && input.hit.body.length > 0 && input.hit.rawBody !== undefined && input.hit.rawBody !== input.hit.body;
    if (alreadyRendered) {
      return {
        hit: { ...input.hit, renderState: "rendered", jsRendered: true, jsRenderFailed: false, renderReason: null },
        rendersUsed: input.rendersUsed,
      };
    }
    return {
      hit: unrendered(input.hit, input.needsJs, "raw", input.needsJs ? "This URL was already rendered in this crawl. The raw HTML is not marked rendered." : null),
      rendersUsed: input.rendersUsed,
    };
  }
  if (input.rendersUsed >= input.renderCap) {
    if (input.needsJs) input.renderQueue.push(input.hit.finalUrl);
    return {
      hit: unrendered(input.hit, input.needsJs, "raw", `Render cap of ${input.renderCap} was reached. This JavaScript shell was not rendered.`),
      rendersUsed: input.rendersUsed,
    };
  }

  const rawBody = input.hit.body;
  if (input.pageRenderer && input.profiles.length > 0) {
    const renderedPages: Array<{ profile: "desktop" | "mobile"; html: string }> = [];
    let desktopHtml: string | null = null;
    let rendersUsed = input.rendersUsed;
    let attempted = false;
    let failed = false;
    let failure = "Rendering failed.";
    for (const profile of input.profiles) {
      if (rendersUsed >= input.renderCap) break;
      if (input.deadline !== null && input.now() + RENDER_CALL_BUDGET_MS > input.deadline) {
        input.renderQueue.push(input.hit.finalUrl);
        break;
      }
      attempted = true;
      rendersUsed += 1;
      const result = await input.pageRenderer.render({
        url: input.hit.finalUrl,
        profile,
        timeoutMs: RENDER_TIMEOUT_MS,
        allowedHost: input.allowedHost,
        projectId: input.projectId,
      });
      if (result.outcome === "rendered" && result.html) {
        renderedPages.push({ profile, html: result.html });
        if (profile === "desktop" || desktopHtml === null) desktopHtml = result.html;
        if (key) input.renderedCache.add(key);
      } else if (result.outcome === "error" || result.outcome === "blocked") {
        failed = true;
        failure = result.error ?? failure;
      }
    }
    if (desktopHtml !== null) {
      return {
        hit: renderedHit(
          { ...input.hit, rawBody, renderProfile: renderedPages[0]?.profile ?? "desktop", renderedPages, renderState: "rendered", renderReason: null },
          desktopHtml,
        ),
        rendersUsed,
      };
    }
    if (!attempted) {
      return {
        hit: unrendered(input.hit, input.needsJs, "raw", "The time budget ran out before this JavaScript shell could be rendered."),
        rendersUsed,
      };
    }
    return {
      hit: unrendered(input.hit, input.needsJs, failed ? "render_failed" : "raw", failed ? failure : null),
      rendersUsed,
    };
  }

  if (!input.needsJs) {
    return { hit: { ...input.hit, renderState: "not_needed" }, rendersUsed: input.rendersUsed };
  }
  const rendered = await input.renderer(input.hit.finalUrl);
  if (key && rendered) input.renderedCache.add(key);
  return {
    hit: rendered
      ? renderedHit({ ...input.hit, rawBody, renderProfile: "desktop", renderState: "rendered", renderReason: null }, rendered)
      : unrendered(input.hit, true, "raw", null),
    rendersUsed: input.rendersUsed + 1,
  };
}

function unrendered(hit: CrawlHit, needsJs: boolean, state: RenderState, reason: string | null): CrawlHit {
  return {
    ...hit,
    rawBody: hit.rawBody ?? hit.body,
    renderedPages: hit.renderedPages,
    jsRendered: false,
    jsRenderFailed: needsJs,
    renderState: state,
    renderReason: needsJs ? reason : null,
  };
}
