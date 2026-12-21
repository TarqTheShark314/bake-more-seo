import { sql } from "drizzle-orm";
import { closeDb, getDb } from "@/db/client";
import { createPostgresStores } from "@/db/store";
import type { Stores } from "@/lib/store/types";

export const DB_CONNECT_TIMEOUT_MS = 15_000;

type Database = ReturnType<typeof getDb>;

export function redactDbError(error: unknown): { message: string; code: string | null } {
  const record = error && typeof error === "object" ? (error as { message?: unknown; code?: unknown }) : {};
  const raw = error instanceof Error ? error.message : typeof record.message === "string" ? record.message : String(error);
  const code = typeof record.code === "string" ? record.code : null;
  const message = raw
    .replace(/postgres(?:ql)?:\/\/\S+/gi, "[redacted]")
    .replace(/\/\/[^/\s:]+:[^@\s/]+@/g, "//[redacted]@");
  return { message, code };
}

export function withDbTimeout<T>(work: Promise<T>, ms = DB_CONNECT_TIMEOUT_MS): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      const error = new Error(`Database connection timed out after ${ms}ms.`);
      (error as { code?: string }).code = "CONNECT_TIMEOUT";
      reject(error);
    }, ms);
    work.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

async function probe(db: Database): Promise<void> {
  await withDbTimeout(db.execute(sql`select 1`));
}

/**
 * Operator scripts only. The app runtime keeps postgres.js.
 * `DB_DRIVER=neon-http` uses Neon's WebSocket pool on port 443, because the
 * retry's spend reservation needs a transaction and an advisory lock.
 * The HTTP query driver cannot hold that transaction.
 */
export async function openOperatorDatabase(env: NodeJS.ProcessEnv = process.env): Promise<{ stores: Stores; close: () => Promise<void> }> {
  const driver = env.DB_DRIVER ?? "";
  if (driver !== "" && driver !== "neon-http") {
    const error = new Error("DB_DRIVER must be neon-http or unset.");
    (error as { code?: string }).code = "DB_DRIVER";
    throw error;
  }
  if (!env.DATABASE_URL) {
    const error = new Error("DATABASE_URL is not set.");
    (error as { code?: string }).code = "DATABASE_URL";
    throw error;
  }
  if (driver === "neon-http") {
    const { createNeonOperatorDb } = await import("@/db/neon-operator");
    const opened = createNeonOperatorDb(env.DATABASE_URL);
    const db = opened.db as unknown as Database;
    await probe(db);
    return { stores: createPostgresStores(db), close: opened.close };
  }
  const db = getDb();
  await probe(db);
  return { stores: createPostgresStores(db), close: closeDb };
}
