"use client";

import { useState } from "react";
import { hasNicheContext, offNicheLabel, textOverlapsNiche, type ProjectNiche } from "@/lib/projects/niche";

export function OffNicheNote({ texts, niche, noun }: { texts: string[]; niche: ProjectNiche; noun: "idea" | "keyword" | "prompt" }) {
  if (!hasNicheContext(niche)) return null;
  const count = texts.filter((text) => text.trim() && !textOverlapsNiche(text, niche)).length;
  if (count === 0) return null;
  return (
    <p className="text-[13px] text-muted-foreground">
      <span className="badge badge-medium">{offNicheLabel(count, noun)}</span> They do not match the seeds, the summary, or a crawled product or collection, or they are recipe queries.
    </p>
  );
}

export function NicheKeywordList<T extends { keyword: string }>({
  rows,
  niche,
  noun,
  defaultHidden = true,
  render,
}: {
  rows: T[];
  niche: ProjectNiche;
  noun: "idea" | "keyword";
  defaultHidden?: boolean;
  render: (rows: T[]) => React.ReactNode;
}) {
  const [showOff, setShowOff] = useState(!defaultHidden);
  if (!hasNicheContext(niche)) return render(rows);
  const hidden = new Set(rows.filter((row) => !textOverlapsNiche(row.keyword, niche)).map((row) => row.keyword));
  if (hidden.size === 0) return render(rows);
  const visible = rows.filter((row) => showOff || !hidden.has(row.keyword));
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="badge badge-medium">{offNicheLabel(hidden.size, noun)}</span>
        <span>{Array.from(hidden).join("; ")}. Hidden until you show them. Recipe queries stay hidden unless a crawled product uses that dish name.</span>
        <button type="button" className={`chip ${showOff ? "" : "chip-on"}`} onClick={() => setShowOff((current) => !current)}>
          {showOff ? "Hide off-niche" : "Show off-niche"}
        </button>
      </div>
      {render(visible)}
    </div>
  );
}
