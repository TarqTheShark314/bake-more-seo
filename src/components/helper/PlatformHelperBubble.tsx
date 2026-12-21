"use client";

import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { HelperMessage } from "@/components/helper/HelperMarkdown";
import { parseProjectIdFromPath, prepareHelperReply } from "@/lib/helper/nav";
import { HELPER_POLL_GIVE_UP_MS, HELPER_STILL_RUNNING, helperPollGiveUp } from "@/lib/helper/turn-decision";
import type { HelperProposal, HelperTurnStatus } from "@/lib/helper/types";

export const HELPER_SUGGESTIONS: { label: string; message: string }[] = [
  { label: "Run site audit", message: "Run a site audit for this project." },
  { label: "Refresh keywords", message: "Refresh keyword research for this project." },
  { label: "Open Quick wins", message: "Where is Quick wins for this project?" },
];

const UNCONFIGURED = "Helper is not configured yet (missing webhook env).";
const EMPTY_COPY = "Ask where something lives, or ask me to run an audit / refresh.";
const SESSION_KEY = "bmp-helper-session:v1";

type HelperProject = { id: string; primaryDomain: string };

type ChatLine = {
  key: string;
  role: "user" | "helper";
  text: string;
  turnId?: string;
  pending?: boolean;
  proposalId?: string | null;
};

type TurnPayload = {
  status?: HelperTurnStatus;
  replyText?: string | null;
  error?: string | null;
  proposal?: HelperProposal | null;
  idempotent?: boolean;
};

function helperSessionId(): string {
  try {
    const existing = window.sessionStorage.getItem(SESSION_KEY);
    if (existing) return existing;
    const created = window.crypto.randomUUID();
    window.sessionStorage.setItem(SESSION_KEY, created);
    return created;
  } catch {
    return window.crypto.randomUUID();
  }
}

function turnSettled(turn: TurnPayload): boolean {
  if (turn.status === "done" || turn.status === "cancelled" || turn.status === "error") return true;
  return turn.status === "awaiting_confirm" && Boolean(turn.replyText);
}

function lineText(turn: TurnPayload, previous: string): string {
  if (turn.status === "cancelled") return "Cancelled. I didn't run that.";
  if (turn.status === "running" || turn.status === "pending") return previous;
  return turn.replyText || turn.error || previous;
}

