import { AUDIT_USER_AGENT } from "@/lib/audits/constants";

/**
 * Adds a Kinsta bot-protection exception so the audit crawler can read every BMP-hosted site.
 * Kinsta exceptions match IP, path, user agent or country (not headers), and Vercel has no fixed
 * egress IPs, so the rule matches our crawler's user agent. "skip" bypasses Kinsta's bot rules only;
 * Kinsta's platform security and vulnerability protection still apply.
 */
export const KINSTA_API = "https://api.kinsta.com/v2";
export const CRAWLER_RULE = { type: "user_agent", action: "skip", value: AUDIT_USER_AGENT } as const;

export type KinstaEnvironment = { siteId: string; siteName: string; envId: string; envName: string };
export type EnvOutcome = KinstaEnvironment & { status: "added" | "present" | "would-add" | "failed"; detail?: string };

type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function list(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value) ? value.map(record) : [];
}

function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

async function call(fetchImpl: FetchLike, token: string, path: string, init: RequestInit = {}): Promise<unknown> {
  const response = await fetchImpl(`${KINSTA_API}${path}`, {
    ...init,
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json", ...(init.headers ?? {}) },
  });
  const body = await response.text();
  if (!response.ok) throw new Error(`Kinsta ${init.method ?? "GET"} ${path} returned HTTP ${response.status}: ${body.slice(0, 200)}`);
  return body ? JSON.parse(body) : {};
}

export async function listEnvironments(fetchImpl: FetchLike, token: string, companyId: string): Promise<KinstaEnvironment[]> {
  const sites = list(record(record(await call(fetchImpl, token, `/sites?company=${encodeURIComponent(companyId)}`)).company).sites);
  const out: KinstaEnvironment[] = [];
  for (const site of sites) {
    const siteId = text(site.id);
    if (!siteId) continue;
    const siteName = text(site.display_name) || text(site.name) || siteId;
    const envs = list(record(record(await call(fetchImpl, token, `/sites/${siteId}/environments`)).site).environments);
    for (const env of envs) {
      const envId = text(env.id);
      if (envId) out.push({ siteId, siteName, envId, envName: text(env.display_name) || text(env.name) || envId });
    }
  }
  return out;
}

export function hasCrawlerRule(rules: unknown): boolean {
  const body = record(rules);
  const found = list(body.exception_rules ?? record(body.bot_protection).exception_rules ?? body.rules);
  return found.some((rule) => text(rule.type) === CRAWLER_RULE.type && text(rule.action) === CRAWLER_RULE.action && text(rule.value) === CRAWLER_RULE.value);
}

/** Idempotent. Dry run unless apply is true. One failing environment does not stop the rest. */
export async function allowCrawlerEverywhere(input: { fetchImpl: FetchLike; token: string; companyId: string; apply: boolean }): Promise<EnvOutcome[]> {
  const envs = await listEnvironments(input.fetchImpl, input.token, input.companyId);
  const outcomes: EnvOutcome[] = [];
  for (const env of envs) {
    const path = `/sites/environments/${env.envId}/bot-protection/exception-rules`;
    try {
      if (hasCrawlerRule(await call(input.fetchImpl, input.token, path))) {
        outcomes.push({ ...env, status: "present" });
        continue;
      }
      if (!input.apply) {
        outcomes.push({ ...env, status: "would-add" });
        continue;
      }
      await call(input.fetchImpl, input.token, path, { method: "POST", body: JSON.stringify(CRAWLER_RULE) });
      outcomes.push({ ...env, status: "added" });
    } catch (error) {
      outcomes.push({ ...env, status: "failed", detail: error instanceof Error ? error.message : String(error) });
    }
  }
  return outcomes;
}
