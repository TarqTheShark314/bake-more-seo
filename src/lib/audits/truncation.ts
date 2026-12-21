export type TruncationCode =
  | "sitemap_files"
  | "links_per_page"
  | "page_cap"
  | "duration"
  | "response_bytes"
  | "render_bytes"
  | "subresources"
  | "agent_steps"
  | "agent_pages"
  | "agent_duration";

export type TruncationRecord = {
  code: TruncationCode;
  limit: number;
  seen: number;
  kept: number;
  dropped: number;
  scope: string;
};

/** Omit a cap that did not drop anything. */
export function truncation(code: TruncationCode, limit: number, seen: number, kept: number, scope: string): TruncationRecord | null {
  const dropped = Math.max(0, seen - kept);
  if (dropped <= 0) return null;
  return { code, limit, seen, kept, dropped, scope };
}
