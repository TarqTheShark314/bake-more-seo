import type { ReactNode } from "react";
import { formatMetricDelta } from "@/lib/portfolio/metrics";

export function DeltaChip({ delta, digits = 0 }: { delta: number | null; digits?: number }) {
  if (delta === null || !Number.isFinite(delta)) return <span className="dash">—</span>;
  const tone = delta > 0 ? "up" : delta < 0 ? "dn" : "flat";
  return <span className={`d ${tone}`}>{formatMetricDelta(delta, digits)}</span>;
}

export function StatusPill({
  tone,
  children,
}: {
  tone: "good" | "warn" | "bad" | "info" | "mute" | "out";
  children: ReactNode;
}) {
  return (
    <span className={`pill p-${tone}`}>
      {tone === "out" ? null : <i aria-hidden />}
      {children}
    </span>
  );
}

export function EmptyValue({ label = "Not measured" }: { label?: string }) {
  return (
    <span className="empty-value">
      <span className="dash">—</span>
      <StatusPill tone="out">{label}</StatusPill>
    </span>
  );
}

export function CostChip({ children }: { children: ReactNode }) {
  return <span className="btn-cost">{children}</span>;
}
