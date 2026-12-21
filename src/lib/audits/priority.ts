import type { AuditFinding } from "@/lib/audits/types";
import { sameSite } from "@/lib/audits/url";

const BASE = { high: 90, medium: 55, low: 25 } as const;

export function scorePriority(finding: AuditFinding, domain: string): number {
  let score = BASE[finding.severity];
  if (sameSite(finding.url, domain)) {
    try {
      if (new URL(finding.url).pathname === "/") score += 8;
    } catch {
      score += 0;
    }
  }
  if (finding.code === "http_status" || finding.code === "broken_internal_link" || finding.code === "not_https") score += 4;
  return Math.min(100, score);
}

export function issueIdentity(issue: { url: string; code: string; evidence: string }): string {
  return `${issue.url}\n${issue.code}\n${issue.evidence}`;
}
