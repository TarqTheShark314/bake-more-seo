import { formatCount, formatDecimal, formatUsd } from "@/lib/format";
import type { BacklinkRow, DomainHistoryRow, IntersectionRow, KeywordMetricRow, RankedKeywordRow, ReferringDomainRow, RelevantPageRow, TrafficRow } from "@/lib/dataforseo/types";
import type { GapItem } from "@/lib/research/gap";

export function KeywordTable({ rows }: { rows: KeywordMetricRow[] }) {
  return (
    <Table>
      <thead>
        <tr>
          <Th>Keyword</Th>
          <Th align="right" title="Google Ads search volume (keyword_info.search_volume). Close variants can share one number. Clickstream adjustment is off.">Volume</Th>
          <Th align="right" title="DataForSEO keyword difficulty, 0–100. A blank means the field was absent. 0 is a zero the provider returned, not a missing value.">Difficulty</Th>
          <Th align="right">CPC</Th>
          <Th>Competition</Th>
          <Th>Intent</Th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.keyword}>
            <Td emphasis>{row.keyword}</Td>
            <Td align="right">{formatCount(row.searchVolume)}</Td>
            <Td align="right"><Difficulty value={row.keywordDifficulty} /></Td>
            <Td align="right">{row.cpc === null ? "—" : formatUsd(row.cpc, 2)}</Td>
            <Td>{row.competitionLevel ?? "—"}</Td>
            <Td>{row.intent ?? "—"}</Td>
          </tr>
        ))}
      </tbody>
    </Table>
  );
}

export function RankedTable({ rows }: { rows: RankedKeywordRow[] }) {
  return (
    <Table>
      <thead>
        <tr>
          <Th align="right">Pos</Th>
          <Th>Keyword</Th>
          <Th align="right">Volume</Th>
          <Th align="right" title="Keyword difficulty">Difficulty</Th>
          <Th align="right" title="Estimated traffic">Est. traffic</Th>
          <Th>URL</Th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={`${row.keyword}-${row.url ?? ""}`}>
            <Td align="right"><Position value={row.position} /></Td>
            <Td emphasis>
              {row.keyword}
              {row.resultType ? <SerpTag value={row.resultType} /> : null}
            </Td>
            <Td align="right">{formatCount(row.searchVolume)}</Td>
            <Td align="right"><Difficulty value={row.keywordDifficulty} /></Td>
            <Td align="right">{formatDecimal(row.etv, 0)}</Td>
            <Td>
              {row.url ? (
                <a href={row.url} className="link url truncate-url" title={row.url} rel="noreferrer">
                  {row.url.replace(/^https?:\/\//, "")}
                </a>
              ) : (
                "—"
              )}
            </Td>
          </tr>
        ))}
      </tbody>
    </Table>
  );
}

export function IntersectionTable({
  rows,
  primaryLabel,
  competitorLabel,
  showCompetitor,
}: {
  rows: IntersectionRow[];
  primaryLabel: string;
  competitorLabel: string;
  showCompetitor: boolean;
}) {
  return (
    <Table>
      <thead>
        <tr>
          <Th>Keyword</Th>
          <Th align="right">Volume</Th>
          <Th align="right" title="Keyword difficulty">Difficulty</Th>
          <Th align="right">{primaryLabel}</Th>
          {showCompetitor ? <Th align="right">{competitorLabel}</Th> : null}
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.keyword}>
            <Td>{row.keyword}</Td>
            <Td align="right">{formatCount(row.searchVolume)}</Td>
            <Td align="right">{formatCount(row.keywordDifficulty)}</Td>
            <Td align="right">{row.target1Position === null ? "—" : `#${row.target1Position}`}</Td>
            {showCompetitor ? <Td align="right">{row.target2Position === null ? "—" : `#${row.target2Position}`}</Td> : null}
          </tr>
        ))}
      </tbody>
    </Table>
  );
}

