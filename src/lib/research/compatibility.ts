import { normalizeDomain } from "@/lib/domains";
import { emptyOutcome, type QueryOutcome } from "@/lib/research/outcome";

export type Lineage = "current" | "legacy" | "unreadable";

export type TrafficScope = {
  primaryDomain: string | null;
  competitorDomains: string[];
  locationCode: number;
  languageCode: string;
};

function host(value: string): string | null {
  try {
    return normalizeDomain(value);
  } catch {
    return null;
  }
}

function hostsOf(values: readonly string[]): string[] {
  return values.map((value) => host(value) ?? value);
}

/** A stored traffic query is current only when its domains and market match the project. */
export function trafficLineage(params: unknown, scope: TrafficScope): { lineage: Lineage; foreign: string[]; note: string | null } {
  if (!params || typeof params !== "object" || Array.isArray(params)) {
    return { lineage: "unreadable", foreign: [], note: null };
  }
  const record = params as Record<string, unknown>;
  const rawTargets = Array.isArray(record.targets) ? record.targets.filter((item): item is string => typeof item === "string") : [];
  const parsed = rawTargets.map((item) => host(item));
  if (rawTargets.length === 0 || parsed.some((item) => item === null)) {
    return { lineage: "unreadable", foreign: [], note: "This saved estimate has no readable domain list." };
  }
  const targets = parsed.filter((item): item is string => item !== null);
  const hasMarket = typeof record.location_code === "number" && typeof record.language_code === "string";
  const marketOk = hasMarket && record.location_code === scope.locationCode && record.language_code === scope.languageCode;
  const marketNote = hasMarket
    ? "This saved estimate used a different market than the project."
    : "This saved estimate has no market, so it is not the current query.";
  const primary = scope.primaryDomain ? host(scope.primaryDomain) : null;
  const competitors = new Set(hostsOf(scope.competitorDomains));

  if (!primary) {
    if (!marketOk) return { lineage: "legacy", foreign: [], note: marketNote };
    return { lineage: "current", foreign: [], note: null };
  }
  if (!targets.includes(primary)) return { lineage: "unreadable", foreign: [], note: null };
  const foreign = targets.filter((item) => item !== primary && !competitors.has(item));
  // A domain outside this project is dropped. It is not shown, and it is not named.
  if (foreign.length > 0) return { lineage: "unreadable", foreign, note: null };
  if (!marketOk) return { lineage: "legacy", foreign: [], note: marketNote };
  return { lineage: "current", foreign: [], note: null };
}

function allowedHosts(scope: { primaryDomain: string | null; competitorDomains: string[] }): Set<string> | null {
  const primary = scope.primaryDomain ? host(scope.primaryDomain) : null;
  if (!primary) return null;
  const allowed = new Set<string>([primary]);
  for (const domain of scope.competitorDomains) {
    const normalized = host(domain);
    if (normalized) allowed.add(normalized);
  }
  return allowed;
}

/** Row targets on a saved traffic estimate. Unreadable targets are omitted. */
export function trafficRowHosts(rows: unknown): string[] {
  if (!Array.isArray(rows)) return [];
  const hosts: string[] = [];
  for (const row of rows) {
    if (!row || typeof row !== "object") continue;
    const target = (row as { target?: unknown }).target;
    if (typeof target !== "string") continue;
    const normalized = host(target);
    if (normalized) hosts.push(normalized);
  }
  return hosts;
}

/** True when the saved query and every row stay on this project's domain and competitors. */
export function savedTrafficInScope(params: unknown, rows: unknown, scope: TrafficScope): boolean {
  if (trafficLineage(params, scope).lineage === "unreadable") return false;
  const allowed = allowedHosts(scope);
  if (!allowed) return true;
  return trafficRowHosts(rows).every((target) => allowed.has(target));
}

export function filterTrafficRows<T extends { target: string }>(rows: T[], scope: TrafficScope): T[] {
  const allowed = allowedHosts(scope);
  if (!allowed) return rows;
  return rows.filter((row) => {
    const normalized = host(row.target);
    return normalized !== null && allowed.has(normalized);
  });
}

/** Names a partial current estimate. A full competitor set has no extra claim. */
export function trafficScopeNote(params: unknown, scope: TrafficScope): string | null {
  if (trafficLineage(params, scope).lineage !== "current") return null;
  if (!params || typeof params !== "object" || Array.isArray(params)) return null;
  const raw = (params as { targets?: unknown }).targets;
  if (!Array.isArray(raw)) return null;
  const targets = raw.filter((item): item is string => typeof item === "string").map((item) => host(item)).filter((item): item is string => item !== null);
  const primary = scope.primaryDomain ? host(scope.primaryDomain) : null;
  const omitted = scope.competitorDomains.filter((domain) => {
    const normalized = host(domain);
    return normalized !== null && !targets.includes(normalized);
  });
  if (!primary || omitted.length === 0) return null;
  return `This estimate compared ${targets.join(", ")}. It did not include ${omitted.join(", ")}.`;
}

