const WINDOW_MS = 10_000;

type Slot<T> = {
  promise: Promise<T>;
  pending: boolean;
  settledAt: number | null;
  timer: ReturnType<typeof setTimeout> | null;
};

const slots = new Map<string, Slot<unknown>>();

let clock = () => Date.now();

function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record)
      .sort()
      .map((key) => `${key}:${stable(record[key])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

export function paidRequestKey(projectId: string, action: string, payload: unknown): string {
  return `${projectId}\u0000${action}\u0000${stable(payload)}`;
}

function prune(now: number) {
  for (const [key, slot] of slots) {
    if (!slot.pending && slot.settledAt !== null && now - slot.settledAt >= WINDOW_MS) {
      if (slot.timer) clearTimeout(slot.timer);
      slots.delete(key);
    }
  }
}

/** Identical paid work shares one result while it is running, and for 10 seconds after it settles. */
export function dedupePaid<T>(key: string, now: number, run: () => Promise<T>): Promise<T> {
  prune(now);
  const existing = slots.get(key) as Slot<T> | undefined;
  if (existing && (existing.pending || (existing.settledAt !== null && now - existing.settledAt < WINDOW_MS))) return existing.promise;
  const slot: Slot<T> = { promise: undefined as unknown as Promise<T>, pending: true, settledAt: null, timer: null };
  const promise = run().finally(() => {
    slot.pending = false;
    slot.settledAt = clock();
    slot.timer = setTimeout(() => {
      if (slots.get(key) === slot) slots.delete(key);
    }, WINDOW_MS);
    slot.timer.unref?.();
  });
  slot.promise = promise;
  slots.set(key, slot as Slot<unknown>);
  return promise;
}

export function setPaidDedupeClock(read: () => number) {
  clock = read;
}

export function paidDedupeSize(now = clock()): number {
  prune(now);
  return slots.size;
}

export function resetPaidDedupe(): void {
  for (const slot of slots.values()) {
    if (slot.timer) clearTimeout(slot.timer);
  }
  slots.clear();
  clock = () => Date.now();
}