export function GapTable({ rows }: { rows: GapItem[] }) {
  return (
    <Table>
      <thead>
        <tr>
          <Th>Keyword</Th>
          <Th align="right">Volume</Th>
          <Th align="right" title="Keyword difficulty">Difficulty</Th>
          <Th>Intent</Th>
          <Th align="right">Our position</Th>
          <Th>Best competitor</Th>
          <Th align="right">Score</Th>
          <Th>Competitor positions</Th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={`${row.list}-${row.keyword}`}>
            <Td>{row.keyword}</Td>
            <Td align="right">{formatCount(row.searchVolume)}</Td>
            <Td align="right">{formatCount(row.keywordDifficulty)}</Td>
            <Td>{row.intent ?? "—"}</Td>
            <Td align="right">{row.ourPosition === null ? "—" : formatCount(row.ourPosition)}</Td>
            <Td>
              <span className="font-mono text-xs">{row.bestCompetitor}</span>
            </Td>
            <Td align="right">{row.score === null ? "—" : formatDecimal(row.score, 4)}</Td>
            <Td>{row.competitors.map((competitor) => `${competitor.domain}:${competitor.position ?? ""}`).join("; ")}</Td>
          </tr>
        ))}
      </tbody>
    </Table>
  );
}

export function RelevantPagesTable({ rows }: { rows: RelevantPageRow[] }) {
  return (
    <Table>
      <thead>
        <tr>
          <Th>URL</Th>
          <Th align="right">Estimated traffic</Th>
          <Th align="right">Keywords</Th>
          <Th align="right">Keywords in position 1</Th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.url}>
            <Td>
              <a href={row.url} className="link url truncate-url" title={row.url} rel="noreferrer">
                {row.url.replace(/^https?:\/\//, "")}
              </a>
            </Td>
            <Td align="right">{formatDecimal(row.organicEtv, 0)}</Td>
            <Td align="right">{formatCount(row.organicCount)}</Td>
            <Td align="right">{formatCount(row.organicPos1)}</Td>
          </tr>
        ))}
      </tbody>
    </Table>
  );
}

export function DomainHistoryTable({ rows }: { rows: DomainHistoryRow[] }) {
  return (
    <Table>
      <thead>
        <tr>
          <Th>Month</Th>
          <Th align="right">Keywords</Th>
          <Th align="right">Estimated traffic</Th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={`${row.year}-${row.month}`}>
            <Td>{row.year}-{String(row.month).padStart(2, "0")}</Td>
            <Td align="right">{formatCount(row.organicCount)}</Td>
            <Td align="right">{formatDecimal(row.organicEtv, 0)}</Td>
          </tr>
        ))}
      </tbody>
    </Table>
  );
}

export function TrafficTable({ rows, primary, foreignDomains = [] }: { rows: TrafficRow[]; primary: string; foreignDomains?: string[] }) {
  const ordered = [...rows].sort((a, b) => {
    if (a.target === primary) return -1;
    if (b.target === primary) return 1;
    return (b.organicEtv ?? -1) - (a.organicEtv ?? -1) || a.target.localeCompare(b.target);
  });
  return (
    <Table>
      <thead>
        <tr>
          <Th>Domain</Th>
          <Th align="right">Est. organic</Th>
          <Th align="right">Organic keywords</Th>
          <Th align="right">Est. paid</Th>
          <Th align="right">Paid keywords</Th>
        </tr>
      </thead>
      <tbody>
        {ordered.map((row) => (
          <tr key={row.target}>
            <Td>
              <span className="font-mono text-xs">{row.target}</span>
              {row.target === primary ? <span className="badge badge-low ml-2">primary</span> : null}
              {foreignDomains.includes(row.target) ? <span className="badge badge-medium ml-2">not saved</span> : null}
            </Td>
            <Td align="right">{formatDecimal(row.organicEtv, 0)}</Td>
            <Td align="right">{formatCount(row.organicCount)}</Td>
            <Td align="right">{formatDecimal(row.paidEtv, 0)}</Td>
            <Td align="right">{formatCount(row.paidCount)}</Td>
          </tr>
        ))}
      </tbody>
    </Table>
  );
}

function seen(value: string | null): string {
  if (!value) return "—";
  return value.slice(0, 10);
}

