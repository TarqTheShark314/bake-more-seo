import Link from "next/link";
import { DeltaChip, EmptyValue } from "@/components/present";
import { formatMetricValue, type Metric } from "@/lib/portfolio/metrics";
import type { PortfolioRow } from "@/lib/portfolio/load";

export type PortfolioLedger = Record<string, { spent: string; budget: string }>;

const COLUMNS: Array<{ key: keyof Pick<PortfolioRow, "aiVisibility" | "mentions" | "siteHealth" | "visibility" | "traffic" | "keywords" | "backlinks">; label: string; digits: number }> = [
  { key: "aiVisibility", label: "AI Visibility", digits: 1 },
  { key: "mentions", label: "Mentions", digits: 0 },
  { key: "siteHealth", label: "Site Health", digits: 0 },
  { key: "visibility", label: "Visibility", digits: 1 },
  { key: "traffic", label: "Traffic", digits: 0 },
  { key: "keywords", label: "Keywords", digits: 0 },
  { key: "backlinks", label: "Backlinks", digits: 0 },
];

function MetricCell({ metric, digits, emptyLabel = "Not measured", hint }: { metric: Metric; digits: number; emptyLabel?: string; hint?: string | null }) {
  if (metric.value === null || !Number.isFinite(metric.value)) {
    return (
      <td className="num">
        <EmptyValue label={emptyLabel} />
      </td>
    );
  }
  return (
    <td className="num">
      <span className="block tabular-nums">{formatMetricValue(metric.value, digits)}</span>
      {hint ? <span className="mt-1 block text-muted-foreground">{hint}</span> : null}
      <span className="mt-1 block" title="Change since the previous period">
        <DeltaChip delta={metric.delta} digits={digits} />
      </span>
    </td>
  );
}

export function PortfolioDashboard({ rows, ledger }: { rows: PortfolioRow[]; ledger?: PortfolioLedger }) {
  return (
    <section className="card overflow-hidden">
      <div className="ch">
        <h2 className="section-title">Portfolio</h2>
        <p className="sub">Change vs previous stored period. A dash is a missing measurement, not zero.</p>
      </div>
      <div className="table-wrap is-flush">
        <table className="data-table tall min-w-[64rem]">
          <thead>
            <tr>
              <th scope="col">Project</th>
              {COLUMNS.map((column) => (
                <th key={column.key} scope="col" className="num">
                  {column.label}
                </th>
              ))}
              {ledger ? (
                <th scope="col" className="num">
                  Spend / budget
                </th>
              ) : null}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id}>
                <td>
                  <Link href={`/projects/${row.id}`} className="link font-medium">
                    {row.name}
                  </Link>
                  <span className="domain-line">{row.primaryDomain}</span>
                </td>
                {COLUMNS.map((column) => (
                  <MetricCell
                    key={column.key}
                    metric={row[column.key]}
                    digits={column.digits}
                    emptyLabel={column.key === "siteHealth" ? "Not audited" : "Not measured"}
                    hint={column.key === "siteHealth" && row.siteHealthLowCoverage ? "Low coverage" : null}
                  />
                ))}
                {ledger ? (
                  <td className="num">
                    {ledger[row.id] ? (
                      <span className="tabular-nums">
                        {ledger[row.id].spent}
                        <span className="text-muted-foreground"> / {ledger[row.id].budget}</span>
                      </span>
                    ) : (
                      <span className="dash">—</span>
                    )}
                  </td>
                ) : null}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
