import { createHash } from "node:crypto";

const SET_FIELDS = new Set(["keywords", "targets"]);

function normalizeValue(value: unknown, key?: string): unknown {
  if (Array.isArray(value)) {
    const items = value.map((item) => normalizeValue(item));
    if (key && SET_FIELDS.has(key) && items.every((item) => typeof item === "string")) {
      return [...new Set(items as string[])].sort();
    }
    return items;
  }
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    const sorted: Record<string, unknown> = {};
    for (const childKey of Object.keys(record).sort()) {
      const child = record[childKey];
      if (child === undefined) continue;
      sorted[childKey] = normalizeValue(child, childKey);
    }
    return sorted;
  }
  return value;
}

export function canonicalParams(params: unknown): unknown {
  return normalizeValue(params);
}

export function stableStringify(params: unknown): string {
  return JSON.stringify(canonicalParams(params));
}

export function hashParams(params: unknown): string {
  return createHash("sha256").update(stableStringify(params)).digest("hex");
}

export function cacheKey(endpoint: string, params: unknown): { hash: string; canonical: unknown } {
  const canonical = canonicalParams(params);
  return { hash: hashParams(canonical), canonical };
}
