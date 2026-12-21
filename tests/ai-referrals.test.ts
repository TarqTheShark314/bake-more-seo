import { describe, expect, it } from "vitest";
import { aiReferralStatus, isAiReferral, summarizeAiReferrals } from "@/lib/traffic/ai-referrals";

describe("GA4 AI referrals", () => {
  it("stays not connected and names the Search Console scope", () => {
    expect(aiReferralStatus({}).reason).toMatch(/not connected/);
    expect(aiReferralStatus({}).reason).toMatch(/No Analytics request/);
    const ready = aiReferralStatus({
      GOOGLE_CLIENT_ID: "id",
      GOOGLE_CLIENT_SECRET: "secret",
      GSC_TOKEN_ENCRYPTION_KEY: "x".repeat(32),
    });
    expect(ready.state).toBe("not_connected");
    expect(ready.reason).toMatch(/webmasters\.readonly/);
  });

  it("recognizes AI hosts and does not turn a missing session count into zero", () => {
    expect(isAiReferral("https://chatgpt.com/")).toBe(true);
    expect(isAiReferral("news.example")).toBe(false);
    expect(summarizeAiReferrals(null).state).toBe("unknown");
    const partial = summarizeAiReferrals([
      { source: "chatgpt.com", sessions: null },
      { source: "example.com", sessions: 4 },
    ]);
    expect(partial.state).toBe("partial");
    if (partial.state !== "unknown") expect(partial.sessions).toBeNull();
    const known = summarizeAiReferrals([
      { source: "perplexity.ai", sessions: 3 },
      { source: "example.com", sessions: 9 },
    ]);
    expect(known).toMatchObject({ state: "known", sessions: 3 });
  });
});
