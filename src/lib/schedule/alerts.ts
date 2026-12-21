import { dispatchDelivery } from "@/lib/alerts/delivery";
import { evaluateClientAlerts } from "@/lib/alerts/evaluate";
import type { Stores } from "@/lib/store/types";

export async function runAlertSchedule(input: {
  stores: Stores;
  env: NodeJS.ProcessEnv;
  now?: Date;
  fetchImpl?: typeof fetch;
}): Promise<{ created: number; delivery: { sent: false; reason: string } | { sent: true; channels: Array<"email" | "slack"> } }> {
  const notices = await evaluateClientAlerts(input.stores, input.now ?? new Date());
  const delivery = await dispatchDelivery(input.env, notices, input.fetchImpl);
  return { created: notices.length, delivery };
}