export function PlatformHelperBubble({ projects }: { projects: HelperProject[] }) {
  const pathname = usePathname() || "/";
  const projectId = parseProjectIdFromPath(pathname);
  const domain = projects.find((project) => project.id === projectId)?.primaryDomain ?? null;
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [deciding, setDeciding] = useState(false);
  const [lines, setLines] = useState<ChatLine[]>([]);
  const [pollTurnId, setPollTurnId] = useState<string | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const pollPhase = useRef<"pending" | "running">("pending");

  useEffect(() => {
    if (open) inputRef.current?.focus();
  }, [open]);

  useEffect(() => {
    const list = listRef.current;
    if (!list) return;
    list.scrollTop = list.scrollHeight;
  }, [lines, open]);

  useEffect(() => {
    if (!pollTurnId) return;
    let stopped = false;
    let delay = 1500;
    const started = Date.now();
    let timer = 0;

    function giveUp() {
      if (stopped) return;
      const decision = helperPollGiveUp({ status: pollPhase.current, elapsedMs: HELPER_POLL_GIVE_UP_MS });
      const text = decision.text ?? HELPER_STILL_RUNNING;
      setLines((current) =>
        current.map((line) => (line.turnId === pollTurnId ? { ...line, text, pending: false, proposalId: null } : line)),
      );
      setPollTurnId(null);
    }

    const pollInFlight = { current: false };
    async function tick() {
      if (stopped || pollInFlight.current) return;
      pollInFlight.current = true;
      try {
        const decision = helperPollGiveUp({ status: pollPhase.current, elapsedMs: Date.now() - started });
        if (decision.stop) {
          giveUp();
          return;
        }
        try {
          const response = await fetch(`/api/helper/turns/${pollTurnId}`, { cache: "no-store" });
          if (stopped) return;
          if (!response.ok) {
            giveUp();
            return;
          }
          const turn = (await response.json()) as TurnPayload;
          if (stopped || typeof turn.status !== "string") return;
          if (turn.status === "running") pollPhase.current = "running";
          const settled = turnSettled(turn);
          setLines((current) =>
            current.map((line) => {
              if (line.turnId !== pollTurnId) return line;
              return {
                ...line,
                text: prepareHelperReply(lineText(turn, line.text), projectId),
                pending: !settled,
                proposalId: turn.status === "awaiting_confirm" ? (turn.proposal?.id ?? null) : null,
              };
            }),
          );
          if (settled) setPollTurnId(null);
        } catch {
          if (!stopped) giveUp();
        }
      } finally {
        pollInFlight.current = false;
      }
    }

    function schedule() {
      timer = window.setTimeout(() => {
        void tick().finally(() => {
          if (stopped) return;
          delay = Math.min(8_000, Math.round(delay * 1.6));
          schedule();
        });
      }, delay);
    }

    void tick();
    schedule();
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
  }, [pollTurnId, projectId]);

  async function send(text: string) {
    const message = text.trim();
    if (!message || sending || pollTurnId || deciding) return;
    const helperKey = crypto.randomUUID();
    setDraft("");
    setSending(true);
    setLines((current) => [
      ...current,
      { key: crypto.randomUUID(), role: "user", text: message },
      { key: helperKey, role: "helper", text: "Looking…", pending: true },
    ]);
    try {
      const response = await fetch("/api/helper/chat", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ sessionId: helperSessionId(), message, path: pathname, projectId, domain }),
      });
      const payload = (await response.json().catch(() => null)) as { turnId?: string; error?: string } | null;
      if (response.status === 503) {
        setLines((current) => current.map((line) => (line.key === helperKey ? { ...line, text: UNCONFIGURED, pending: false } : line)));
        return;
      }
      const turnId = payload?.turnId;
      if (!response.ok || !turnId) {
        setLines((current) =>
          current.map((line) => (line.key === helperKey ? { ...line, text: payload?.error || "I couldn't send that. Try again.", pending: false } : line)),
        );
        return;
      }
      setLines((current) => current.map((line) => (line.key === helperKey ? { ...line, turnId, pending: true } : line)));
      pollPhase.current = "pending";
      setPollTurnId(turnId);
    } catch {
      setLines((current) =>
        current.map((line) => (line.key === helperKey ? { ...line, text: "I couldn't send that. Try again.", pending: false } : line)),
      );
    } finally {
      setSending(false);
    }
  }

  async function decide(turnId: string, proposalId: string, decision: "confirm" | "cancel") {
    if (deciding) return;
    setDeciding(true);
    try {
      const response = await fetch("/api/helper/confirm", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ turnId, proposalId, decision }),
      });
      const turn = (await response.json().catch(() => null)) as TurnPayload | null;
      if (turn?.idempotent) {
        setLines((current) =>
          current.map((line) => (line.turnId === turnId ? { ...line, text: HELPER_STILL_RUNNING, pending: false, proposalId: null } : line)),
        );
        setPollTurnId(null);
        return;
      }
      if (!turn || turn.status === "error" || !response.ok) {
        const text = turn?.error || turn?.replyText || "I couldn't update that.";
        setLines((current) => current.map((line) => (line.turnId === turnId ? { ...line, text, pending: false, proposalId: null } : line)));
        setPollTurnId(null);
        return;
      }
      if (decision === "cancel" || turn.status === "cancelled") {
        setLines((current) =>
          current.map((line) => (line.turnId === turnId ? { ...line, text: "Cancelled. I didn't run that.", pending: false, proposalId: null } : line)),
        );
        setPollTurnId(null);
        return;
      }
      setLines((current) =>
        current.map((line) => (line.turnId === turnId ? { ...line, text: "Running that now…", pending: true, proposalId: null } : line)),
      );
      pollPhase.current = "running";
      setPollTurnId(turnId);
    } catch {
      setLines((current) =>
        current.map((line) => (line.turnId === turnId ? { ...line, text: "I couldn't update that. Try again.", pending: false } : line)),
      );
    } finally {
      setDeciding(false);
    }
  }

  const busy = sending || deciding || Boolean(pollTurnId);

  if (!open) {
    return (
      <button
        type="button"
        className="btn btn-primary helper-fab fixed bottom-5 right-5 z-40 p-0"
        style={{ width: 56, height: 56, borderRadius: 9999 }}
        aria-label="Open Bake More SEO helper"
        onClick={() => setOpen(true)}
      >
        <ChatMark />
      </button>
    );
  }

  return (
    <section
      className="card fixed bottom-5 right-5 z-40 flex w-[min(360px,calc(100vw-2.5rem))] max-h-[min(560px,calc(100vh-2.5rem))] flex-col overflow-hidden"
      aria-label="Bake More SEO helper"
    >
      <header className="flex items-center justify-between gap-2 border-b border-border px-3 py-2">
        <h2 className="text-sm font-semibold">Bake More SEO</h2>
        <button type="button" className="btn btn-ghost btn-tiny" onClick={() => setOpen(false)} aria-label="Close Bake More SEO helper">
          Close
        </button>
      </header>
      <div ref={listRef} className="flex min-h-48 flex-1 flex-col gap-2 overflow-y-auto px-3 py-3" aria-live="polite">
        {lines.length === 0 ? <p className="text-sm text-muted-foreground">{EMPTY_COPY}</p> : null}
        {lines.map((line) => {
          const turnId = line.turnId;
          const proposalId = line.proposalId;
          return (
            <div key={line.key} className={line.role === "user" ? "max-w-[18rem] self-end" : "max-w-[18rem] self-start"}>
              <div className={`rounded-md px-3 py-2 text-sm ${line.role === "user" ? "bg-muted" : "border border-border"}`}>
                <HelperMessage role={line.role} text={line.text} projectId={projectId} />
              </div>
              {line.role === "helper" && turnId && proposalId ? (
                <div className="mt-2 flex gap-2">
                  <button type="button" className="btn btn-primary btn-tiny" disabled={deciding} onClick={() => void decide(turnId, proposalId, "confirm")}>
                    Confirm
                  </button>
                  <button type="button" className="btn btn-secondary btn-tiny" disabled={deciding} onClick={() => void decide(turnId, proposalId, "cancel")}>
                    Cancel
                  </button>
                </div>
              ) : null}
            </div>
          );
        })}
      </div>
      <div className="flex flex-wrap gap-2 border-t border-border px-3 py-2">
        {HELPER_SUGGESTIONS.map((suggestion) => (
          <button key={suggestion.label} type="button" className="btn btn-secondary btn-tiny" disabled={busy} onClick={() => void send(suggestion.message)}>
            {suggestion.label}
          </button>
        ))}
      </div>
      <form
        className="flex items-center gap-2 border-t border-border p-3"
        onSubmit={(event) => {
          event.preventDefault();
          void send(draft);
        }}
      >
        <label className="sr-only" htmlFor="helper-message">
          Message
        </label>
        <div className="min-w-0 flex-1">
          <input
            ref={inputRef}
            id="helper-message"
            className="input"
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            placeholder="Ask the helper"
            disabled={busy}
          />
        </div>
        <button type="submit" className="btn btn-primary" disabled={busy || draft.trim().length === 0}>
          Send
        </button>
      </form>
    </section>
  );
}

function ChatMark() {
  return (
    <svg width="22" height="22" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden>
      <path d="M3 3.5h10v7.2H6.2L3 13z" />
    </svg>
  );
}
