import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as chat } from "@/app/api/helper/chat/route";
import { POST as confirm } from "@/app/api/helper/confirm/route";
import { POST as reply } from "@/app/api/helper/reply/route";
import { GET as getTurn } from "@/app/api/helper/turns/[turnId]/route";
import type { HelperTurn } from "@/lib/helper/types";
import { HELPER_UNANSWERED } from "@/lib/helper/turn-decision";
import { createMemoryTurnStore, getHelperTurnStore, setHelperTurnStore } from "@/lib/helper/turns";
import { clearTestAuth, signInTestUser } from "../support/auth";

const WEBHOOK_KEY = "webhook-key-should-not-leak";
const REPLY_SECRET = "reply-secret-should-not-leak";
const WEBHOOK_URL = "https://hooks.example.test/secret-path";

let cookie = "";
let userId = "";

beforeEach(async () => {
  setHelperTurnStore(createMemoryTurnStore());
  const session = await signInTestUser();
  cookie = session.cookie;
  userId = session.userId;
});

afterEach(() => {
  vi.unstubAllGlobals();
  delete process.env.HELPER_BOT_WEBHOOK_URL;
  delete process.env.HELPER_BOT_WEBHOOK_KEY;
  delete process.env.HELPER_BOT_REPLY_SECRET;
  clearTestAuth();
});

function jsonRequest(url: string, body: unknown, headers?: Record<string, string>) {
  return new Request(url, {
    method: "POST",
    headers: { "content-type": "application/json", cookie, ...headers },
    body: JSON.stringify(body),
  });
}

function awaiting(id: string): HelperTurn {
  const now = Date.now();
  return {
    id,
    sessionId: "s1",
    status: "awaiting_confirm",
    userMessage: "run audit",
    path: "/projects/3b23eaca-6b2e-4cdf-a2d7-9308f02a9905/audit",
    projectId: "3b23eaca-6b2e-4cdf-a2d7-9308f02a9905",
    domain: "example.com",
    proposal: {
      id: "p1",
      tool: "run_site_audit",
      args: { projectId: "3b23eaca-6b2e-4cdf-a2d7-9308f02a9905" },
      summary: "Run site audit for example.com",
      projectId: "3b23eaca-6b2e-4cdf-a2d7-9308f02a9905",
      createdAt: now,
    },
    replyText: "I can run a site audit on example.com.",
    error: null,
    createdAt: now,
    updatedAt: now,
  };
}

