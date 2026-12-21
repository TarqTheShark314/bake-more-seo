import { neonConfig, Pool } from "@neondatabase/serverless";
import { drizzle } from "drizzle-orm/neon-serverless";
import ws from "ws";
import * as schema from "@/db/schema";
import { DB_CONNECT_TIMEOUT_MS } from "@/db/operator-connect";

neonConfig.webSocketConstructor = ws;

/** WebSocket pool over port 443. A neon-http query cannot hold the spend transaction. */
export function createNeonOperatorDb(url: string) {
  const pool = new Pool({
    connectionString: url,
    connectionTimeoutMillis: DB_CONNECT_TIMEOUT_MS,
    max: 1,
  });
  const db = drizzle(pool, { schema });
  return {
    db,
    close: async () => {
      await pool.end();
    },
  };
}
