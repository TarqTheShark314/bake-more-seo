import { VendorError } from "@/lib/dataforseo/types";
import { NO_OVERVIEW } from "@/lib/aeo/grok-route";
import { citationHost, mentionsBrand } from "@/lib/aeo/text";

export type PromptAioParsed = {
  origin: "live" | "error";
  mentioned: boolean;
  citedUrl: string | null;
  rankInAnswer: number | null;
  competitorsNamed: string[];
  excerpt: string | null;
  costUsd: number | null;
};

type Json = Record<string, unknown>;

function isRecord(value: unknown): value is Json {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function num(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function str(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function empty(excerpt: string, costUsd: number | null): PromptAioParsed {
  return {
    origin: "live",
    mentioned: false,
    citedUrl: null,
    rankInAnswer: null,
    competitorsNamed: [],
    excerpt,
    costUsd,
  };
}

/**
 * One organic advanced task. Citation order is the reference index.
 * A host mention without an ordered list does not become position 1.
 * A missing numeric cost does not turn a completed SERP into an error.
 */
export function promptAioFromSerp(raw: unknown, domain: string, competitors: string[]): PromptAioParsed {
  if (!isRecord(raw)) throw new VendorError("Vendor returned an unreadable payload.");
  const status = num(raw.status_code);
  if (status !== 20000) throw new VendorError(str(raw.status_message) ?? "Vendor request failed.", status);
  const tasks = Array.isArray(raw.tasks) ? raw.tasks : [];
  const task = tasks[0];
  if (!isRecord(task)) throw new VendorError("Vendor response did not include a task.");
  const taskStatus = num(task.status_code);
  // "Task completed with partial results" still returns the first page. Keep it when it has items.
  if (taskStatus !== 20000 && !hasItems(task)) throw new VendorError(str(task.status_message) ?? "Vendor task failed.", taskStatus);
  const costUsd = num(raw.cost) ?? num(task.cost);
  const results = Array.isArray(task.result) ? task.result : [];
  const result = results[0];
  const items = isRecord(result) && Array.isArray(result.items) ? result.items.filter(isRecord) : [];
  const overview = items.find((item) => item.type === "ai_overview");
  const requestedAsync = isRecord(task.data) && task.data.load_async_ai_overview === true;
  if (!overview) {
    if (!requestedAsync) return empty("Google AI Overview was not loaded. Absence was not recorded.", costUsd);
    return empty(NO_OVERVIEW, costUsd);
  }

  const ordered = Array.isArray(overview.references);
  const references = Array.isArray(overview.references) ? overview.references.filter(isRecord) : [];
  const urls = references.map((entry) => str(entry.url)).filter((url): url is string => Boolean(url));
  const text = [str(overview.text), str(overview.markdown)].filter((part): part is string => part !== null).join("\n");
  const primary = citationHost(domain);
  const hosts = urls.map((url) => citationHost(url));
  const primaryIndex = hosts.findIndex((host) => host === primary);
  const looseUrl = str(overview.url);
  const looseHost = looseUrl ? citationHost(looseUrl) : "";
  const mentioned = primaryIndex >= 0 || looseHost === primary || mentionsBrand(text, domain);
  const citedUrl = primaryIndex >= 0 ? urls[primaryIndex]! : looseHost === primary ? looseUrl : null;
  const competitorsNamed = competitors.filter((name) => hosts.includes(citationHost(name)) || (looseHost.length > 0 && looseHost === citationHost(name)));
  return {
    origin: "live",
    mentioned,
    citedUrl,
    rankInAnswer: ordered && primaryIndex >= 0 ? primaryIndex + 1 : null,
    competitorsNamed,
    excerpt: text.trim() || null,
    costUsd,
  };
}

function hasItems(task: Record<string, unknown>): boolean {
  const results = Array.isArray(task.result) ? task.result : [];
  const first = results[0];
  return isRecord(first) && Array.isArray(first.items) && first.items.length > 0;
}
