import { drizzle, type PostgresJsDatabase } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "@/db/schema";

type Database = PostgresJsDatabase<typeof schema>;

const globalForDb = globalThis as unknown as { sql?: ReturnType<typeof postgres>; db?: Database };

export function getDatabaseUrl(): string {
  const url = process.env.DATABASE_URL;
  if (!url) {
    throw new Error("DATABASE_URL is not set. Copy .env.example to .env.local and start Postgres.");
  }
  return url;
}

export function getDb(): Database {
  if (!globalForDb.db) {
    const sql = postgres(getDatabaseUrl(), {
      max: 1,
      prepare: false,
      connect_timeout: 10,
    });
    globalForDb.sql = sql;
    globalForDb.db = drizzle(sql, { schema });
  }
  return globalForDb.db;
}

export async function closeDb(): Promise<void> {
  await globalForDb.sql?.end({ timeout: 5 });
  globalForDb.sql = undefined;
  globalForDb.db = undefined;
}
