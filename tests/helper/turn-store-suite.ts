import { expect, it } from "vitest";
import type { TurnStore } from "@/lib/helper/turns";
import type { HelperTurn } from "@/lib/helper/types";

const DAY_MS = 24 * 60 * 60 * 1000;

export type TurnStoreHarness = {
  store: TurnStore;
  at(now: number): void;
};

function turn(over: Partial<HelperTurn> = {}): HelperTurn {
  return {
    id: "t1",
    sessionId: "s1",
    status: "pending",
    userMessage: "hi",
    path: "/",
    projectId: null,
    domain: null,
    proposal: null,
    replyText: null,
    error: null,
    createdAt: 1_000,
    updatedAt: 1_000,
    ...over,
  };
}

function awaiting(id = "t1"): HelperTurn {
  return turn({
    id,
    status: "awaiting_confirm",
    userMessage: "run audit",
    path: "/projects/abc/audit",
    projectId: "abc",
    domain: "example.com",
    proposal: {
      id: "p1",
      tool: "run_site_audit",
      args: { projectId: "abc" },
      summary: "Run site audit",
      projectId: "abc",
      createdAt: 2,
    },
    replyText: "I can run a site audit.",
    error: null,
    updatedAt: 2,
  });
}

export function registerTurnStoreCases(open: () => Promise<TurnStoreHarness>) {
  it("creates and gets a turn", async () => {
    const { store } = await open();
    const created = turn();
    await store.create(created);
    expect(await store.get("t1")).toEqual(created);
    expect(await store.get("missing")).toBeNull();
  });

  it("stores a guide reply and a proposal", async () => {
    const { store } = await open();
    await store.create(turn());
    const guide = await store.reply("t1", { kind: "guide", text: "Open Quick wins.", now: 6 });
    expect(guide).toMatchObject({
      ok: true,
      turn: { status: "done", replyText: "Open Quick wins.", error: null, proposal: null, updatedAt: 6 },
    });
    expect(await store.get("t1")).toMatchObject({ status: "done", replyText: "Open Quick wins." });

    await store.create(turn({ id: "t2" }));
    const proposed = await store.reply("t2", {
      kind: "propose",
      text: "I can run a site audit.",
      now: 7,
      proposal: {
        tool: "run_site_audit",
        args: { projectId: "abc" },
        summary: "Run site audit",
        projectId: "abc",
        id: "p9",
      },
    });
    expect(proposed).toMatchObject({ ok: true, turn: { status: "awaiting_confirm" } });
    if (proposed.ok) expect(proposed.turn.proposal).toMatchObject({ id: "p9", tool: "run_site_audit" });
  });

  it("reply to a missing turn is not found and a proposal reply without a proposal is invalid", async () => {
    const { store } = await open();
    expect(await store.reply("missing", { kind: "guide", text: "Hi" })).toEqual({ ok: false, error: "not_found" });
    await store.create(turn());
    const invalid = await store.reply("t1", { kind: "propose", text: "Nope" });
    expect(invalid).toMatchObject({ ok: false, error: "invalid", message: expect.stringMatching(/proposal/i) });
    expect((await store.get("t1"))?.status).toBe("pending");
  });

  it("does not overwrite a reply that landed before the unanswered write", async () => {
    const { store } = await open();
    await store.create(turn());
    await store.reply("t1", { kind: "guide", text: "Open Quick wins.", now: 6 });
    const saved = await store.saveIfStillPending(
      turn({ status: "error", error: "The helper didn't answer, try again.", replyText: "The helper didn't answer, try again.", updatedAt: 90_000 }),
      1_000,
    );
    expect(saved).toMatchObject({ status: "done", replyText: "Open Quick wins." });
    expect((await store.get("t1"))?.status).toBe("done");
  });

  it("records an unanswered pending turn only while it is still pending", async () => {
    const { store } = await open();
    await store.create(turn());
    const saved = await store.saveIfStillPending(
      turn({ status: "error", error: "The helper didn't answer, try again.", replyText: "The helper didn't answer, try again.", updatedAt: 90_000 }),
      1_000,
    );
    expect(saved).toMatchObject({ status: "error", replyText: "The helper didn't answer, try again." });
  });

  it("does not confirm a second turn for a paid action that is already running", async () => {
    const { store } = await open();
    await store.create(awaiting());
    await store.create(awaiting("t2"));
    const first = await store.confirm("t1", "p1", 10);
    const second = await store.confirm("t2", "p1", 11);
    expect(first).toMatchObject({ ok: true, applied: true, turn: { status: "running" } });
    expect(second).toMatchObject({ ok: true, applied: false, duplicate: true, turn: { id: "t2", status: "awaiting_confirm" } });
    expect((await store.get("t2"))?.status).toBe("awaiting_confirm");
    const again = await store.confirm("t2", "p1", 12);
    expect(again).toMatchObject({ ok: true, applied: false, duplicate: true });
  });

  it("confirms a proposal once and treats a repeat as already applied", async () => {
    const { store } = await open();
    await store.create(awaiting());
    const first = await store.confirm("t1", "p1", 10);
    const second = await store.confirm("t1", "p1", 11);
    expect(first).toMatchObject({ ok: true, applied: true, turn: { status: "running", updatedAt: 10 } });
    expect(second).toMatchObject({ ok: true, applied: false, turn: { status: "running", proposal: { id: "p1" } } });
    expect((await store.get("t1"))?.updatedAt).toBe(10);
  });

  it("cancels a proposal once and treats a repeat as already applied", async () => {
    const { store } = await open();
    await store.create(awaiting());
    const first = await store.cancel("t1", "p1", 10);
    const second = await store.cancel("t1", "p1", 11);
    expect(first).toMatchObject({ ok: true, applied: true, turn: { status: "cancelled", proposal: null, updatedAt: 10 } });
    expect(second).toMatchObject({ ok: true, applied: false, turn: { status: "cancelled", proposal: null } });
    expect((await store.get("t1"))?.updatedAt).toBe(10);
  });

  it("rejects a mismatched proposal without changing the turn", async () => {
    const { store } = await open();
    await store.create(awaiting());
    expect(await store.confirm("t1", "other", 10)).toEqual({ ok: false, error: "stale" });
    expect(await store.cancel("t1", "other", 10)).toEqual({ ok: false, error: "stale" });
    expect(await store.get("t1")).toMatchObject({ status: "awaiting_confirm", proposal: { id: "p1" }, updatedAt: 2 });
  });

  it("applies only one of two concurrent confirms", async () => {
    const { store } = await open();
    await store.create(awaiting());
    const [first, second] = await Promise.all([store.confirm("t1", "p1", 10), store.confirm("t1", "p1", 11)]);
    expect([first, second].filter((result) => result.ok && result.applied)).toHaveLength(1);
    expect([first, second].every((result) => result.ok)).toBe(true);
    expect((await store.get("t1"))?.status).toBe("running");
  });

  it("lets only one of confirm and cancel apply", async () => {
    const { store } = await open();
    await store.create(awaiting());
    const [confirmed, cancelled] = await Promise.all([store.confirm("t1", "p1", 10), store.cancel("t1", "p1", 11)]);
    const applied = [confirmed, cancelled].filter((result) => result.ok && result.applied);
    expect(applied).toHaveLength(1);
    const loser = [confirmed, cancelled].find((result) => !result.ok);
    expect(loser).toEqual({ ok: false, error: "stale" });
    const status = (await store.get("t1"))?.status;
    expect(status === "running" || status === "cancelled").toBe(true);
  });

  it("ignores and deletes turns older than 24h", async () => {
    const read = await open();
    await read.store.create(awaiting());
    read.at(1_000 + DAY_MS);
    expect(await read.store.get("t1")).toBeNull();
    await read.store.create(turn({ id: "t1", createdAt: 1_000 + DAY_MS, updatedAt: 1_000 + DAY_MS }));
    expect((await read.store.get("t1"))?.status).toBe("pending");

    const replyStore = await open();
    await replyStore.store.create(turn());
    replyStore.at(1_000 + DAY_MS);
    expect(await replyStore.store.reply("t1", { kind: "guide", text: "late" })).toEqual({ ok: false, error: "not_found" });

    const confirmStore = await open();
    await confirmStore.store.create(awaiting());
    confirmStore.at(1_000 + DAY_MS);
    expect(await confirmStore.store.confirm("t1", "p1")).toEqual({ ok: false, error: "not_found" });

    const cancelStore = await open();
    await cancelStore.store.create(awaiting());
    cancelStore.at(1_000 + DAY_MS);
    expect(await cancelStore.store.cancel("t1", "p1")).toEqual({ ok: false, error: "not_found" });
  });

  it("keeps a turn that is one millisecond inside the 24h window", async () => {
    const { store, at } = await open();
    await store.create(turn());
    at(1_000 + DAY_MS - 1);
    expect((await store.get("t1"))?.id).toBe("t1");
  });
}
