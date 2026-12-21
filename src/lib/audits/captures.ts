import { createHash } from "node:crypto";
import { MAX_BODY } from "@/lib/audits/fetch";
import type { CrawlHit } from "@/lib/audits/types";
import { stripNullBytes } from "@/lib/audits/stored-text";
import { documentKey } from "@/lib/audits/url";
import type { PageCaptureDraft } from "@/lib/store/types";

export function capturesFromHits(hits: CrawlHit[]): PageCaptureDraft[] {
  const rows: PageCaptureDraft[] = [];
  for (const hit of hits) {
    if (hit.offHost || hit.fetchFailed || hit.status === 0) continue;
    const key = documentKey(hit.finalUrl) ?? hit.finalUrl;
    rows.push(captureRow(hit, key, "raw", "", hit.rawBody ?? hit.body));
    if (hit.renderedPages && hit.renderedPages.length > 0) {
      for (const page of hit.renderedPages) rows.push(captureRow(hit, key, "rendered", page.profile, page.html));
    } else if (hit.jsRendered) rows.push(captureRow(hit, key, "rendered", hit.renderProfile || "desktop", hit.body));
  }
  return dedupeCaptures(rows);
}

/** One row per unique slot (document key, source, profile) in a run. Two requested URLs can end on the same page. The first wins. */
export function dedupeCaptures<T extends Pick<PageCaptureDraft, "documentKey" | "source" | "profile">>(rows: T[]): T[] {
  const seen = new Set<string>();
  return rows.filter((row) => {
    const slot = captureSlot(row);
    if (seen.has(slot)) return false;
    seen.add(slot);
    return true;
  });
}

export function captureSlot(row: Pick<PageCaptureDraft, "documentKey" | "source" | "profile">): string {
  return JSON.stringify([row.documentKey, row.source, row.profile]);
}

function captureRow(hit: CrawlHit, documentKeyValue: string, source: "raw" | "rendered", profile: string, body: string): PageCaptureDraft {
  const capped = capText(stripNullBytes(body));
  return {
    documentKey: stripNullBytes(documentKeyValue),
    source,
    profile,
    requestedUrl: stripNullBytes(hit.requestedUrl),
    finalUrl: stripNullBytes(hit.finalUrl),
    status: hit.status,
    contentType: stripNullBytes(hit.contentType),
    body: capped.body,
    bodyBytes: capped.bodyBytes,
    storedBytes: capped.storedBytes,
    truncated: capped.truncated,
    sha256: createHash("sha256").update(capped.stored).digest("hex"),
    blockedRequests: [],
  };
}

function capText(body: string): { body: string; bodyBytes: number; storedBytes: number; truncated: boolean; stored: Buffer } {
  const bytes = Buffer.from(body);
  const truncated = bytes.length > MAX_BODY;
  const stored = truncated ? bytes.subarray(0, MAX_BODY) : bytes;
  return { body: stored.toString("utf8"), bodyBytes: bytes.length, storedBytes: stored.length, truncated, stored };
}