export function ReferringDomainsTable({ rows }: { rows: ReferringDomainRow[] }) {
  return (
    <Table>
      <thead>
        <tr>
          <Th>Domain</Th>
          <Th align="right" title="DataForSEO 0–100 — not Semrush Authority Score">
            Link rank
          </Th>
          <Th align="right">Backlinks</Th>
          <Th align="right">Linking pages</Th>
          <Th align="right" title="Backlink spam score">
            Spam
          </Th>
          <Th>First seen</Th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.domain}>
            <Td>
              <span className="font-mono text-xs">{row.domain}</span>
            </Td>
            <Td align="right">{formatCount(row.rank)}</Td>
            <Td align="right">{formatCount(row.backlinks)}</Td>
            <Td align="right">{formatCount(row.referringPages)}</Td>
            <Td align="right">{formatCount(row.backlinksSpamScore)}</Td>
            <Td>{seen(row.firstSeen)}</Td>
          </tr>
        ))}
      </tbody>
    </Table>
  );
}

export function BacklinksTable({ rows }: { rows: BacklinkRow[] }) {
  return (
    <Table>
      <thead>
        <tr>
          <Th>Linking page</Th>
          <Th>Anchor</Th>
          <Th>Follow</Th>
          <Th>Links to</Th>
          <Th align="right" title="DataForSEO 0–100 — not Semrush Authority Score">
            Link rank
          </Th>
          <Th>First seen</Th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={`${row.urlFrom}-${row.urlTo ?? ""}-${row.anchor ?? ""}`}>
            <Td>
              <a href={row.urlFrom} className="link url truncate-url" title={row.urlFrom} target="_blank" rel="noreferrer">
                {row.urlFrom.replace(/^https?:\/\//, "")}
              </a>
            </Td>
            <Td>{row.anchor ?? "—"}</Td>
            <Td>{row.dofollow === null ? "—" : row.dofollow ? "Follow" : "No follow"}</Td>
            <Td>
              {row.urlTo ? (
                <a href={row.urlTo} className="link url truncate-url" title={row.urlTo} target="_blank" rel="noreferrer">
                  {row.urlTo.replace(/^https?:\/\//, "")}
                </a>
              ) : (
                "—"
              )}
            </Td>
            <Td align="right">{formatCount(row.domainFromRank)}</Td>
            <Td>{seen(row.firstSeen)}</Td>
          </tr>
        ))}
      </tbody>
    </Table>
  );
}

function Table({ children }: { children: React.ReactNode }) {
  return (
    <div className="table-wrap">
      <table className="data-table min-w-[40rem]">{children}</table>
    </div>
  );
}

function Th({ children, align = "left", title }: { children: React.ReactNode; align?: "left" | "right"; title?: string }) {
  return (
    <th scope="col" className={align === "right" ? "num" : undefined} title={title}>
      {children}
    </th>
  );
}

function Td({ children, align = "left", emphasis = false }: { children: React.ReactNode; align?: "left" | "right"; emphasis?: boolean }) {
  const missing = children === "—";
  const className = [align === "right" ? "num" : "", emphasis ? "kw" : ""].filter(Boolean).join(" ") || undefined;
  return <td className={className}>{missing ? <span className="dash">—</span> : children}</td>;
}

function Position({ value }: { value: number | null | undefined }) {
  if (value === null || value === undefined || !Number.isFinite(value)) return <span className="dash">—</span>;
  const n = Math.round(value);
  const tier = n >= 1 && n <= 3 ? " t3" : n >= 4 && n <= 10 ? " t10" : "";
  return <span className={`pos${tier}`}>{n.toLocaleString("en-US")}</span>;
}

function Difficulty({ value }: { value: number | null | undefined }) {
  if (value === null || value === undefined || !Number.isFinite(value)) return <span className="dash">—</span>;
  const n = Math.round(value);
  const tone = n >= 70 ? "var(--bad)" : n >= 30 ? "var(--warn-dot)" : "var(--good)";
  return (
    <span className="kd">
      <i style={{ background: tone }} aria-hidden />
      {n.toLocaleString("en-US")}
    </span>
  );
}

function SerpTag({ value }: { value: string }) {
  const ai = /ai overview|aio|ai_overview/i.test(value);
  return <span className={`serp-tag${ai ? " ai" : ""}`}>{value}</span>;
}
