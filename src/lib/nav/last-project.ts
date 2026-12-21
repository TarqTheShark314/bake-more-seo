export const LAST_PROJECT_KEY = "bmp-last-project-id";

export function readLastProjectId(storage: Pick<Storage, "getItem">): string | null {
  const value = storage.getItem(LAST_PROJECT_KEY)?.trim() ?? "";
  return value.length > 0 ? value : null;
}

export function writeLastProjectId(storage: Pick<Storage, "setItem">, projectId: string): void {
  storage.setItem(LAST_PROJECT_KEY, projectId);
}

export function clearLastProjectId(storage: Pick<Storage, "removeItem">): void {
  storage.removeItem(LAST_PROJECT_KEY);
}

export function resolveLastProjectId(
  storage: Pick<Storage, "getItem" | "removeItem">,
  knownIds: readonly string[],
): string | null {
  const current = readLastProjectId(storage);
  if (!current) return null;
  if (knownIds.includes(current)) return current;
  clearLastProjectId(storage);
  return null;
}
