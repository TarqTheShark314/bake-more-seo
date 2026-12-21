import { beforeEach, describe, expect, it, vi } from "vitest";

type GatewayCall = {
  model: { modelId: string; apiKey: string };
  prompt: string;
  tools: { web_search: { tool: string } };
  maxRetries?: number;
  abortSignal?: AbortSignal;
};

const generateText = vi.fn(async (_options: GatewayCall) => ({ text: "ok", sources: [] as unknown[], toolResults: [] as unknown[] }));
const webSearch = vi.fn(() => ({ tool: "web_search" }));

vi.mock("ai", () => ({
  createGateway: (options: { apiKey: string }) => (model: string) => ({ modelId: model, apiKey: options.apiKey }),
  generateText: (options: GatewayCall) => generateText(options),
}));

vi.mock("@ai-sdk/xai", () => ({
  xai: { tools: { webSearch: () => webSearch() } },
}));

import { defaultGrokTransport } from "@/lib/aeo/grok-transport";

describe("Grok transport", () => {
  beforeEach(() => {
    generateText.mockClear();
    webSearch.mockClear();
  });

  it("sends the configured gateway model through generateText and web_search", async () => {
    await defaultGrokTransport({
      route: "gateway",
      model: "configured-gateway",
      prompt: "Where can I buy a pie?",
      authorization: "gateway-secret",
    });
    expect(webSearch).toHaveBeenCalledOnce();
    expect(generateText).toHaveBeenCalledOnce();
    const options = generateText.mock.calls[0]?.[0];
    expect(options?.model).toEqual({ modelId: "configured-gateway", apiKey: "gateway-secret" });
    expect(options?.prompt).toBe("Where can I buy a pie?");
    expect(options?.tools.web_search).toEqual({ tool: "web_search" });
    expect(options?.maxRetries).toBe(0);
    expect(options?.abortSignal).toBeInstanceOf(AbortSignal);
    expect(JSON.stringify({ model: options?.model, prompt: options?.prompt })).not.toContain("grok-4.7");
  });

  it("posts one direct Responses request and does not call generateText", async () => {
    const fetchImpl = vi.fn(async (_url: string, _init?: RequestInit) => new Response(JSON.stringify({ text: "ok" }), { status: 200 }));
    vi.stubGlobal("fetch", fetchImpl);
    try {
      await defaultGrokTransport({
        route: "direct",
        model: "configured-direct",
        prompt: "Where can I buy a pie?",
        authorization: "xai-secret",
      });
    } finally {
      vi.unstubAllGlobals();
    }
    expect(generateText).not.toHaveBeenCalled();
    expect(fetchImpl).toHaveBeenCalledOnce();
    const call = fetchImpl.mock.calls[0];
    expect(call?.[0]).toBe("https://api.x.ai/v1/responses");
    expect(new Headers(call?.[1]?.headers).get("authorization")).toBe("Bearer xai-secret");
    expect(JSON.parse(String(call?.[1]?.body))).toEqual({
      model: "configured-direct",
      input: [{ role: "user", content: "Where can I buy a pie?" }],
      tools: [{ type: "web_search" }],
    });
  });
});
