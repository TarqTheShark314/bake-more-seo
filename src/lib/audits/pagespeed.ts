export const PAGESPEED_FLAG = "PAGESPEED_ENABLED";

export type Metric = { state: "known"; value: number; unit: "ms" | "score" } | { state: "unknown"; reason: string };

export type PagespeedReading = {
  source: "crux" | "lab";
  lcp: Metric;
  inp: Metric;
  /** Lab INP is often missing. The fallback metric is Max Potential FID, not INP. */
  inpName: "INP" | "Max potential FID";
  cls: Metric;
};

export const PAGESPEED_TIMEOUT_MS = 60_000;

export type PagespeedGate =
  | { state: "off"; reason: string }
  | { state: "not_connected"; reason: string }
  | { state: "ready"; reason: string };

/** Free PageSpeed / CrUX quota. Still off until the flag and key are both set. */
export function pagespeedGate(env: Record<string, string | undefined>): PagespeedGate {
  if (env[PAGESPEED_FLAG] !== "1") {
    return { state: "off", reason: "Core Web Vitals are off. No PageSpeed or CrUX request was sent." };
  }
  if (!env.PAGESPEED_API_KEY?.trim()) {
    return { state: "not_connected", reason: "PAGESPEED_API_KEY is not set. No PageSpeed or CrUX request was sent." };
  }
  return { state: "ready", reason: "PageSpeed Insights will be called. The API key stays on the server." };
}

export function pagespeedUrl(pageUrl: string, key: string): string {
  const url = new URL("https://www.googleapis.com/pagespeedonline/v5/runPagespeed");
  url.searchParams.set("url", pageUrl);
  url.searchParams.set("strategy", "mobile");
  url.searchParams.set("category", "performance");
  url.searchParams.set("key", key);
  return url.toString();
}

function numberAt(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function metric(value: number | null, unit: "ms" | "score", reason: string): Metric {
  if (value === null) return { state: "unknown", reason };
  return { state: "known", value, unit };
}

export function projectOriginUrl(primaryDomain: string): string | null {
  const trimmed = primaryDomain.trim().toLowerCase();
  if (!trimmed || /[\s/@]/.test(trimmed) || trimmed.includes("/")) return null;
  let url: URL;
  try {
    url = new URL(`https://${trimmed}/`);
  } catch {
    return null;
  }
  if (url.hostname !== trimmed || url.pathname !== "/" || url.search || url.hash || url.username || url.password) return null;
  return url.toString();
}

/** A failed refresh must not replace a reading the audit page can still show. */
export function keepStoredPagespeed(next: PagespeedLoad, previous: unknown): boolean {
  return next.state !== "ready" && isPagespeedLoad(previous) && previous.state === "ready";
}

export function isPagespeedLoad(value: unknown): value is PagespeedLoad {
  if (!value || typeof value !== "object") return false;
  const state = (value as { state?: unknown }).state;
  return state === "off" || state === "not_connected" || state === "unknown" || state === "ready";
}

export function formatVital(metric: Metric | null | undefined): string {
  if (!metric || metric.state !== "known") return "unknown";
  if (metric.unit === "ms") return `${Math.round(metric.value)} ms`;
  return String(metric.value);
}

export type PagespeedLoad =
  | { state: "off" | "not_connected"; reason: string }
  | { state: "unknown"; reason: string }
  | { state: "ready"; reason: string; pageUrl: string; lab: PagespeedReading; crux: PagespeedReading };

/**
 * One PageSpeed Insights call for this project's origin. The key stays on the request and is not returned.
 * A missing, failed, or partial payload stays unknown and is never filled in as 0.
 */
export async function loadProjectPagespeed(input: {
  primaryDomain: string;
  env: Record<string, string | undefined>;
  fetchImpl?: (input: string, init?: RequestInit) => Promise<Response>;
}): Promise<PagespeedLoad> {
  const gate = pagespeedGate(input.env);
  if (gate.state !== "ready") return { state: gate.state, reason: gate.reason };
  const pageUrl = projectOriginUrl(input.primaryDomain);
  if (!pageUrl) return { state: "unknown", reason: "This project has no usable primary domain. No PageSpeed request was sent." };
  const key = input.env.PAGESPEED_API_KEY ?? "";
  const endpoint = pagespeedUrl(pageUrl, key);
  const fetchImpl = input.fetchImpl ?? fetch;
  let response: Response;
  try {
    response = await fetchImpl(endpoint, { redirect: "manual", cache: "no-store", signal: AbortSignal.timeout(PAGESPEED_TIMEOUT_MS) });
  } catch {
    return { state: "unknown", reason: "PageSpeed Insights did not respond. Core Web Vitals are unknown." };
  }
  if (response.status < 200 || response.status >= 300) {
    return { state: "unknown", reason: `PageSpeed Insights returned HTTP ${response.status}. Core Web Vitals are unknown.` };
  }
  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    return { state: "unknown", reason: "PageSpeed Insights returned a body that could not be read. Core Web Vitals are unknown." };
  }
  const reading = normalizePagespeed(payload);
  return { state: "ready", reason: "Lab data is from Lighthouse. Field data is from the Chrome UX Report when Google has it.", pageUrl, ...reading };
}

/** Reads lab Lighthouse numbers and CrUX field data. A missing metric stays unknown. */
export function normalizePagespeed(payload: unknown): { lab: PagespeedReading; crux: PagespeedReading } {
  const body = record(payload);
  const audits = record(record(body?.lighthouseResult)?.audits);
  const labValue = (id: string) => numberAt(record(audits?.[id])?.numericValue);
  const labInp = labValue("interaction-to-next-paint");
  const labFid = labValue("max-potential-fid");
  const experience = record(body?.loadingExperience);
  const metrics = record(experience?.metrics);
  const cruxValue = (id: string) => numberAt(record(metrics?.[id])?.percentile);
  const cruxMissing = experience === null || metrics === null;
  return {
    lab: {
      source: "lab",
      lcp: metric(labValue("largest-contentful-paint"), "ms", "Lighthouse did not return largest-contentful-paint."),
      inp: metric(labInp ?? labFid, "ms", "Lighthouse did not return an interaction metric."),
      inpName: labInp === null && labFid !== null ? "Max potential FID" : "INP",
      cls: metric(labValue("cumulative-layout-shift"), "score", "Lighthouse did not return cumulative-layout-shift."),
    },
    crux: {
      source: "crux",
      lcp: cruxMissing ? { state: "unknown", reason: "Chrome UX Report did not return field data for this URL." } : metric(cruxValue("LARGEST_CONTENTFUL_PAINT_MS"), "ms", "CrUX did not return largest contentful paint."),
      inp: cruxMissing ? { state: "unknown", reason: "Chrome UX Report did not return field data for this URL." } : metric(cruxValue("INTERACTION_TO_NEXT_PAINT"), "ms", "CrUX did not return interaction to next paint."),
      inpName: "INP",
      cls: cruxMissing ? { state: "unknown", reason: "Chrome UX Report did not return field data for this URL." } : metric(cruxValue("CUMULATIVE_LAYOUT_SHIFT_SCORE"), "score", "CrUX did not return cumulative layout shift."),
    },
  };
}
