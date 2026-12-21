/** Shown when a saved brief is the one on screen. The date is the brief's own createdAt. */
export function savedBriefOpenedNote(createdAt: Date): string {
  return `Opened the saved brief from ${createdAt.toISOString().slice(0, 10)}.`;
}

export function savedBriefOpenedDate(note: string | null): string | null {
  const match = note?.match(/^Opened the saved brief from (\d{4}-\d{2}-\d{2})\.$/);
  return match?.[1] ?? null;
}
