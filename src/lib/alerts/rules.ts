export const DEFAULT_RANK_DROP_POSITIONS = 5;
export const DEFAULT_HEALTH_DROP_POINTS = 5;
export const DEFAULT_TRAFFIC_DROP_PCT = 20;

export function rankDropped(delta: number | null, threshold: number): boolean {
  return delta !== null && -delta > threshold;
}

export function healthDropped(current: number | null, previous: number | null, threshold: number): boolean {
  if (current === null || previous === null) return false;
  return previous - current >= threshold;
}

export function trafficDropPct(current: number | null, previous: number | null): number | null {
  if (current === null || previous === null || previous <= 0) return null;
  return (100 * (previous - current)) / previous;
}

export function trafficDropped(current: number | null, previous: number | null, threshold: number): boolean {
  const drop = trafficDropPct(current, previous);
  return drop !== null && drop >= threshold;
}