export type SavedGapItem = {
  list: "missing" | "weak";
  keyword: string;
  bestCompetitor: string;
  competitors: Array<{ domain: string }>;
};

export type SavedGapRun<T extends SavedGapItem> = {
  id: string;
  competitors: string[];
  locationCode: number;
  languageCode: string;
  createdAt: Date;
  items: T[];
};

export type CompetitorGapView<T extends SavedGapItem> = {
  runId: string | null;
  checkedCompetitors: string[];
  scopeNote: string | null;
  legacy: { note: string; runId: string; createdAt: string } | null;
  missing: QueryOutcome<T> | null;
  weak: QueryOutcome<T> | null;
};

function projectSpellings(domains: string[], scopeDomains: string[]): string[] {
  const byHost = new Map<string, string>();
  for (const domain of scopeDomains) {
    const normalized = host(domain);
    if (normalized) byHost.set(normalized, domain);
  }
  return domains.map((domain) => byHost.get(host(domain) ?? domain) ?? domain);
}

/** Newest compatible saved gap, plus the newest incompatible run. Mode is not copied from another cache. */
export function buildCompetitorGapView<T extends SavedGapItem>(
  runs: SavedGapRun<T>[],
  scope: { competitorDomains: string[]; locationCode: number; languageCode: string },
): CompetitorGapView<T> {
  const ordered = [...runs].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  const current = ordered.find((run) => gapRunLineage(run, scope).lineage === "current") ?? null;
  const legacyRun = ordered.find((run) => run !== current && gapRunLineage(run, scope).lineage === "legacy") ?? null;
  const checked = current ? projectSpellings(current.competitors, scope.competitorDomains) : scope.competitorDomains.slice(0, 1);
  const omitted = scope.competitorDomains.filter((domain) => !checked.includes(domain));
  const scopeNote = current
    ? [
        `Saved gap for ${checked.join(", ")}.`,
        omitted.length > 0 ? `It is not a gap for ${omitted.join(", ")}.` : null,
        "Provider mode was not stored on this saved gap, so it is not labeled live or simulated.",
      ]
        .filter(Boolean)
        .join(" ")
    : null;
  const outcome = (rows: T[], createdAt: Date) =>
    rows.length === 0
      ? null
      : emptyOutcome("labs.domain_intersection", null, {
          rows,
          meta: { totalCount: rows.length, itemsCount: rows.length },
          recorded: false,
          servedFrom: "cache",
          dataSource: null,
          fetchedAt: createdAt.toISOString(),
          expiresAt: createdAt.toISOString(),
        });
  return {
    runId: current?.id ?? null,
    checkedCompetitors: checked,
    scopeNote,
    legacy: legacyRun
      ? {
          note: gapRunLineage(legacyRun, scope).note ?? "This saved gap does not match the current competitors.",
          runId: legacyRun.id,
          createdAt: legacyRun.createdAt.toISOString(),
        }
      : null,
    missing: current ? outcome(current.items.filter((item) => item.list === "missing"), current.createdAt) : null,
    weak: current ? outcome(current.items.filter((item) => item.list === "weak"), current.createdAt) : null,
  };
}

export function gapRunLineage(
  run: {
    competitors: string[];
    locationCode: number;
    languageCode: string;
    items?: Array<{ bestCompetitor: string; competitors: Array<{ domain: string }> }>;
  } | null,
  scope: { competitorDomains: string[]; locationCode: number; languageCode: string },
): { lineage: "current" | "legacy" | "none"; note: string | null } {
  if (!run) return { lineage: "none", note: null };
  const saved = new Set(hostsOf(scope.competitorDomains));
  const competitors = hostsOf(run.competitors);
  const foreign = competitors.filter((domain) => !saved.has(domain));
  const marketOk = run.locationCode === scope.locationCode && run.languageCode === scope.languageCode;
  const named = (run.items ?? []).flatMap((item) => [item.bestCompetitor, ...item.competitors.map((row) => row.domain)]);
  const itemForeign = named.some((name) => {
    const normalized = host(name) ?? name;
    return !saved.has(normalized);
  });
  const itemOffRun = named.some((name) => {
    const normalized = host(name) ?? name;
    return !competitors.includes(normalized);
  });
  // Another client's domain, or any domain that is not a saved competitor, is not a result.
  if (foreign.length > 0 || itemForeign) return { lineage: "none", note: null };
  if (!marketOk || itemOffRun) {
    return {
      lineage: "legacy",
      note: "Saved gap for the current competitors used a different market or competitor list. It is kept and is not the current selection.",
    };
  }
  return { lineage: "current", note: null };
}
