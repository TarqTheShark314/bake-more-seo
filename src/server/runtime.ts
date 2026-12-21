import { createPostgresStores } from "@/db/store";
import { createDataForSeoClient } from "@/lib/dataforseo/client";
import { resolveDataForSeoConfig, type DataForSeoConfig } from "@/lib/dataforseo/config";
import { budgetSourceFor } from "@/lib/research/service";
import type { Stores } from "@/lib/store/types";

export type AppRuntime = {
  stores: Stores;
  client: ReturnType<typeof createDataForSeoClient>;
  config: DataForSeoConfig;
  budgetSource: "live" | "mock";
};

export function getRuntime(): AppRuntime {
  const env = process.env;
  return {
    stores: createPostgresStores(),
    client: createDataForSeoClient(env),
    config: resolveDataForSeoConfig(env),
    budgetSource: budgetSourceFor(env),
  };
}

export function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}
