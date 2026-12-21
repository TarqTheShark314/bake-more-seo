"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { EmptyState } from "@/components/empty-state";

export type ProjectRow = {
  id: string;
  name: string;
  primaryDomain: string;
  competitors: string;
  spent: string;
  budget: string;
};

export function ProjectDirectory({ rows }: { rows: ProjectRow[] }) {
  const [query, setQuery] = useState("");
  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return rows;
    return rows.filter((row) => `${row.name} ${row.primaryDomain}`.toLowerCase().includes(needle));
  }, [query, rows]);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <label className="block min-w-56 flex-1">
          <span className="label">Find a project</span>
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            className="input max-w-sm"
            placeholder="Name or domain"
            type="search"
          />
        </label>
        <p className="text-xs text-muted-foreground">
          {filtered.length} of {rows.length}
        </p>
      </div>
      {filtered.length === 0 ? (
        <EmptyState title="No projects match" description="Try another name or domain." />
      ) : (
        <div className="table-wrap">
          <table className="data-table min-w-[40rem]">
            <thead>
              <tr>
                <th scope="col">Project</th>
                <th scope="col">Domain</th>
                <th scope="col">Competitors</th>
                <th scope="col" className="num">
                  This month
                </th>
                <th scope="col" className="num">
                  Budget
                </th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((row) => (
                <tr key={row.id}>
                  <td>
                    <Link href={`/projects/${row.id}`} className="link font-medium">
                      {row.name}
                    </Link>
                  </td>
                  <td className="font-mono text-xs">{row.primaryDomain}</td>
                  <td>{row.competitors}</td>
                  <td className="num">{row.spent}</td>
                  <td className="num">{row.budget}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
