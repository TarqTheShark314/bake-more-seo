import { describe, expect, it } from "vitest";
import { mentionsBrand } from "@/lib/aeo/text";
import { localPromptIdeas } from "@/lib/aeo/insights";
import { pickModel, rejectsModel } from "@/lib/dataforseo/client";
import { createDataForSeoClient } from "@/lib/dataforseo/client";

describe("brand mentions in AI answers", () => {
  it("finds a brand written with spaces, hyphens or the squashed domain", () => {
    expect(mentionsBrand("Try Riverbend Cattle Company in Florida.", "riverbendcattlecompany.com")).toBe(true);
    expect(mentionsBrand("Bake More Pies is a Tampa agency.", "bakemorepies.com")).toBe(true);
    expect(mentionsBrand("See riverbendcattlecompany.com for boxes.", "riverbendcattlecompany.com")).toBe(true);
    expect(mentionsBrand("Lakeview Honda has a sale.", "lakeviewhonda.com")).toBe(true);
    expect(mentionsBrand("Hillside CDJR in Birmingham.", "hillsidecdjr.com")).toBe(true);
  });

  it("does not match part of another word or a different brand", () => {
    expect(mentionsBrand("The river bends near the cattle ranch.", "riverbendcattlecompany.com")).toBe(false);
    expect(mentionsBrand("Riverbend Farms sells beef.", "riverbendcattlecompany.com")).toBe(false);
    expect(mentionsBrand("Acmey lasers are fun.", "acmelaser.com")).toBe(false);
  });
});

describe("question ideas", () => {
  it("skips seeds that are just the brand", () => {
    const ideas = localPromptIdeas(["grass fed beef", "riverbend cattle company"], "riverbendcattlecompany.com");
    expect(ideas.state).toBe("known");
    expect(ideas.state === "known" ? ideas.value : []).toEqual(["what is grass fed beef", "how to choose grass fed beef"]);
  });
});

const models = {
  status_code: 20000,
  tasks: [
    {
      status_code: 20000,
      result: [
        { model_name: "gemini-2.5-pro", web_search_supported: true },
        { model_name: "gemini-3-flash-preview", web_search_supported: true },
        { model_name: "gemini-3-flash", web_search_supported: true },
        { model_name: "gemini-nano", web_search_supported: false },
      ],
    },
  ],
};

describe("retired AI model names", () => {
  it("spots the vendor's model_name refusal and picks a current model of the same tier", () => {
    expect(rejectsModel({ tasks: [{ status_code: 40501, status_message: "Invalid Field: 'model_name'." }] })).toBe(true);
    expect(rejectsModel({ tasks: [{ status_code: 20000, status_message: "Ok." }] })).toBe(false);
    expect(pickModel(models, "gemini-2.5-flash")).toBe("gemini-3-flash");
    expect(pickModel(models, "gemini-2.5-pro")).toBe("gemini-2.5-pro");
    expect(pickModel({ tasks: [{ result: [] }] }, "gemini-2.5-flash")).toBeNull();
  });

  it("retries a live call once with the current model", async () => {
    const sent: Array<{ url: string; body: unknown }> = [];
    const fetchImpl = async (url: string | URL | Request, init?: RequestInit) => {
      const target = String(url);
      const body = init?.body ? JSON.parse(String(init.body)) : null;
      sent.push({ url: target, body });
      const json = target.endsWith("/models")
        ? models
        : body?.[0]?.model_name === "gemini-3-flash"
          ? { status_code: 20000, cost: 0.01, tasks: [{ status_code: 20000, result: [{ items: [] }] }] }
          : { status_code: 20000, tasks: [{ status_code: 40501, status_message: "Invalid Field: 'model_name'." }] };
      return new Response(JSON.stringify(json), { status: 200, headers: { "content-type": "application/json" } });
    };
    const client = createDataForSeoClient({ DATAFORSEO_MODE: "live", DATAFORSEO_LOGIN: "l", DATAFORSEO_PASSWORD: "p" } as NodeJS.ProcessEnv, fetchImpl as never);
    const raw = (await client.llmResponses({ engine: "gemini", user_prompt: "best beef", locationCode: 2840 } as never)) as { tasks: Array<{ status_code: number }> };
    expect(raw.tasks[0]?.status_code).toBe(20000);
    expect(sent.map((call) => call.url.split("/").slice(-2).join("/"))).toEqual(["llm_responses/live", "llm_responses/models", "llm_responses/live"]);
  });
});

describe("content brief SERP", () => {
  it("asks again without goto resolution when the first call times out", async () => {
    const bodies: unknown[] = [];
    const fetchImpl = async (_url: string | URL | Request, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body));
      bodies.push(body[0]);
      if (body[0].resolve_goto_urls) {
        const error = new Error("timed out");
        error.name = "TimeoutError";
        throw error;
      }
      return new Response(JSON.stringify({ status_code: 20000, cost: 0.002, tasks: [{ status_code: 20000, result: [{ items: [] }] }] }), { status: 200 });
    };
    const client = createDataForSeoClient({ DATAFORSEO_MODE: "live", DATAFORSEO_LOGIN: "l", DATAFORSEO_PASSWORD: "p" } as NodeJS.ProcessEnv, fetchImpl as never);
    const raw = (await client.serpContentTop10({ keyword: "dry aged beef", location_code: 2840, language_code: "en" } as never)) as { status_code: number };
    expect(raw.status_code).toBe(20000);
    expect(bodies).toHaveLength(2);
    expect(bodies[1]).not.toHaveProperty("resolve_goto_urls");
  });

  it("does not repeat a call that was refused", async () => {
    let calls = 0;
    const fetchImpl = async () => {
      calls += 1;
      return new Response("no", { status: 402 });
    };
    const client = createDataForSeoClient({ DATAFORSEO_MODE: "live", DATAFORSEO_LOGIN: "l", DATAFORSEO_PASSWORD: "p" } as NodeJS.ProcessEnv, fetchImpl as never);
    await expect(client.serpContentTop10({ keyword: "x", location_code: 2840, language_code: "en" } as never)).rejects.toThrow("402");
    expect(calls).toBe(1);
  });
});