describe("helper routes", () => {
  it("chat 503 marks the turn and does not leak the webhook key", async () => {
    process.env.HELPER_BOT_WEBHOOK_KEY = WEBHOOK_KEY;
    const res = await chat(
      jsonRequest("http://localhost/api/helper/chat", {
        sessionId: "s1",
        message: "run audit",
        path: "/projects/3b23eaca-6b2e-4cdf-a2d7-9308f02a9905/audit",
        domain: "example.com",
      }),
    );
    expect(res.status).toBe(503);
    const payload = await res.json();
    expect(payload.error).toBe("Helper is not configured yet (missing webhook env).");
    expect(JSON.stringify(payload)).not.toContain(WEBHOOK_KEY);
    const stored = await getHelperTurnStore().get(payload.turnId);
    expect(stored?.status).toBe("error");
    expect(stored?.projectId).toBe("3b23eaca-6b2e-4cdf-a2d7-9308f02a9905");

    const got = await getTurn(new Request(`http://localhost/api/helper/turns/${payload.turnId}`, { headers: { cookie } }), {
      params: Promise.resolve({ turnId: payload.turnId }),
    });
    expect(got.status).toBe(200);
    const turn = await got.json();
    expect(turn.status).toBe("error");
    expect(JSON.stringify(turn)).not.toContain(WEBHOOK_KEY);
  });

  it("chat wakes the webhook and returns only the turn id", async () => {
    const fetchImpl = vi.fn(async (_url: string, _init: RequestInit) => new Response(null, { status: 200 }));
    vi.stubGlobal("fetch", fetchImpl);
    process.env.HELPER_BOT_WEBHOOK_URL = WEBHOOK_URL;
    process.env.HELPER_BOT_WEBHOOK_KEY = WEBHOOK_KEY;
    const res = await chat(
      jsonRequest("http://localhost/api/helper/chat", {
        sessionId: "s1",
        message: "where is quick wins",
        path: "/spend",
      }),
    );
    expect(res.status).toBe(200);
    const payload = await res.json();
    expect(Object.keys(payload)).toEqual(["turnId"]);
    const init = fetchImpl.mock.calls[0][1] as RequestInit;
    const posted = JSON.parse(String(init.body));
    expect(posted).toMatchObject({
      action: "chat",
      turnId: payload.turnId,
      sessionId: "s1",
      message: "where is quick wins",
      path: "/spend",
      projectId: null,
      domain: null,
      userId,
    });
    expect(JSON.stringify(posted)).not.toContain(WEBHOOK_KEY);
    expect(JSON.stringify(payload)).not.toContain(WEBHOOK_URL);
  });

  it("cancel does not wake the webhook", async () => {
    const fetchImpl = vi.fn(async () => new Response(null, { status: 200 }));
    vi.stubGlobal("fetch", fetchImpl);
    process.env.HELPER_BOT_WEBHOOK_URL = WEBHOOK_URL;
    process.env.HELPER_BOT_WEBHOOK_KEY = WEBHOOK_KEY;
    await getHelperTurnStore().create(awaiting("t-cancel"));
    const res = await confirm(
      jsonRequest("http://localhost/api/helper/confirm", {
        turnId: "t-cancel",
        proposalId: "p1",
        decision: "cancel",
      }),
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.status).toBe("cancelled");
    expect(body.proposal).toBeNull();
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(JSON.stringify(body)).not.toContain(WEBHOOK_KEY);
  });

  it("confirm posts execute and keeps the key out of the body and snapshot", async () => {
    const fetchImpl = vi.fn(async (_url: string, _init: RequestInit) => new Response(null, { status: 200 }));
    vi.stubGlobal("fetch", fetchImpl);
    process.env.HELPER_BOT_WEBHOOK_URL = WEBHOOK_URL;
    process.env.HELPER_BOT_WEBHOOK_KEY = WEBHOOK_KEY;
    await getHelperTurnStore().create(awaiting("t-confirm"));
    const res = await confirm(
      jsonRequest("http://localhost/api/helper/confirm", {
        turnId: "t-confirm",
        proposalId: "p1",
        decision: "confirm",
      }),
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.status).toBe("running");
    const init = fetchImpl.mock.calls[0][1] as RequestInit;
    const posted = JSON.parse(String(init.body));
    expect(posted.action).toBe("execute");
    expect(posted.turnId).toBe("t-confirm");
    expect(posted.proposal.id).toBe("p1");
    expect(posted.idempotencyKey).toMatch(/^[a-f0-9]{64}$/);
    expect(posted.proposal.idempotencyKey).toBe(posted.idempotencyKey);
    expect(JSON.stringify(posted)).not.toContain(WEBHOOK_KEY);
    expect(JSON.stringify(body)).not.toContain(WEBHOOK_KEY);
    expect(JSON.stringify(body)).not.toContain("hooks.example.test");
  });

  it("a repeated confirm stays running and wakes the webhook once", async () => {
    const fetchImpl = vi.fn(async () => new Response(null, { status: 200 }));
    vi.stubGlobal("fetch", fetchImpl);
    process.env.HELPER_BOT_WEBHOOK_URL = WEBHOOK_URL;
    process.env.HELPER_BOT_WEBHOOK_KEY = WEBHOOK_KEY;
    await getHelperTurnStore().create(awaiting("t-twice"));
    const body = { turnId: "t-twice", proposalId: "p1", decision: "confirm" as const };
    const first = await confirm(jsonRequest("http://localhost/api/helper/confirm", body));
    const second = await confirm(jsonRequest("http://localhost/api/helper/confirm", body));
    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect((await second.json()).status).toBe("running");
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("failed execute does not echo the webhook url", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("nope", { status: 500 })));
    process.env.HELPER_BOT_WEBHOOK_URL = WEBHOOK_URL;
    process.env.HELPER_BOT_WEBHOOK_KEY = WEBHOOK_KEY;
    await getHelperTurnStore().create(awaiting("t-fail"));
    const res = await confirm(
      jsonRequest("http://localhost/api/helper/confirm", {
        turnId: "t-fail",
        proposalId: "p1",
        decision: "confirm",
      }),
    );
    expect(res.status).toBe(502);
    const body = await res.json();
    expect(body.status).toBe("error");
    expect(JSON.stringify(body)).not.toContain(WEBHOOK_KEY);
    expect(JSON.stringify(body)).not.toContain("hooks.example.test");
  });

  it("reply requires the reply secret and does not echo it", async () => {
    process.env.HELPER_BOT_REPLY_SECRET = REPLY_SECRET;
    await getHelperTurnStore().create({ ...awaiting("t-reply"), status: "pending", proposal: null });
    const denied = await reply(
      jsonRequest("http://localhost/api/helper/reply", {
        turnId: "t-reply",
        kind: "guide",
        text: "Open Quick wins.",
      }),
    );
    expect(denied.status).toBe(401);
    expect(JSON.stringify(await denied.json())).not.toContain(REPLY_SECRET);

    const accepted = await reply(
      jsonRequest(
        "http://localhost/api/helper/reply",
        { turnId: "t-reply", kind: "guide", text: "Open Quick wins." },
        { authorization: `Bearer ${REPLY_SECRET}` },
      ),
    );
    expect(accepted.status).toBe(200);
    expect(await accepted.json()).toEqual({ ok: true });
    const stored = await getHelperTurnStore().get("t-reply");
    expect(stored?.status).toBe("done");
    expect(stored?.replyText).toBe("Open Quick wins.");

    const headerAuth = await reply(
      jsonRequest(
        "http://localhost/api/helper/reply",
        {
          turnId: "t-reply",
          kind: "propose",
          text: "I can run a site audit.",
          proposal: {
            tool: "run_site_audit",
            args: { projectId: "3b23eaca-6b2e-4cdf-a2d7-9308f02a9905" },
            summary: "Run site audit",
            projectId: "3b23eaca-6b2e-4cdf-a2d7-9308f02a9905",
            id: "p9",
          },
        },
        { "x-helper-reply-secret": REPLY_SECRET },
      ),
    );
    expect(headerAuth.status).toBe(200);
    expect((await getHelperTurnStore().get("t-reply"))?.status).toBe("awaiting_confirm");
  });

  it("stops a pending turn that has not been answered", async () => {
    const now = Date.now();
    await getHelperTurnStore().create({
      ...awaiting("t-slow"),
      status: "pending",
      proposal: null,
      replyText: null,
      createdAt: now - 120_000,
      updatedAt: now - 120_000,
    });
    const res = await getTurn(new Request("http://localhost/api/helper/turns/t-slow", { headers: { cookie } }), {
      params: Promise.resolve({ turnId: "t-slow" }),
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.status).toBe("error");
    expect(body.error).toBe(HELPER_UNANSWERED);
    expect((await getHelperTurnStore().get("t-slow"))?.status).toBe("error");
  });

  it("does not fail a confirmed paid turn when the spinner would have given up", async () => {
    const now = Date.now();
    await getHelperTurnStore().create({
      ...awaiting("t-paid"),
      status: "running",
      createdAt: now - 120_000,
      updatedAt: now - 120_000,
    });
    const res = await getTurn(new Request("http://localhost/api/helper/turns/t-paid", { headers: { cookie } }), {
      params: Promise.resolve({ turnId: "t-paid" }),
    });
    const body = await res.json();
    expect(body.status).toBe("running");
    expect(body.error).toBeNull();
    expect((await getHelperTurnStore().get("t-paid"))?.status).toBe("running");
  });

  it("keeps a bot reply that landed before the unanswered write", async () => {
    const now = Date.now();
    await getHelperTurnStore().create({
      ...awaiting("t-race"),
      status: "pending",
      proposal: null,
      replyText: null,
      createdAt: now - 120_000,
      updatedAt: now - 120_000,
    });
    await getHelperTurnStore().reply("t-race", { kind: "guide", text: "Open Quick wins.", now });
    const res = await getTurn(new Request("http://localhost/api/helper/turns/t-race", { headers: { cookie } }), {
      params: Promise.resolve({ turnId: "t-race" }),
    });
    const body = await res.json();
    expect(body.status).toBe("done");
    expect(body.replyText).toBe("Open Quick wins.");
    expect((await getHelperTurnStore().get("t-race"))?.status).toBe("done");
  });

  it("does not wake a second paid action with the same idempotency key", async () => {
    const fetchImpl = vi.fn(async () => new Response(null, { status: 200 }));
    vi.stubGlobal("fetch", fetchImpl);
    process.env.HELPER_BOT_WEBHOOK_URL = WEBHOOK_URL;
    process.env.HELPER_BOT_WEBHOOK_KEY = WEBHOOK_KEY;
    const second = awaiting("t-again");
    second.proposal = second.proposal ? { ...second.proposal, id: "p2" } : null;
    await getHelperTurnStore().create(awaiting("t-first"));
    await getHelperTurnStore().create(second);
    const first = await confirm(
      jsonRequest("http://localhost/api/helper/confirm", { turnId: "t-first", proposalId: "p1", decision: "confirm" }),
    );
    const retry = await confirm(
      jsonRequest("http://localhost/api/helper/confirm", { turnId: "t-again", proposalId: "p2", decision: "confirm" }),
    );
    expect(first.status).toBe(200);
    expect(retry.status).toBe(200);
    const retryBody = await retry.json();
    expect(retryBody.idempotent).toBe(true);
    expect(retryBody.status).toBe("awaiting_confirm");
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect((await getHelperTurnStore().get("t-again"))?.status).toBe("awaiting_confirm");
  });
});
