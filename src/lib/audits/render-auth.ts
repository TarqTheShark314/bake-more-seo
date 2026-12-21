import { createHmac, hkdfSync, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { RENDER_TIMEOUT_MS, type DeviceProfileId } from "@/lib/audits/render";

/** Refuse every render when false. Signed requests are the only path that can render. */
export const RENDER_ROUTE_ENABLED = true;

export const RENDER_SIGNATURE_TTL_MS = 120_000;
export const RENDER_RATE_PER_MINUTE = 12;
const RENDER_KEY_INFO = "render-v1";

const payloadSchema = z.object({
  projectId: z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i),
  url: z.string().min(1).max(2_000),
  profile: z.enum(["desktop", "mobile"]),
  timestamp: z.number().int(),
  timeoutMs: z.number().int().optional(),
});

export type SignedRenderPayload = {
  projectId: string;
  url: string;
  profile: DeviceProfileId;
  timestamp: number;
  timeoutMs?: number;
};

const seenSignatures = new Map<string, number>();
const projectHits = new Map<string, number[]>();

export function resetRenderGuards(): void {
  seenSignatures.clear();
  projectHits.clear();
}

export function renderSigningKey(authSecret: string): Buffer {
  return Buffer.from(hkdfSync("sha256", authSecret, Buffer.alloc(0), RENDER_KEY_INFO, 32));
}

export function renderSignPayload(input: SignedRenderPayload & { secret: string }): string {
  return createHmac("sha256", renderSigningKey(input.secret)).update(canonicalRenderPayload(input)).digest("base64url");
}

export function clampRenderTimeout(value: number | undefined): number {
  if (value === undefined || !Number.isInteger(value)) return RENDER_TIMEOUT_MS;
  return Math.min(RENDER_TIMEOUT_MS, Math.max(1_000, value));
}

export type RenderAuthResult =
  | { ok: true; payload: SignedRenderPayload; timeoutMs: number }
  | { ok: false; status: 400 | 401 | 403 | 429 | 503; error: string };

export function authorizeRenderRequest(input: {
  env: NodeJS.ProcessEnv;
  signature: string | null;
  body: unknown;
  now: number;
}): RenderAuthResult {
  if (!RENDER_ROUTE_ENABLED) return { ok: false, status: 403, error: "Rendering is off." };
  const secret = input.env.AUTH_SECRET?.trim() ?? "";
  if (secret.length < 32) return { ok: false, status: 503, error: "Render signing is disabled until AUTH_SECRET is set." };
  const parsed = payloadSchema.safeParse(input.body);
  if (!parsed.success) return { ok: false, status: 400, error: "Render payload is invalid." };
  const payload = parsed.data;
  if (Math.abs(input.now - payload.timestamp) > RENDER_SIGNATURE_TTL_MS) {
    return { ok: false, status: 401, error: "Render signature expired." };
  }
  const expected = renderSignPayload({ ...payload, secret });
  if (!input.signature || !safeEqual(input.signature, expected)) {
    return { ok: false, status: 401, error: "Render signature was rejected." };
  }
  pruneGuards(input.now);
  if (seenSignatures.has(input.signature)) return { ok: false, status: 401, error: "Render signature was already used." };
  const hits = (projectHits.get(payload.projectId) ?? []).filter((at) => input.now - at < 60_000);
  if (hits.length >= RENDER_RATE_PER_MINUTE) return { ok: false, status: 429, error: "Render rate limit reached for this project." };
  seenSignatures.set(input.signature, payload.timestamp + RENDER_SIGNATURE_TTL_MS);
  hits.push(input.now);
  projectHits.set(payload.projectId, hits);
  return { ok: true, payload, timeoutMs: clampRenderTimeout(payload.timeoutMs) };
}

function canonicalRenderPayload(input: Pick<SignedRenderPayload, "projectId" | "url" | "profile" | "timestamp">): string {
  return `${input.projectId}\n${input.url}\n${input.profile}\n${input.timestamp}`;
}

function safeEqual(left: string, right: string): boolean {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  if (a.length !== b.length || a.length === 0) return false;
  return timingSafeEqual(a, b);
}

function pruneGuards(now: number): void {
  for (const [signature, expires] of seenSignatures) {
    if (expires < now) seenSignatures.delete(signature);
  }
  for (const [projectId, hits] of projectHits) {
    const fresh = hits.filter((at) => now - at < 60_000);
    if (fresh.length === 0) projectHits.delete(projectId);
    else projectHits.set(projectId, fresh);
  }
}
