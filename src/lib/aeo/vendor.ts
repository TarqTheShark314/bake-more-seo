import { VendorError } from "@/lib/dataforseo/types";

type Json = Record<string, unknown>;

export function isRecord(value: unknown): value is Json {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

/**
 * Reads a DataForSEO envelope and keeps the task result when `cost` is absent.
 * A missing cost is null. It is not rewritten to 0.
 */
export function readVendorTask(raw: unknown): { costUsd: number | null; result: Json } {
  if (!isRecord(raw)) throw new VendorError("Vendor returned an unreadable payload.");
  const status = finite(raw.status_code);
  if (status !== 20000) {
    throw new VendorError(text(raw.status_message) ?? "Vendor request failed.", status);
  }
  const tasks = Array.isArray(raw.tasks) ? raw.tasks : [];
  const task = tasks[0];
  if (!isRecord(task)) throw new VendorError("Vendor response did not include a task.");
  const taskStatus = finite(task.status_code);
  if (taskStatus !== 20000) {
    throw new VendorError(text(task.status_message) ?? "Vendor task failed.", taskStatus);
  }
  const results = Array.isArray(task.result) ? task.result : [];
  const result = results[0];
  return { costUsd: finite(raw.cost) ?? finite(task.cost), result: isRecord(result) ? result : {} };
}

export function finite(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

export function text(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}
