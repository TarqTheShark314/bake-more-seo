import type { ReactNode } from "react";

export function Stat({
  label,
  value,
  note,
  title,
  win,
  compact = false,
}: {
  label: string;
  value: string;
  note?: string;
  title?: string;
  win?: boolean;
  compact?: boolean;
}) {
  return (
    <div className={`kpi${compact ? " is-compact" : ""}`} title={title}>
      <p className="l">
        {win ? <span className="win-dot" aria-hidden /> : null}
        {label}
      </p>
      <p className="v">{value}</p>
      {note ? <p className="f">{note}</p> : null}
    </div>
  );
}

export function KpiStrip({ children }: { children: ReactNode }) {
  return <section className="kpis">{children}</section>;
}
