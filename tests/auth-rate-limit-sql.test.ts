import { describe, expect, it } from "vitest";
import { drizzle } from "drizzle-orm/postgres-js";
import type postgres from "postgres";
import { createPostgresAuthStore } from "@/db/auth-store";
import * as schema from "@/db/schema";

/**
 * Drizzle's postgres-js driver replaces the timestamptz serializer with an identity
 * function. A Date parameter then reaches Buffer.byteLength and throws
 * ERR_INVALID_ARG_TYPE. The in-memory auth store never runs that path.
 */
function bindLikePostgresJs(params: unknown[]) {
  for (const param of params) {
    const value = param instanceof Date ? param : param == null ? "" : String(param);
    Buffer.byteLength(value as unknown as string);
  }
}

function fakePostgres() {
  const calls: { query: string; params: unknown[] }[] = [];
  const client = Object.assign(() => {
    throw new Error("tagged postgres queries are not used");
  }, {
    options: {
      parsers: {} as Record<string, (value: string) => unknown>,
      serializers: {} as Record<string, (value: unknown) => unknown>,
    },
    unsafe(query: string, params: unknown[] = []) {
      bindLikePostgresJs(params);
      calls.push({ query, params: [...params] });
      const rows = query.toLowerCase().includes("auth_login_lockouts")
        ? [{ failures: 1, locked_until: null, updated_at: "2026-01-01T00:00:00.000Z" }]
        : query.toLowerCase().includes("returning")
          ? [{ attempts: 1 }]
          : [];
      const pending = Promise.resolve(rows) as Promise<typeof rows> & { values: () => Promise<unknown[][]> };
      pending.values = async () => rows.map((row) => Object.values(row));
      return pending;
    },
  });
  return { client: client as unknown as postgres.Sql, calls };
}

describe("auth rate limit sql params", () => {
  it("does not pass a Date into postgres-js", async () => {
    const { client, calls } = fakePostgres();
    const db = drizzle(client, { schema });
    const store = createPostgresAuthStore(db);
    const attempts = await store.hitRateLimit("magic-email:ada@bakemorepies.com", 1_700_000_000_000, 15 * 60 * 1000);
    expect(attempts).toBe(1);
    expect(calls).toHaveLength(1);
    const params = calls[0]?.params ?? [];
    expect(params.length).toBeGreaterThan(0);
    for (const param of params) {
      expect(param).not.toBeInstanceOf(Date);
    }
    expect(calls[0]?.query.toLowerCase()).toContain("auth_rate_limits");
    expect(calls[0]?.query).toContain("::timestamptz");
    expect(params.some((param) => typeof param === "string" && param.includes("T"))).toBe(true);
  });

  it("counts a lockout attempt without passing a Date into postgres-js", async () => {
    const { client, calls } = fakePostgres();
    const db = drizzle(client, { schema });
    const store = createPostgresAuthStore(db);
    const claim = await store.claimLoginAttempt("password-email:ada@bakemorepies.com", 1_700_000_000_000, 5, 15 * 60 * 1000);
    expect(claim.failures).toBe(1);
    expect(calls).toHaveLength(1);
    const params = calls[0]?.params ?? [];
    for (const param of params) {
      expect(param).not.toBeInstanceOf(Date);
    }
    const query = calls[0]?.query ?? "";
    expect(query.toLowerCase()).toContain("auth_login_lockouts");
    expect(query.toLowerCase()).toContain("on conflict");
    expect(query).toContain("failures");
    expect(query).toContain("::timestamptz");
  });

  it("reserves a claim slot without passing a Date into postgres-js", async () => {
    const { client, calls } = fakePostgres();
    const db = drizzle(client, { schema });
    const store = createPostgresAuthStore(db);
    const slot = await store.reserveClaimSlot("claim:203.0.113.10", 1_700_000_000_000, 5, 24 * 60 * 60 * 1000);
    expect(slot.reserved).toBe(true);
    expect(calls.length).toBeGreaterThan(0);
    const query = calls.map((call) => call.query).join("\n");
    expect(query.toLowerCase()).toContain("auth_login_lockouts");
    expect(query.toLowerCase()).toContain("on conflict");
    expect(query).toContain("::timestamptz");
    for (const call of calls) {
      for (const param of call.params) {
        expect(param).not.toBeInstanceOf(Date);
      }
    }
  });

  it("shows the old Date parameter still crashes postgres-js serialization", () => {
    expect(() => bindLikePostgresJs([new Date("2026-11-23T00:00:00.000Z")])).toThrow(/Date/);
  });
});
