"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { PageHeader } from "@/components/page-header";

const TOOLS: Record<string, { section: string; title: string }> = {
  domain: { section: "Domain & traffic", title: "Domain" },
  traffic: { section: "Domain & traffic", title: "Traffic" },
  backlinks: { section: "Domain & traffic", title: "Backlinks" },
  local: { section: "Domain & traffic", title: "Local" },
  keywords: { section: "Keywords", title: "Organic keywords" },
  "quick-wins": { section: "Keywords", title: "Quick wins" },
  ranks: { section: "Keywords", title: "Position tracking" },
  competitors: { section: "Competitive", title: "Competitors" },
  audit: { section: "On-page", title: "Site audit" },
  logs: { section: "On-page", title: "Bot logs" },
  report: { section: "On-page", title: "Report" },
  content: { section: "Content", title: "Content" },
  mentions: { section: "Content", title: "Mentions" },
  aeo: { section: "AEO", title: "AI answer engines" },
  spend: { section: "Workspace", title: "Spend" },
  edit: { section: "Workspace", title: "Edit project" },
};

export function projectHeading(pathname: string, name: string): { kicker: string; title: string } {
  const segments = pathname.split("/").filter(Boolean);
  const tool = segments[2];
  if (!tool) return { kicker: "Domain & traffic / Overview", title: name };
  if (tool === "report" && segments[3] === "monthly") return { kicker: "On-page / Monthly report", title: "Monthly report" };
  const known = TOOLS[tool];
  if (!known) return { kicker: "Workspace", title: name };
  return { kicker: `${known.section} / ${known.title}`, title: known.title };
}

export function ProjectPageHeader({
  projectId,
  name,
  domain,
  market,
}: {
  projectId: string;
  name: string;
  domain: string;
  market?: string;
}) {
  const pathname = usePathname();
  const heading = projectHeading(pathname, name);
  return (
    <PageHeader
      kicker={heading.kicker}
      title={heading.title}
      description={
        <span>
          {domain}
          {market ? <span className="text-muted-foreground"> · {market}</span> : null}
        </span>
      }
      actions={
        <Link href={`/projects/${projectId}/edit`} className="btn btn-secondary">
          Edit
        </Link>
      }
    />
  );
}
