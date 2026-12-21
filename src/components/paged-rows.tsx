"use client";

import { useState } from "react";

export function PagedRows<T>({ rows, pageSize = 50, children }: { rows: T[]; pageSize?: number; children: (page: T[]) => React.ReactNode }) {
  const [page, setPage] = useState(0);
  const pages = Math.max(1, Math.ceil(rows.length / pageSize));
  const safe = Math.min(page, pages - 1);
  const slice = rows.slice(safe * pageSize, safe * pageSize + pageSize);
  return (
    <div className="space-y-3">
      {children(slice)}
      {pages > 1 ? (
        <div className="flex items-center gap-2 text-sm">
          <button type="button" className="btn btn-secondary" disabled={safe === 0} onClick={() => setPage(safe - 1)}>Previous</button>
          <span>Page {safe + 1} of {pages}</span>
          <button type="button" className="btn btn-secondary" disabled={safe >= pages - 1} onClick={() => setPage(safe + 1)}>Next</button>
        </div>
      ) : null}
    </div>
  );
}
