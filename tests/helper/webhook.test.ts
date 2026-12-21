import { describe, expect, it, vi } from "vitest";
import { helperWebhookConfig, postHelperWebhook } from "@/lib/helper/webhook";

describe("helper webhook", () => {
  it("reports missing env", () => {
    const cfg = helperWebhookConfig({});
    expect(cfg.ok).toBe(false);
    if (!cfg.ok) expect(cfg.missing).toContain("HELPER_BOT_WEBHOOK_URL");
  });

  it("posts bearer + automation key", async () => {
    const fetchImpl = vi.fn(async (_url: string, _init: RequestInit) => new Response(null, { status: 200 }));
    const result = await postHelperWebhook({
      url: "https://example.test/hook",
      key: "secret",
      body: { turnId: "t1", message: "hi" },
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    expect(result.ok).toBe(true);
    const init = fetchImpl.mock.calls[0][1] as RequestInit;
    expect(init.method).toBe("POST");
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer secret");
    expect((init.headers as Record<string, string>)["X-Automation-Key"]).toBe("secret");
  });
});
