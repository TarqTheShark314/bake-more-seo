/** Longest error text saved on an audit run. */
export const MAX_STORED_ERROR = 500;

/** Postgres text and jsonb both reject U+0000. */
export function stripNullBytes(value: string): string {
  return value.includes("\u0000") ? value.replaceAll("\u0000", "") : value;
}

/** Same rule for every string inside a plain JSON value. Other objects, such as dates, pass through. */
export function stripNullBytesDeep<T>(value: T): T {
  if (typeof value === "string") return stripNullBytes(value) as T;
  if (Array.isArray(value)) return value.map((item) => stripNullBytesDeep(item)) as T;
  if (value && typeof value === "object" && Object.getPrototypeOf(value) === Object.prototype) {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [stripNullBytes(key), stripNullBytesDeep(item)])) as T;
  }
  return value;
}

/**
 * Error text that is safe to save and show. A failed query carries its SQL and every bound value,
 * which for a capture is the page HTML, so only the operation, table, code, and constraint are kept.
 */
export function storedErrorMessage(error: unknown, fallback = "Audit failed."): string {
  const message = typeof error === "string" ? error : error instanceof Error ? error.message : "";
  if (/^\s*Failed query:/i.test(message)) return failedQueryMessage(message, error);
  const clean = stripNullBytes(message)
    .replace(/\bparams:[\s\S]*$/i, "")
    .replace(/<[a-z!/][\s\S]*>/gi, " ")
    .replace(/<[a-z!/][\s\S]*$/i, " ")
    .replace(/(https?:\/\/[^\s?]+)\?\S*/gi, "$1")
    .replace(/\s+/g, " ")
    .trim();
  return cap(clean || fallback);
}

function failedQueryMessage(message: string, error: unknown): string {
  const target = /^\s*Failed query:\s*(insert into|update|delete from)\s+"?([a-z0-9_]+)"?/i.exec(message);
  const cause = error instanceof Error ? (error.cause as { code?: unknown; constraint_name?: unknown } | undefined) : undefined;
  const facts = [cause?.code, cause?.constraint_name].filter((item): item is string => typeof item === "string" && /^\w{1,80}$/.test(item));
  const what = target ? `Database ${target[1]!.toLowerCase()} ${target[2]} failed` : "Database query failed";
  return cap(facts.length > 0 ? `${what} (${facts.join(", ")}).` : `${what}.`);
}

function cap(value: string): string {
  return value.length <= MAX_STORED_ERROR ? value : `${value.slice(0, MAX_STORED_ERROR - 1)}…`;
}

/** Alert and notice bodies are short sentences. Older rows copied whole failed SQL (with page HTML) into them. */
export const MAX_NOTICE_BODY = 2_000;

export function noticeBody(body: string): string {
  if (body.length <= MAX_NOTICE_BODY) return body;
  return storedErrorMessage(body.slice(0, 20_000));
}
