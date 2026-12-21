import type { IssueCounts } from "@/lib/schedule/audits";

export function SeverityCounts({ counts }: { counts: IssueCounts }) {
  if (counts.total === 0) return <span className="text-muted-foreground">No issues</span>;
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      <span className="badge badge-high">{counts.bySeverity.high} high</span>
      <span className="badge badge-medium">{counts.bySeverity.medium} med</span>
      <span className="badge badge-low">{counts.bySeverity.low} low</span>
    </span>
  );
}
