import { GROK_CALL_TIMEOUT_MS } from "@/lib/aeo/call-window";
import { directGrokRequest } from "@/lib/aeo/grok-route";

export type GrokCall = {
  route: "gateway" | "direct";
  model: string;
  prompt: string;
  authorization: string;
};

export type GrokTransportResult = { ok: boolean; status: number; body: unknown };

export type GrokTransport = (call: GrokCall) => Promise<GrokTransportResult>;

/**
 * Direct route uses the documented Responses body.
 * Gateway route uses generateText and xai.tools.webSearch with the configured model id.
 * Tests inject a transport and do not call this function.
 */
export async function defaultGrokTransport(call: GrokCall): Promise<GrokTransportResult> {
  if (call.route === "direct") {
    const request = directGrokRequest(call.model, call.prompt);
    const response = await fetch(request.url, {
      method: "POST",
      headers: {
        authorization: `Bearer ${call.authorization}`,
        "content-type": "application/json",
      },
      body: JSON.stringify(request.body),
      signal: AbortSignal.timeout(GROK_CALL_TIMEOUT_MS),
    });
    const body = await response.json().catch(() => null);
    return { ok: response.ok, status: response.status, body };
  }
  const { createGateway, generateText } = await import("ai");
  const { xai } = await import("@ai-sdk/xai");
  const gateway = createGateway({ apiKey: call.authorization });
  const result = await generateText({
    model: gateway(call.model),
    prompt: call.prompt,
    tools: { web_search: xai.tools.webSearch({}) },
    maxRetries: 0,
    abortSignal: AbortSignal.timeout(GROK_CALL_TIMEOUT_MS),
  });
  return {
    ok: true,
    status: 200,
    body: { text: result.text, sources: result.sources, toolResults: result.toolResults },
  };
}
