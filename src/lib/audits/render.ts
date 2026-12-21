import type { TruncationRecord } from "@/lib/audits/truncation";

export type DeviceProfileId = "desktop" | "mobile";

export type DeviceProfile = {
  id: DeviceProfileId;
  width: number;
  height: number;
  deviceScaleFactor: number;
  isMobile: boolean;
  hasTouch: boolean;
  userAgent: string;
};

export const DESKTOP_CHROME_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
export const MOBILE_CHROME_UA =
  "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36";

export const DEVICE_PROFILES: Record<DeviceProfileId, DeviceProfile> = {
  desktop: {
    id: "desktop",
    width: 1366,
    height: 768,
    deviceScaleFactor: 1,
    isMobile: false,
    hasTouch: false,
    userAgent: DESKTOP_CHROME_UA,
  },
  mobile: {
    id: "mobile",
    width: 390,
    height: 844,
    deviceScaleFactor: 3,
    isMobile: true,
    hasTouch: true,
    userAgent: MOBILE_CHROME_UA,
  },
};

export const RENDER_TIMEOUT_MS = 20_000;
/** Browser navigation plus cold start, kept under the 60s render route limit. */
export const RENDER_CALL_BUDGET_MS = 45_000;

export type RenderRequest = {
  url: string;
  profile: DeviceProfileId;
  timeoutMs: number;
  /** Set by the server from the project's registered domain. Callers do not choose it. */
  allowedHost: string;
  projectId?: string;
};

export type RenderResult = {
  outcome: "rendered" | "error" | "blocked" | "skipped";
  profile: DeviceProfileId;
  requestedUrl: string;
  finalUrl: string;
  status: number | null;
  html: string;
  htmlBytes: number;
  storedBytes: number;
  truncated: boolean;
  truncations: TruncationRecord[];
  blockedRequests: Array<{ url: string; reason: string }>;
  error: string | null;
  durationMs: number;
};

export interface PageRenderer {
  render(request: RenderRequest): Promise<RenderResult>;
}

export function renderProfiles(env: NodeJS.ProcessEnv): DeviceProfileId[] {
  return env.AUDIT_RENDER === "1" ? ["desktop", "mobile"] : [];
}

export function disabledRenderer(): PageRenderer {
  return {
    async render(request) {
      return skippedRender(request);
    },
  };
}

export function skippedRender(request: RenderRequest, error: string | null = null): RenderResult {
  return {
    outcome: error ? "error" : "skipped",
    profile: request.profile,
    requestedUrl: request.url,
    finalUrl: request.url,
    status: null,
    html: "",
    htmlBytes: 0,
    storedBytes: 0,
    truncated: false,
    truncations: [],
    blockedRequests: [],
    error,
    durationMs: 0,
  };
}
