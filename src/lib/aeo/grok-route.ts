export type GrokRoute =
  | { kind: "gateway"; model: string; auth: string }
  | { kind: "direct"; model: string; auth: string }
  | { kind: "disabled" }
  | { kind: "unconfigured" }
  | { kind: "blocked"; message: string };

const UNCONFIGURED = "Grok web search is not configured. No request was sent.";
export const GROK_DISABLED = "Grok web search is disabled. No request was sent.";
export const GROK_UNCONFIGURED = UNCONFIGURED;
export const GROK_GATEWAY_MODEL_BLOCK = "Grok web search is blocked because the gateway model is not configured. No request was sent.";
export const GROK_RESERVE_BLOCK = "Grok web search is blocked because its reserve is not configured. No request was sent.";
export const PROMPT_AIO_DISABLED = "Prompt-level Google AI Overview is disabled. No request was sent.";
export const NO_OVERVIEW = "This response had no AI Overview. No answer was fabricated.";
export const SEARCH_UNCONFIRMED = "Web search was not confirmed.";

function trimmed(env: NodeJS.ProcessEnv, name: string): string {
  return (env[name] ?? "").trim();
}

export function flagOn(env: NodeJS.ProcessEnv, name: string): boolean {
  return env[name] === "1";
}

/** Positive finite reserve, or null when the operator has not set one. */
export function grokReserveUsd(env: NodeJS.ProcessEnv): number | null {
  const raw = (env.AEO_GROK_RESERVE_USD ?? "").trim();
  if (!raw) return null;
  const value = Number(raw);
  if (!Number.isFinite(value) || value <= 0) return null;
  return value;
}

/**
 * Choose at most one Grok route. Gateway auth with no gateway model fails closed:
 * the direct provider is not used, and nothing here sends HTTP.
 */
export function selectGrokRoute(env: NodeJS.ProcessEnv): GrokRoute {
  if (!flagOn(env, "AEO_GROK_ENABLED")) return { kind: "disabled" };
  const gatewayAuth = trimmed(env, "AI_GATEWAY_API_KEY") || trimmed(env, "VERCEL_OIDC_TOKEN");
  const gatewayModel = trimmed(env, "AEO_GROK_GATEWAY_MODEL");
  if (gatewayAuth && gatewayModel) return { kind: "gateway", model: gatewayModel, auth: gatewayAuth };
  if (gatewayAuth) return { kind: "blocked", message: GROK_GATEWAY_MODEL_BLOCK };
  const directAuth = trimmed(env, "XAI_API_KEY");
  const directModel = trimmed(env, "AEO_GROK_DIRECT_MODEL");
  if (directAuth && directModel) return { kind: "direct", model: directModel, auth: directAuth };
  return { kind: "unconfigured" };
}

export function directGrokRequest(model: string, prompt: string): { url: string; body: Record<string, unknown> } {
  return {
    url: "https://api.x.ai/v1/responses",
    body: {
      model,
      input: [{ role: "user", content: prompt }],
      tools: [{ type: "web_search" }],
    },
  };
}
