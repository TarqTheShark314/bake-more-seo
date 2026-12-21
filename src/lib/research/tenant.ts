import { normalizeDomain } from "@/lib/domains";
import type { Project, Stores } from "@/lib/store/types";

function host(value: string): string | null {
  try {
    return normalizeDomain(value);
  } catch {
    return null;
  }
}

/** Primary domains of other client projects. The Prospects system project is not a client site. */
export function foreignClientPrimaries(projects: Pick<Project, "id" | "primaryDomain" | "systemKey">[], projectId: string): Set<string> {
  const foreign = new Set<string>();
  for (const project of projects) {
    if (project.id === projectId || project.systemKey !== null) continue;
    const primary = host(project.primaryDomain);
    if (primary) foreign.add(primary);
  }
  return foreign;
}

export function leakedClientTargets(targets: readonly string[], foreign: Set<string>): string[] {
  const leaked: string[] = [];
  for (const target of targets) {
    const normalized = host(target);
    if (normalized && foreign.has(normalized) && !leaked.includes(normalized)) leaked.push(normalized);
  }
  return leaked;
}

export function withoutForeignClientTargets(targets: readonly string[], foreign: Set<string>): string[] {
  return targets.filter((target) => {
    const normalized = host(target);
    return normalized === null || !foreign.has(normalized);
  });
}

/**
 * Cache rows are stored per project. A list that returns another project's row is not this project's data.
 */
export function ownedCacheEntries<T extends { projectId: string }>(entries: T[], projectId: string): T[] {
  return entries.filter((entry) => entry.projectId === projectId);
}

function record(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function targetList(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null;
  const hosts = value.map((item) => (typeof item === "string" ? host(item) : null));
  if (hosts.some((item) => item === null)) return null;
  return [...new Set(hosts.filter((item): item is string => item !== null))].sort();
}

/** The task DataForSEO echoes under tasks[0].data, when the payload has one. */
export function echoedTask(raw: unknown): Record<string, unknown> | null {
  const root = record(raw);
  const tasks = root && Array.isArray(root.tasks) ? root.tasks : [];
  const task = record(tasks[0]);
  return task ? record(task.data) : null;
}

/**
 * True when the payload echoes a target or target list that is not the request.
 * A missing echo is not a conflict. Mock fixtures that omit `data` still store.
 * The Labs URL is shared by every project, so a response for another domain must not be cached here.
 */
export function echoedTaskConflicts(request: unknown, raw: unknown): boolean {
  const sent = record(request);
  const echoed = echoedTask(raw);
  if (!sent || !echoed) return false;
  if (typeof sent.target === "string" && typeof echoed.target === "string") {
    const left = host(sent.target);
    const right = host(echoed.target);
    if (left && right && left !== right) return true;
  }
  const sentTargets = targetList(sent.targets);
  const echoedTargets = targetList(echoed.targets);
  if (sentTargets && echoedTargets && sentTargets.join("\n") !== echoedTargets.join("\n")) return true;
  if (typeof sent.target1 === "string" && typeof echoed.target1 === "string" && sent.target1 !== echoed.target1) return true;
  if (typeof sent.target2 === "string" && typeof echoed.target2 === "string" && sent.target2 !== echoed.target2) return true;
  return false;
}

export async function foreignTargetsFor(stores: Stores, projectId: string, targets: readonly string[]): Promise<string[]> {
  const projects = await stores.projects.list();
  return leakedClientTargets(targets, foreignClientPrimaries(projects, projectId));
}

export function trafficEntryNamesForeign(params: unknown, rows: unknown, foreign: Set<string>): boolean {
  const targets = targetList(record(params)?.targets) ?? [];
  if (targets.some((target) => foreign.has(target))) return true;
  if (!Array.isArray(rows)) return false;
  return rows.some((row) => {
    if (!row || typeof row !== "object") return false;
    const target = (row as { target?: unknown }).target;
    const normalized = typeof target === "string" ? host(target) : null;
    return normalized !== null && foreign.has(normalized);
  });
}
